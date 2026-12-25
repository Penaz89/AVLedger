package auth

import (
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/bcrypt"

	"avledger/internal/audit"
)

const (
	regMaxAttempts = 5
	regWindow      = 1 * time.Hour
)

type registerRateLimiter struct {
	mu      sync.Mutex
	buckets map[string][]time.Time
}

func newRegisterRateLimiter() *registerRateLimiter {
	return &registerRateLimiter{buckets: make(map[string][]time.Time)}
}

func (rl *registerRateLimiter) allow(ip string, now time.Time) (bool, int) {
	rl.mu.Lock()
	defer rl.mu.Unlock()

	cutoff := now.Add(-regWindow)
	prev := rl.buckets[ip]
	kept := prev[:0]
	for _, ts := range prev {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= regMaxAttempts {
		rl.buckets[ip] = kept
		wait := int(kept[0].Add(regWindow).Sub(now).Seconds()) + 1
		if wait < 1 {
			wait = 1
		}
		return false, wait
	}
	kept = append(kept, now)
	rl.buckets[ip] = kept
	return true, 0
}

type registerRequest struct {
	Username     string `json:"username"`
	Password     string `json:"password"`
	FullName     string `json:"full_name"`
	Organization string `json:"organization"`
	InviteCode      string `json:"invite_code"`
	Lang            string `json:"lang"`
	PrivacyAccepted *bool  `json:"privacy_accepted"`
	Website         string `json:"website"` // hidden anti-bot honeypot field
}

type createInviteRequest struct {
	Label     string `json:"label"`
	MaxUses   int    `json:"max_uses"`   // 0 = unlimited, >= 1 = capped
	ExpiresAt string `json:"expires_at"` // optional YYYY-MM-DD
	Code      string `json:"code"`       // optional custom code
}

type registrationInvite struct {
	ID        int64  `json:"id"`
	Code      string `json:"code"`
	Label     string `json:"label"`
	MaxUses   int    `json:"max_uses"`
	UsedCount int    `json:"used_count"`
	ExpiresAt string `json:"expires_at"`
	CreatedBy string `json:"created_by"`
	CreatedAt string `json:"created_at"`
	IsActive  bool   `json:"is_active"`
	IsExpired bool   `json:"is_expired"`
	Exhausted bool   `json:"exhausted"`
}

var (
	validUsernameRe = regexp.MustCompile(`^[a-zA-Z0-9._-]{3,32}$`)
	validInviteRe   = regexp.MustCompile(`^[A-Z0-9_-]{4,32}$`)
	reservedNames   = map[string]struct{}{
		"admin":         {},
		"administrator": {},
		"demo":          {},
		"root":          {},
		"system":        {},
		"support":       {},
		"avledger":      {},
		"mod":           {},
		"moderator":     {},
		"staff":         {},
		"null":          {},
		"undefined":     {},
	}
)

func generateRegistrationInviteCode() (string, error) {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // unambiguous chars (no 0/O/1/I)
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 8)
	for i, b := range buf {
		out[i] = alphabet[int(b)%len(alphabet)]
	}
	return fmt.Sprintf("AVL-%s-%s", string(out[:4]), string(out[4:])), nil
}

func (s *Service) effectiveRegMode() string {
	switch strings.ToLower(strings.TrimSpace(s.RegistrationMode)) {
	case "invite", "approval", "open":
		return strings.ToLower(strings.TrimSpace(s.RegistrationMode))
	default:
		return "closed"
	}
}

func (s *Service) handleRegister(w http.ResponseWriter, r *http.Request) {
	mode := s.effectiveRegMode()
	if mode == "closed" {
		writeJSONError(w, http.StatusForbidden, "La registrazione autonoma è disabilitata su questa istanza")
		return
	}

	var req registerRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	// Silent anti-bot honeypot check
	if strings.TrimSpace(req.Website) != "" {
		s.logAudit(audit.SeverityWarn, audit.CatAuth, "REGISTER_HONEYPOT", "", "", clientIP(r), "Anti-bot honeypot triggered")
		writeJSONError(w, http.StatusBadRequest, "Richiesta non valida")
		return
	}

	ip := clientIP(r)
	if s.registerLimiter != nil {
		if ok, retrySec := s.registerLimiter.allow(ip, time.Now()); !ok {
			w.Header().Set("Retry-After", strconv.Itoa(retrySec))
			s.logAudit(audit.SeverityCrit, audit.CatAuth, "REGISTER_RATE_LIMIT", "", "", ip,
				fmt.Sprintf("Registration rate limited (%ds)", retrySec))
			writeJSONError(w, http.StatusTooManyRequests, fmt.Sprintf("Troppi tentativi di registrazione. Riprova tra %d secondi.", retrySec))
			return
		}
	}

	username := strings.TrimSpace(req.Username)
	if !validUsernameRe.MatchString(username) {
		writeJSONError(w, http.StatusBadRequest, "Username non valido (3–32 caratteri: lettere, numeri, ., _, -)")
		return
	}
	if _, isReserved := reservedNames[strings.ToLower(username)]; isReserved {
		writeJSONError(w, http.StatusBadRequest, "Questo username è riservato")
		return
	}
	if len(req.Password) < 6 || len(req.Password) > 128 {
		writeJSONError(w, http.StatusBadRequest, "La password deve avere almeno 6 caratteri")
		return
	}
	if req.PrivacyAccepted == nil || !*req.PrivacyAccepted {
		writeJSONError(w, http.StatusBadRequest, "Devi confermare di aver letto l'Informativa Privacy e di avere almeno 18 anni")
		return
	}

	fullName := strings.TrimSpace(req.FullName)
	orgName := strings.TrimSpace(req.Organization)
	inviteCode := strings.ToUpper(strings.TrimSpace(req.InviteCode))

	if mode == "invite" && inviteCode == "" {
		writeJSONError(w, http.StatusBadRequest, "Codice invito obbligatorio per registrarsi")
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore cifratura password")
		return
	}

	tx, err := s.DB.Begin()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore avvio transazione")
		return
	}
	defer tx.Rollback()

	// Case-insensitive username uniqueness check
	var existingID int64
	if err := tx.QueryRow("SELECT id FROM users WHERE LOWER(username) = LOWER(?)", username).Scan(&existingID); err == nil {
		writeJSONError(w, http.StatusConflict, "Username già registrato")
		return
	}

	// Enforce optional MAX_USERS safety cap (excluding managed demo account)
	if s.MaxUsers > 0 {
		var userCount int
		if err := tx.QueryRow("SELECT COUNT(*) FROM users WHERE LOWER(username) != 'demo'").Scan(&userCount); err == nil && userCount >= s.MaxUsers {
			writeJSONError(w, http.StatusForbidden, "Limite massimo utenti raggiunto per questa istanza")
			return
		}
	}

	// Validate & atomically consume invite code if REGISTRATION_MODE=invite
	if mode == "invite" {
		var invID int64
		var maxUses, usedCount int
		var expiresAt string
		err := tx.QueryRow(
			"SELECT id, max_uses, used_count, expires_at FROM registration_invites WHERE UPPER(code) = ?",
			inviteCode,
		).Scan(&invID, &maxUses, &usedCount, &expiresAt)
		if err == sql.ErrNoRows {
			writeJSONError(w, http.StatusBadRequest, "Codice invito non valido")
			return
		}
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore verifica codice invito")
			return
		}
		if expiresAt != "" && expiresAt < time.Now().UTC().Format("2006-01-02") {
			writeJSONError(w, http.StatusBadRequest, "Codice invito scaduto")
			return
		}
		if maxUses > 0 && usedCount >= maxUses {
			writeJSONError(w, http.StatusBadRequest, "Codice invito già esaurito")
			return
		}
		resUpd, err := tx.Exec(
			"UPDATE registration_invites SET used_count = used_count + 1 WHERE id = ? AND (max_uses = 0 OR used_count < max_uses)",
			invID,
		)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore aggiornamento codice invito")
			return
		}
		if n, _ := resUpd.RowsAffected(); n == 0 {
			writeJSONError(w, http.StatusBadRequest, "Codice invito già esaurito")
			return
		}
	}

	isApproved := 1
	if mode == "approval" {
		isApproved = 0
	}

	acceptedAt := time.Now().UTC().Format(time.RFC3339)
	res, err := tx.Exec(`
		INSERT INTO users (username, password, is_admin, is_moderator, is_approved, must_change_pw, full_name, organization, privacy_accepted_at)
		VALUES (?, ?, 0, 0, ?, 0, ?, ?, ?)`,
		username, string(hash), isApproved, fullName, orgName, acceptedAt,
	)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			writeJSONError(w, http.StatusConflict, "Username già registrato")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "Errore creazione account")
		return
	}

	uid, _ := res.LastInsertId()
	seedWelcomeMarkdownNote(tx, uid, req.Lang)
	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio registrazione")
		return
	}

	u := User{
		ID:              uid,
		Username:        username,
		IsAdmin:         false,
		IsModerator:     false,
		IsApproved:      isApproved == 1,
		MustChangePW:    false,
		FullName:        fullName,
		DefaultCategory: "B1.1",
		DefaultJobType:  "Line",
		Organization:    orgName,
		DisabledModules: []string{},
		CreatedAt:       time.Now().UTC().Format("2006-01-02 15:04:05"),
	}

	if !u.IsApproved {
		s.logAudit(audit.SeverityInfo, audit.CatAuth, "REGISTER_PENDING", username, "", ip, "New account awaiting admin approval")
		writeJSON(w, http.StatusCreated, map[string]any{
			"status":           "pending",
			"pending_approval": true,
			"user":             u,
		})
		return
	}

	// Auto-login immediately for invite & open modes
	token, exp, err := s.createSessionWithMeta(u.ID, r)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Account creato ma sessione non avviata, effettua il login")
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
	s.logAudit(audit.SeverityInfo, audit.CatAuth, "REGISTER_OK", username, "", ip, fmt.Sprintf("mode=%s", mode))

	writeJSON(w, http.StatusCreated, map[string]any{
		"status":                    "registered",
		"pending_approval":          false,
		"user":                      u,
		"admin_email":               s.AdminEmail,
		"instance_disabled_modules": s.InstanceDisabledModules(),
	})
}

func (s *Service) handleAdminApproveUser(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID utente non valido")
		return
	}
	var targetUser string
	_ = s.DB.QueryRow("SELECT username FROM users WHERE id = ?", id).Scan(&targetUser)
	if targetUser == "" {
		targetUser = fmt.Sprintf("#%d", id)
	}
	res, err := s.DB.Exec("UPDATE users SET is_approved = 1 WHERE id = ?", id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore approvazione utente")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Utente non trovato")
		return
	}
	s.logAudit(audit.SeverityInfo, audit.CatUser, "USER_APPROVE", CurrentUser(r).Username, targetUser, clientIP(r), "Registration approved")
	writeJSON(w, http.StatusOK, map[string]any{"status": "approved", "id": id})
}

func (s *Service) handleAdminListInvites(w http.ResponseWriter, r *http.Request) {
	today := time.Now().UTC().Format("2006-01-02")
	rows, err := s.DB.Query(`
		SELECT i.id, i.code, i.label, i.max_uses, i.used_count, i.expires_at,
		       COALESCE(u.username, ''), i.created_at
		FROM registration_invites i
		LEFT JOIN users u ON u.id = i.created_by
		ORDER BY i.id DESC`)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento codici invito")
		return
	}
	defer rows.Close()

	list := []registrationInvite{}
	for rows.Next() {
		var inv registrationInvite
		if err := rows.Scan(
			&inv.ID, &inv.Code, &inv.Label, &inv.MaxUses, &inv.UsedCount,
			&inv.ExpiresAt, &inv.CreatedBy, &inv.CreatedAt,
		); err != nil {
			continue
		}
		inv.IsExpired = inv.ExpiresAt != "" && inv.ExpiresAt < today
		inv.Exhausted = inv.MaxUses > 0 && inv.UsedCount >= inv.MaxUses
		inv.IsActive = !inv.IsExpired && !inv.Exhausted
		list = append(list, inv)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"invites":           list,
		"registration_mode": s.effectiveRegMode(),
		"max_users":         s.MaxUsers,
	})
}

func (s *Service) handleAdminCreateInvite(w http.ResponseWriter, r *http.Request) {
	adminUser := CurrentUser(r)

	var req createInviteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	code := strings.ToUpper(strings.TrimSpace(req.Code))
	if code == "" {
		gen, err := generateRegistrationInviteCode()
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore generazione codice invito")
			return
		}
		code = gen
	} else if !validInviteRe.MatchString(code) {
		writeJSONError(w, http.StatusBadRequest, "Codice invito non valido (4–32 caratteri: A-Z, 0-9, -, _)")
		return
	}

	if req.MaxUses < 0 {
		req.MaxUses = 1
	}
	expiresAt := strings.TrimSpace(req.ExpiresAt)
	if expiresAt != "" {
		if _, err := time.Parse("2006-01-02", expiresAt); err != nil {
			writeJSONError(w, http.StatusBadRequest, "Formato data scadenza non valido (usare YYYY-MM-DD)")
			return
		}
	}

	label := strings.TrimSpace(req.Label)
	res, err := s.DB.Exec(`
		INSERT INTO registration_invites (code, label, max_uses, used_count, expires_at, created_by)
		VALUES (?, ?, ?, 0, ?, ?)`,
		code, label, req.MaxUses, expiresAt, adminUser.ID,
	)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			writeJSONError(w, http.StatusConflict, "Codice invito già esistente")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "Errore creazione codice invito")
		return
	}
	id, _ := res.LastInsertId()
	today := time.Now().UTC().Format("2006-01-02")
	isExpired := expiresAt != "" && expiresAt < today

	s.logAudit(audit.SeverityInfo, audit.CatAdmin, "INVITE_CREATE", adminUser.Username, code, clientIP(r),
		fmt.Sprintf("max_uses=%d expires=%s", req.MaxUses, expiresAt))

	writeJSON(w, http.StatusCreated, map[string]any{
		"invite": registrationInvite{
			ID:        id,
			Code:      code,
			Label:     label,
			MaxUses:   req.MaxUses,
			UsedCount: 0,
			ExpiresAt: expiresAt,
			CreatedBy: adminUser.Username,
			CreatedAt: time.Now().UTC().Format("2006-01-02 15:04:05"),
			IsExpired: isExpired,
			Exhausted: false,
			IsActive:  !isExpired,
		},
	})
}

func (s *Service) handleAdminDeleteInvite(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID invito non valido")
		return
	}
	var targetCode string
	_ = s.DB.QueryRow("SELECT code FROM registration_invites WHERE id = ?", id).Scan(&targetCode)
	if targetCode == "" {
		targetCode = fmt.Sprintf("#%d", id)
	}
	res, err := s.DB.Exec("DELETE FROM registration_invites WHERE id = ?", id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore revoca invito")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Codice invito non trovato")
		return
	}
	s.logAudit(audit.SeverityWarn, audit.CatAdmin, "INVITE_REVOKE", CurrentUser(r).Username, targetCode, clientIP(r), "")
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}
