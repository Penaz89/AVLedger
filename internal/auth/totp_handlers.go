package auth

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"

	"avledger/internal/audit"
)

const (
	pendingTOTPSetupTTL   = 15 * time.Minute
	pending2FALoginTTL    = 5 * time.Minute
	max2FAChallengeTries  = 5
)

type pendingTOTPSetup struct {
	Secret    string
	ExpiresAt time.Time
}

type pending2FALogin struct {
	UserID    int64
	Username  string
	ExpiresAt time.Time
	Attempts  int
}

type login2FARequest struct {
	ChallengeToken string `json:"challenge_token"`
	Code           string `json:"code"`
}

type enable2FARequest struct {
	Code string `json:"code"`
}

type verify2FAActionRequest struct {
	Password string `json:"password"`
	Code     string `json:"code"`
}

func (s *Service) cleanExpiredPendingTOTP() {
	now := time.Now()
	s.totpMu.Lock()
	for uid, entry := range s.pendingTOTP {
		if now.After(entry.ExpiresAt) {
			delete(s.pendingTOTP, uid)
		}
	}
	for tok, entry := range s.pending2FALogins {
		if now.After(entry.ExpiresAt) {
			delete(s.pending2FALogins, tok)
		}
	}
	s.totpMu.Unlock()
}

func (s *Service) create2FAChallenge(userID int64, username string) (string, error) {
	tok, err := generateToken()
	if err != nil {
		return "", err
	}
	s.totpMu.Lock()
	if s.pending2FALogins == nil {
		s.pending2FALogins = make(map[string]pending2FALogin)
	}
	s.pending2FALogins[tok] = pending2FALogin{
		UserID:    userID,
		Username:  username,
		ExpiresAt: time.Now().Add(pending2FALoginTTL),
	}
	s.totpMu.Unlock()
	return tok, nil
}

func (s *Service) countRemainingRecoveryCodes(userID int64) int {
	var cnt int
	_ = s.DB.QueryRow(
		"SELECT COUNT(*) FROM user_recovery_codes WHERE user_id = ? AND used_at = ''",
		userID,
	).Scan(&cnt)
	return cnt
}

// verifyAndConsumeSecondFactor checks a user's active TOTP code (with replay guard)
// or, if allowRecovery is true, checks & atomically consumes one unused recovery code.
// Returns (ok, usedRecoveryCode).
func (s *Service) verifyAndConsumeSecondFactor(userID int64, rawCode string, allowRecovery bool) (bool, bool) {
	var secret string
	var enabled bool
	var lastStep int64
	err := s.DB.QueryRow(
		"SELECT totp_secret, totp_enabled, totp_last_step FROM users WHERE id = ?",
		userID,
	).Scan(&secret, &enabled, &lastStep)
	if err != nil || !enabled || secret == "" {
		return false, false
	}

	// 1. Try 6-digit TOTP code first
	if step, ok := VerifyTOTP(secret, rawCode, time.Now(), lastStep); ok {
		res, err := s.DB.Exec(
			"UPDATE users SET totp_last_step = ? WHERE id = ? AND totp_last_step < ?",
			step, userID, step,
		)
		if err == nil {
			if n, _ := res.RowsAffected(); n == 1 {
				return true, false
			}
		}
		return false, false
	}

	if !allowRecovery {
		return false, false
	}

	// 2. Fallback: try unused recovery codes (XXXX-XXXX)
	normRec := normalizeRecoveryCode(rawCode)
	if len(normRec) < 8 || len(normRec) > 16 {
		return false, false
	}

	type rcRow struct {
		id   int64
		hash string
	}
	rows, err := s.DB.Query(
		"SELECT id, code_hash FROM user_recovery_codes WHERE user_id = ? AND used_at = ''",
		userID,
	)
	if err != nil {
		return false, false
	}
	var list []rcRow
	for rows.Next() {
		var r rcRow
		if rows.Scan(&r.id, &r.hash) == nil {
			list = append(list, r)
		}
	}
	rows.Close()

	for _, rc := range list {
		if bcrypt.CompareHashAndPassword([]byte(rc.hash), []byte(normRec)) == nil {
			nowISO := time.Now().UTC().Format(time.RFC3339)
			res, err := s.DB.Exec(
				"UPDATE user_recovery_codes SET used_at = ? WHERE id = ? AND used_at = ''",
				nowISO, rc.id,
			)
			if err == nil {
				if n, _ := res.RowsAffected(); n == 1 {
					return true, true
				}
			}
			return false, false
		}
	}

	return false, false
}

func insertRecoveryCodesTx(tx *sql.Tx, userID int64) ([]string, error) {
	if _, err := tx.Exec("DELETE FROM user_recovery_codes WHERE user_id = ?", userID); err != nil {
		return nil, err
	}
	codes, err := GenerateRecoveryCodes(recoveryCount)
	if err != nil {
		return nil, err
	}
	for _, c := range codes {
		norm := normalizeRecoveryCode(c)
		hash, err := bcrypt.GenerateFromPassword([]byte(norm), bcrypt.DefaultCost)
		if err != nil {
			return nil, err
		}
		if _, err := tx.Exec(
			"INSERT INTO user_recovery_codes (user_id, code_hash) VALUES (?, ?)",
			userID, string(hash),
		); err != nil {
			return nil, err
		}
	}
	return codes, nil
}

// handleLogin2FA completes step 2 of login for accounts with 2FA enabled.
func (s *Service) handleLogin2FA(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r)
	now := time.Now()
	if s.loginLimiter != nil {
		if ok, retrySec := s.loginLimiter.check(ip, now); !ok {
			w.Header().Set("Retry-After", strconv.Itoa(retrySec))
			mins := (retrySec + 59) / 60
			s.logAudit(audit.SeverityCrit, audit.CatAuth, "LOGIN_RATE_LIMIT", "", "", ip,
				fmt.Sprintf("2FA rate limit active (%d min)", mins))
			writeJSONError(w, http.StatusTooManyRequests,
				fmt.Sprintf("Troppi tentativi di accesso. Riprova tra %d min.", mins))
			return
		}
	}

	var req login2FARequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	chalTok := strings.TrimSpace(req.ChallengeToken)
	code := strings.TrimSpace(req.Code)
	if chalTok == "" || code == "" {
		writeJSONError(w, http.StatusBadRequest, "Inserisci il codice 2FA o un codice di recupero")
		return
	}

	s.totpMu.Lock()
	entry, exists := s.pending2FALogins[chalTok]
	if !exists || now.After(entry.ExpiresAt) {
		delete(s.pending2FALogins, chalTok)
		s.totpMu.Unlock()
		writeJSONError(w, http.StatusUnauthorized, "Sessione di verifica 2FA scaduta. Effettua nuovamente il login.")
		return
	}
	if entry.Attempts >= max2FAChallengeTries {
		delete(s.pending2FALogins, chalTok)
		s.totpMu.Unlock()
		s.logAudit(audit.SeverityCrit, audit.CatAuth, "LOGIN_2FA_LOCKED", entry.Username, "", ip, "Challenge invalidated after max invalid tries")
		writeJSONError(w, http.StatusTooManyRequests, "Troppi tentativi 2FA falliti. Effettua nuovamente il login.")
		return
	}
	entry.Attempts++
	s.pending2FALogins[chalTok] = entry
	s.totpMu.Unlock()

	ok, usedRecovery := s.verifyAndConsumeSecondFactor(entry.UserID, code, true)
	if !ok {
		if s.loginLimiter != nil {
			s.loginLimiter.recordFailure(ip, now)
		}
		if entry.Attempts >= max2FAChallengeTries {
			s.totpMu.Lock()
			delete(s.pending2FALogins, chalTok)
			s.totpMu.Unlock()
		}
		s.logAudit(audit.SeverityWarn, audit.CatAuth, "LOGIN_2FA_FAIL", entry.Username, "", ip, "Invalid TOTP or recovery code")
		writeJSONError(w, http.StatusUnauthorized, "Codice 2FA o di recupero non valido")
		return
	}

	// Valid second factor: consume challenge token & load fresh user record
	s.totpMu.Lock()
	delete(s.pending2FALogins, chalTok)
	s.totpMu.Unlock()

	var u User
	var disabledModsRaw string
	err := s.DB.QueryRow(`
		SELECT id, username, is_admin, is_moderator, is_approved, must_change_pw,
		       full_name, licence_number, default_category,
		       default_aircraft, default_job_type, organization, totp_enabled,
		       COALESCE(disabled_modules, '[]'), created_at
		FROM users WHERE id = ?`,
		entry.UserID,
	).Scan(
		&u.ID, &u.Username, &u.IsAdmin, &u.IsModerator, &u.IsApproved, &u.MustChangePW,
		&u.FullName, &u.LicenceNumber, &u.DefaultCategory,
		&u.DefaultAircraft, &u.DefaultJobType, &u.Organization, &u.TOTPEnabled,
		&disabledModsRaw, &u.CreatedAt,
	)
	if err != nil || !u.IsApproved {
		writeJSONError(w, http.StatusUnauthorized, "Account non disponibile")
		return
	}
	u.DisabledModules = ParseDisabledModules(disabledModsRaw)

	if s.loginLimiter != nil {
		s.loginLimiter.reset(ip)
	}

	s.CleanExpiredSessions()
	token, exp, err := s.createSessionWithMeta(u.ID, r)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Session creation failed")
		return
	}

	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    token,
		Expires:  exp,
		Path:     "/",
		HttpOnly: true,
		Secure:   s.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})

	s.touchPresence(u.ID, true)
	remCodes := s.countRemainingRecoveryCodes(u.ID)
	if usedRecovery {
		s.logAudit(audit.SeverityWarn, audit.CatAuth, "LOGIN_2FA_RECOVERY", u.Username, "", ip,
			fmt.Sprintf("Recovery code consumed (%d remaining)", remCodes))
	} else {
		s.logAudit(audit.SeverityInfo, audit.CatAuth, "LOGIN_OK", u.Username, "", ip, "2FA verified")
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"user":                      u,
		"admin_email":               s.AdminEmail,
		"instance_disabled_modules": s.InstanceDisabledModules(),
		"used_recovery_code":        usedRecovery,
		"remaining_recovery_codes":  remCodes,
	})
}

func (s *Service) handleTOTPStatus(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	isDemo := strings.EqualFold(u.Username, "demo")
	remaining := 0
	if u.TOTPEnabled && !isDemo {
		remaining = s.countRemainingRecoveryCodes(u.ID)
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled":                  u.TOTPEnabled && !isDemo,
		"remaining_recovery_codes": remaining,
		"demo_restricted":          isDemo,
	})
}

func (s *Service) handleTOTPSetup(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	if strings.EqualFold(u.Username, "demo") {
		writeJSONError(w, http.StatusForbidden, "2FA disabilitata sull'account demo pubblico")
		return
	}
	if u.TOTPEnabled {
		writeJSONError(w, http.StatusBadRequest, "L'autenticazione 2FA è già attiva su questo account")
		return
	}

	secret, err := GenerateTOTPSecret()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore generazione chiave 2FA")
		return
	}
	uri := BuildTOTPURI(totpIssuerName, u.Username, secret)
	qrSVG, err := RenderQRSVG(uri)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore generazione QR code")
		return
	}

	s.totpMu.Lock()
	if s.pendingTOTP == nil {
		s.pendingTOTP = make(map[int64]pendingTOTPSetup)
	}
	s.pendingTOTP[u.ID] = pendingTOTPSetup{
		Secret:    secret,
		ExpiresAt: time.Now().Add(pendingTOTPSetupTTL),
	}
	s.totpMu.Unlock()

	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"secret":           secret,
		"formatted_secret": FormatTOTPSecret(secret),
		"otpauth_uri":      uri,
		"qr_svg":           qrSVG,
	})
}

func (s *Service) handleTOTPEnable(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	if strings.EqualFold(u.Username, "demo") {
		writeJSONError(w, http.StatusForbidden, "2FA disabilitata sull'account demo pubblico")
		return
	}
	if u.TOTPEnabled {
		writeJSONError(w, http.StatusBadRequest, "L'autenticazione 2FA è già attiva")
		return
	}

	var req enable2FARequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	s.totpMu.Lock()
	pending, ok := s.pendingTOTP[u.ID]
	s.totpMu.Unlock()
	if !ok || time.Now().After(pending.ExpiresAt) || pending.Secret == "" {
		writeJSONError(w, http.StatusBadRequest, "Configurazione 2FA scaduta. Rigenera il QR code e riprova.")
		return
	}

	step, valid := VerifyTOTP(pending.Secret, req.Code, time.Now(), 0)
	if !valid {
		writeJSONError(w, http.StatusBadRequest, "Codice a 6 cifre non valido. Verifica l'orario del dispositivo e riprova.")
		return
	}

	tx, err := s.DB.Begin()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore avvio transazione")
		return
	}
	defer tx.Rollback()

	if _, err := tx.Exec(
		"UPDATE users SET totp_secret = ?, totp_enabled = 1, totp_last_step = ? WHERE id = ?",
		pending.Secret, step, u.ID,
	); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore attivazione 2FA")
		return
	}

	codes, err := insertRecoveryCodesTx(tx, u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore generazione codici di recupero")
		return
	}

	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio 2FA")
		return
	}

	s.totpMu.Lock()
	delete(s.pendingTOTP, u.ID)
	s.totpMu.Unlock()

	s.logAudit(audit.SeverityInfo, audit.CatAuth, "2FA_ENABLE", u.Username, "", clientIP(r), "TOTP 2FA enabled")
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled":        true,
		"recovery_codes": codes,
	})
}

func (s *Service) handleTOTPDisable(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	if strings.EqualFold(u.Username, "demo") {
		writeJSONError(w, http.StatusForbidden, "2FA disabilitata sull'account demo pubblico")
		return
	}
	if !u.TOTPEnabled {
		writeJSONError(w, http.StatusBadRequest, "L'autenticazione 2FA non è attiva")
		return
	}

	var req verify2FAActionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	if strings.TrimSpace(req.Password) == "" || strings.TrimSpace(req.Code) == "" {
		writeJSONError(w, http.StatusBadRequest, "Password attuale e codice 2FA (o di recupero) obbligatori")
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

	if ok, _ := s.verifyAndConsumeSecondFactor(u.ID, req.Code, true); !ok {
		writeJSONError(w, http.StatusUnauthorized, "Codice 2FA o di recupero non valido")
		return
	}

	tx, err := s.DB.Begin()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore avvio transazione")
		return
	}
	defer tx.Rollback()

	if _, err := tx.Exec(
		"UPDATE users SET totp_secret = '', totp_enabled = 0, totp_last_step = 0 WHERE id = ?",
		u.ID,
	); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore disattivazione 2FA")
		return
	}
	if _, err := tx.Exec("DELETE FROM user_recovery_codes WHERE user_id = ?", u.ID); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore pulizia codici di recupero")
		return
	}
	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio")
		return
	}

	s.logAudit(audit.SeverityWarn, audit.CatAuth, "2FA_DISABLE", u.Username, "", clientIP(r), "TOTP 2FA disabled by user")
	writeJSON(w, http.StatusOK, map[string]any{"enabled": false})
}

func (s *Service) handleTOTPRegenerateRecovery(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	if strings.EqualFold(u.Username, "demo") {
		writeJSONError(w, http.StatusForbidden, "2FA disabilitata sull'account demo pubblico")
		return
	}
	if !u.TOTPEnabled {
		writeJSONError(w, http.StatusBadRequest, "Attiva prima l'autenticazione 2FA")
		return
	}

	var req verify2FAActionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	if strings.TrimSpace(req.Password) == "" || strings.TrimSpace(req.Code) == "" {
		writeJSONError(w, http.StatusBadRequest, "Password attuale e codice 2FA obbligatori")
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
	if ok, _ := s.verifyAndConsumeSecondFactor(u.ID, req.Code, false); !ok {
		writeJSONError(w, http.StatusUnauthorized, "Codice 2FA a 6 cifre non valido")
		return
	}

	tx, err := s.DB.Begin()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore avvio transazione")
		return
	}
	defer tx.Rollback()

	codes, err := insertRecoveryCodesTx(tx, u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore rigenerazione codici di recupero")
		return
	}
	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio codici di recupero")
		return
	}

	s.logAudit(audit.SeverityWarn, audit.CatAuth, "2FA_RECOVERY_REGEN", u.Username, "", clientIP(r), "Recovery codes regenerated")
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"recovery_codes":           codes,
		"remaining_recovery_codes": len(codes),
	})
}

// handleAdminReset2FA lets an Admin disable 2FA for a locked-out colleague who lost both
// their authenticator device and recovery codes. Also invalidates their existing sessions.
func (s *Service) handleAdminReset2FA(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "Invalid user ID")
		return
	}

	var targetUser string
	_ = s.DB.QueryRow("SELECT username FROM users WHERE id = ?", id).Scan(&targetUser)
	if targetUser == "" {
		targetUser = fmt.Sprintf("#%d", id)
	}

	tx, err := s.DB.Begin()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Database error")
		return
	}
	defer tx.Rollback()

	res, err := tx.Exec(
		"UPDATE users SET totp_secret = '', totp_enabled = 0, totp_last_step = 0 WHERE id = ?",
		id,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Database error")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Utente non trovato")
		return
	}
	_, _ = tx.Exec("DELETE FROM user_recovery_codes WHERE user_id = ?", id)
	_, _ = tx.Exec("DELETE FROM sessions WHERE user_id = ?", id)

	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Database error")
		return
	}

	s.totpMu.Lock()
	delete(s.pendingTOTP, id)
	for tok, p := range s.pending2FALogins {
		if p.UserID == id {
			delete(s.pending2FALogins, tok)
		}
	}
	s.totpMu.Unlock()

	s.logAudit(audit.SeverityWarn, audit.CatUser, "USER_RESET_2FA", CurrentUser(r).Username, targetUser, clientIP(r), "Admin emergency 2FA reset; sessions revoked")
	writeJSON(w, http.StatusOK, map[string]string{"status": "2fa_reset"})
}
