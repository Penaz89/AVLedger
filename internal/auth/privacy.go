package auth

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"

	"avledger/internal/audit"
)

type deleteAccountRequest struct {
	Password        string `json:"password"`
	ConfirmUsername string `json:"confirm_username"`
}

func sanitizePrivacyURL(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	u, err := url.Parse(s)
	if err != nil || u.Host == "" {
		return ""
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "https" && scheme != "http" {
		return ""
	}
	return u.String()
}

// handlePrivacyInfo serves public GDPR / Privacy metadata for the Login, Register, and Settings views.
func (s *Service) handlePrivacyInfo(w http.ResponseWriter, r *http.Request) {
	retentionDays := s.BackupRetentionDays
	if retentionDays <= 0 {
		retentionDays = 14
	}
	demoResetHours := s.DemoResetHours
	if demoResetHours < 0 {
		demoResetHours = 0
	}

	cloudEnabled := false
	cloudEncrypted := false
	cloudRetCount := 0
	cloudRetDays := 0
	if s.DB != nil {
		var raw string
		if err := s.DB.QueryRow("SELECT value FROM app_settings WHERE key = 'cloud_backup_config'").Scan(&raw); err == nil && strings.TrimSpace(raw) != "" {
			var cc struct {
				Enabled              bool   `json:"enabled"`
				Endpoint             string `json:"endpoint"`
				Bucket               string `json:"bucket"`
				AccessKey            string `json:"access_key"`
				SecretKey            string `json:"secret_key"`
				IntervalHours        int    `json:"interval_hours"`
				RetentionCount       int    `json:"retention_count"`
				EncryptionPassphrase string `json:"encryption_passphrase"`
			}
			if json.Unmarshal([]byte(raw), &cc) == nil &&
				cc.Enabled &&
				strings.TrimSpace(cc.Endpoint) != "" &&
				strings.TrimSpace(cc.Bucket) != "" &&
				strings.TrimSpace(cc.AccessKey) != "" &&
				strings.TrimSpace(cc.SecretKey) != "" {
				cloudEnabled = true
				cloudEncrypted = cc.EncryptionPassphrase != ""
				cloudRetCount = cc.RetentionCount
				if cloudRetCount <= 0 {
					cloudRetCount = 14
				}
				intervalH := cc.IntervalHours
				if intervalH <= 0 {
					intervalH = 24
				}
				cloudRetDays = (cloudRetCount*intervalH + 23) / 24
				if cloudRetDays < 1 {
					cloudRetDays = 1
				}
			}
		}
	}

	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"privacy_url":                  sanitizePrivacyURL(s.PrivacyURL),
		"controller":                   strings.TrimSpace(s.PrivacyController),
		"hosting":                      strings.TrimSpace(s.PrivacyHosting),
		"contact_email":                strings.TrimSpace(s.AdminEmail),
		"backup_enabled":               s.BackupIntervalHours > 0,
		"backup_retention_days":        retentionDays,
		"cloud_backup_enabled":         cloudEnabled,
		"cloud_backup_encrypted":       cloudEncrypted,
		"cloud_backup_retention_count": cloudRetCount,
		"cloud_backup_retention_days":  cloudRetDays,
		"session_ttl_days":             int(SessionTTL / (24 * time.Hour)),
		"demo_enabled":                 s.DemoEnabled,
		"demo_reset_hours":             demoResetHours,
		"registration_mode":            s.effectiveRegMode(),
	})
}

// handleDeleteOwnAccount implements GDPR Art. 17 self-service account erasure.
// Requires password verification + username confirmation; blocks public demo and last remaining admin.
func (s *Service) handleDeleteOwnAccount(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	if strings.EqualFold(u.Username, "demo") {
		writeJSONError(w, http.StatusForbidden, "L'account demo pubblico non può essere eliminato")
		return
	}

	var req deleteAccountRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	if strings.TrimSpace(req.Password) == "" {
		writeJSONError(w, http.StatusBadRequest, "Inserisci la tua password attuale per confermare")
		return
	}
	if !strings.EqualFold(strings.TrimSpace(req.ConfirmUsername), u.Username) {
		writeJSONError(w, http.StatusBadRequest, "Conferma username non corrispondente")
		return
	}

	var pwHash string
	if err := s.DB.QueryRow("SELECT password FROM users WHERE id = ?", u.ID).Scan(&pwHash); err != nil {
		writeJSONError(w, http.StatusNotFound, "Account non trovato")
		return
	}
	if bcrypt.CompareHashAndPassword([]byte(pwHash), []byte(req.Password)) != nil {
		writeJSONError(w, http.StatusUnauthorized, "Password attuale errata")
		return
	}

	tx, err := s.DB.Begin()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore avvio transazione")
		return
	}
	defer tx.Rollback()

	if u.IsAdmin {
		var otherAdmins int
		if err := tx.QueryRow("SELECT COUNT(*) FROM users WHERE is_admin = 1 AND id != ?", u.ID).Scan(&otherAdmins); err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore verifica amministratori")
			return
		}
		if otherAdmins == 0 {
			writeJSONError(w, http.StatusBadRequest, "Impossibile eliminare l'unico amministratore dell'istanza. Promuovi prima un altro admin.")
			return
		}
	}

	// Collect active session tokens to purge in-memory caches after commit
	var tokens []string
	if rows, err := tx.Query("SELECT token FROM sessions WHERE user_id = ?", u.ID); err == nil {
		for rows.Next() {
			var tok string
			if rows.Scan(&tok) == nil && tok != "" {
				tokens = append(tokens, tok)
			}
		}
		rows.Close()
	}

	res, err := tx.Exec("DELETE FROM users WHERE id = ?", u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore eliminazione account")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Account non trovato")
		return
	}
	_, _ = tx.Exec(
		"DELETE FROM notify_sent_log WHERE dedup_key LIKE ? OR dedup_key LIKE ? OR dedup_key LIKE ?",
		fmt.Sprintf("cert:%d:%%", u.ID), fmt.Sprintf("tool:%d:%%", u.ID), fmt.Sprintf("recency:%d:%%", u.ID),
	)

	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio eliminazione")
		return
	}

	s.clearPresence(u.ID)
	for _, tok := range tokens {
		s.forgetSessionToken(tok)
	}
	if s.OnUserDeleted != nil {
		s.OnUserDeleted()
	}
	s.logAudit(audit.SeverityWarn, audit.CatUser, "SELF_DELETE", u.Username, "", clientIP(r), "GDPR Art. 17 self-service account erasure")

	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Expires:  time.Unix(0, 0),
		MaxAge:   -1,
		Path:     "/",
		HttpOnly: true,
		Secure:   s.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})

	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}
