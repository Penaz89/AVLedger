package auth

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"

	"avledger/internal/audit"
)

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type changePWRequest struct {
	OldPassword string `json:"old_password"`
	NewPassword string `json:"new_password"`
}

type profileRequest struct {
	FullName        string `json:"full_name"`
	LicenceNumber   string `json:"licence_number"`
	DefaultCategory string `json:"default_category"`
	DefaultAircraft string `json:"default_aircraft"`
	DefaultJobType  string `json:"default_job_type"`
	Organization    string `json:"organization"`
}

type createUserRequest struct {
	Username      string `json:"username"`
	Password      string `json:"password"`
	FullName      string `json:"full_name"`
	LicenceNumber string `json:"licence_number"`
	IsAdmin       bool   `json:"is_admin"`
	IsModerator   bool   `json:"is_moderator"`
	Lang          string `json:"lang"`
}

type updateUserRoleRequest struct {
	IsAdmin     *bool `json:"is_admin"`
	IsModerator *bool `json:"is_moderator"`
}

type resetPWRequest struct {
	NewPassword string `json:"new_password"`
}

func (s *Service) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/auth/login", s.handleLogin)
	mux.HandleFunc("POST /api/auth/login/2fa", s.handleLogin2FA)
	mux.HandleFunc("POST /api/auth/register", s.handleRegister)
	mux.HandleFunc("GET /api/auth/privacy", s.handlePrivacyInfo)
	mux.HandleFunc("POST /api/auth/logout", s.handleLogout)
	mux.HandleFunc("GET /api/auth/me", s.handleMe)
	mux.HandleFunc("POST /api/auth/ping", s.RequireAuth(s.handlePing))
	mux.HandleFunc("POST /api/auth/change-password", s.RequireAuth(s.handleChangePassword))
	mux.HandleFunc("POST /api/auth/delete-account", s.RequireAuth(s.handleDeleteOwnAccount))
	mux.HandleFunc("PUT /api/auth/profile", s.RequireAuth(s.handleUpdateProfile))
	mux.HandleFunc("PUT /api/auth/modules", s.RequireAuth(s.handleUpdateUserModules))
	mux.HandleFunc("GET /api/auth/2fa/status", s.RequireAuth(s.handleTOTPStatus))
	mux.HandleFunc("POST /api/auth/2fa/setup", s.RequireAuth(s.handleTOTPSetup))
	mux.HandleFunc("POST /api/auth/2fa/enable", s.RequireAuth(s.handleTOTPEnable))
	mux.HandleFunc("POST /api/auth/2fa/disable", s.RequireAuth(s.handleTOTPDisable))
	mux.HandleFunc("POST /api/auth/2fa/recovery-codes", s.RequireAuth(s.handleTOTPRegenerateRecovery))
	mux.HandleFunc("GET /api/auth/sessions", s.RequireAuth(s.handleListSessions))
	mux.HandleFunc("POST /api/auth/sessions/revoke-others", s.RequireAuth(s.handleRevokeOtherSessions))
	mux.HandleFunc("DELETE /api/auth/sessions/{id}", s.RequireAuth(s.handleRevokeSession))
	mux.HandleFunc("GET /api/auth/export/json", s.RequireAuth(s.handlePersonalExportJSON))
	mux.HandleFunc("GET /api/auth/export/bundle", s.RequireAuth(s.handlePersonalExportBundle))
	mux.HandleFunc("POST /api/auth/import/preview", s.RequireAuth(s.handlePersonalImportPreview))
	mux.HandleFunc("POST /api/auth/import", s.RequireAuth(s.handlePersonalImport))

	mux.HandleFunc("GET /api/admin/users", s.RequireAdmin(s.handleAdminListUsers))
	mux.HandleFunc("POST /api/admin/users", s.RequireAdmin(s.handleAdminCreateUser))
	mux.HandleFunc("POST /api/admin/users/{id}/approve", s.RequireAdmin(s.handleAdminApproveUser))
	mux.HandleFunc("PUT /api/admin/users/{id}/role", s.RequireAdmin(s.handleAdminUpdateUserRole))
	mux.HandleFunc("DELETE /api/admin/users/{id}", s.RequireAdmin(s.handleAdminDeleteUser))
	mux.HandleFunc("POST /api/admin/users/{id}/reset-password", s.RequireAdmin(s.handleAdminResetPassword))
	mux.HandleFunc("POST /api/admin/users/{id}/reset-2fa", s.RequireAdmin(s.handleAdminReset2FA))

	mux.HandleFunc("GET /api/admin/invites", s.RequireAdmin(s.handleAdminListInvites))
	mux.HandleFunc("POST /api/admin/invites", s.RequireAdmin(s.handleAdminCreateInvite))
	mux.HandleFunc("DELETE /api/admin/invites/{id}", s.RequireAdmin(s.handleAdminDeleteInvite))

	mux.HandleFunc("GET /api/admin/modules", s.RequireAdmin(s.handleAdminGetModules))
	mux.HandleFunc("PUT /api/admin/modules", s.RequireAdmin(s.handleAdminUpdateModules))
}

func (s *Service) handleLogin(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r)
	now := time.Now()
	if s.loginLimiter != nil {
		if ok, retrySec := s.loginLimiter.check(ip, now); !ok {
			w.Header().Set("Retry-After", strconv.Itoa(retrySec))
			mins := (retrySec + 59) / 60
			s.logAudit(audit.SeverityCrit, audit.CatAuth, "LOGIN_RATE_LIMIT", "", "", ip,
				fmt.Sprintf("Rate limit active (%d min)", mins))
			writeJSONError(w, http.StatusTooManyRequests,
				fmt.Sprintf("Troppi tentativi di accesso. Riprova tra %d min.", mins))
			return
		}
	}

	var req loginRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}

	req.Username = strings.TrimSpace(req.Username)
	if req.Username == "" || req.Password == "" {
		writeJSONError(w, http.StatusBadRequest, "Username and password are required")
		return
	}
	if !s.DemoEnabled && strings.EqualFold(req.Username, "demo") {
		writeJSONError(w, http.StatusForbidden, "Account demo disabilitato su questa istanza")
		return
	}

	var u User
	var hash, disabledModsRaw string
	err := s.DB.QueryRow(`
		SELECT id, username, password, is_admin, is_moderator, is_approved, must_change_pw,
		       full_name, licence_number, default_category,
		       default_aircraft, default_job_type, organization, totp_enabled,
		       COALESCE(disabled_modules, '[]'), created_at
		FROM users WHERE username = ?`,
		req.Username,
	).Scan(
		&u.ID, &u.Username, &hash, &u.IsAdmin, &u.IsModerator, &u.IsApproved, &u.MustChangePW,
		&u.FullName, &u.LicenceNumber, &u.DefaultCategory,
		&u.DefaultAircraft, &u.DefaultJobType, &u.Organization, &u.TOTPEnabled,
		&disabledModsRaw, &u.CreatedAt,
	)
	if err != nil {
		if s.loginLimiter != nil {
			s.loginLimiter.recordFailure(ip, now)
		}
		s.logAudit(audit.SeverityWarn, audit.CatAuth, "LOGIN_FAIL", req.Username, "", ip, "Unknown user or invalid credentials")
		writeJSONError(w, http.StatusUnauthorized, "Credenziali non valide")
		return
	}
	u.DisabledModules = ParseDisabledModules(disabledModsRaw)

	if err := bcrypt.CompareHashAndPassword([]byte(hash), []byte(req.Password)); err != nil {
		if s.loginLimiter != nil {
			s.loginLimiter.recordFailure(ip, now)
		}
		s.logAudit(audit.SeverityWarn, audit.CatAuth, "LOGIN_FAIL", u.Username, "", ip, "Wrong password")
		writeJSONError(w, http.StatusUnauthorized, "Credenziali non valide")
		return
	}

	if !u.IsApproved {
		s.logAudit(audit.SeverityWarn, audit.CatAuth, "LOGIN_BLOCKED", u.Username, "", ip, "Account pending admin approval")
		writeJSONError(w, http.StatusForbidden, "Account in attesa di approvazione da parte dell'amministratore")
		return
	}

	if s.loginLimiter != nil {
		s.loginLimiter.reset(ip)
	}

	if strings.EqualFold(u.Username, "demo") {
		u.MustChangePW = false
		u.TOTPEnabled = false
	}

	// If 2FA is enabled on this account, issue a short-lived single-use challenge token
	// and defer session cookie creation until the TOTP or recovery code is verified.
	if u.TOTPEnabled {
		challengeTok, err := s.create2FAChallenge(u.ID, u.Username)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore avvio verifica 2FA")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"requires_2fa":    true,
			"challenge_token": challengeTok,
			"username":        u.Username,
		})
		return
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
	s.logAudit(audit.SeverityInfo, audit.CatAuth, "LOGIN_OK", u.Username, "", ip, "")

	writeJSON(w, http.StatusOK, map[string]any{
		"user":                      u,
		"admin_email":               s.AdminEmail,
		"instance_disabled_modules": s.InstanceDisabledModules(),
	})
}

func (s *Service) handleLogout(w http.ResponseWriter, r *http.Request) {
	if cookie, err := r.Cookie(SessionCookieName); err == nil && cookie.Value != "" {
		var uid int64
		if err := s.DB.QueryRow("SELECT user_id FROM sessions WHERE token = ?", cookie.Value).Scan(&uid); err == nil {
			s.clearPresence(uid)
		}
		_, _ = s.DB.Exec("DELETE FROM sessions WHERE token = ?", cookie.Value)
		s.forgetSessionToken(cookie.Value)
	}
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
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Service) handleMe(w http.ResponseWriter, r *http.Request) {
	u, ok := s.GetUserBySession(r)
	if !ok {
		writeJSONError(w, http.StatusUnauthorized, "Not authenticated")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"user":                      u,
		"admin_email":               s.AdminEmail,
		"instance_disabled_modules": s.InstanceDisabledModules(),
	})
}

func (s *Service) handlePing(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	s.touchPresence(u.ID, false)
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Service) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)

	if strings.EqualFold(u.Username, "demo") {
		writeJSONError(w, http.StatusForbidden, "Cambio password disabilitato per l'account demo")
		return
	}

	var req changePWRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}

	if len(req.NewPassword) < 4 {
		writeJSONError(w, http.StatusBadRequest, "La password deve avere almeno 4 caratteri")
		return
	}

	var currentHash string
	if err := s.DB.QueryRow("SELECT password FROM users WHERE id = ?", u.ID).Scan(&currentHash); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "User lookup error")
		return
	}

	if err := bcrypt.CompareHashAndPassword([]byte(currentHash), []byte(req.OldPassword)); err != nil {
		s.logAudit(audit.SeverityWarn, audit.CatAuth, "PW_CHANGE_FAIL", u.Username, "", clientIP(r), "Wrong current password")
		writeJSONError(w, http.StatusUnauthorized, "Password attuale errata")
		return
	}

	newHash, err := bcrypt.GenerateFromPassword([]byte(req.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Password hashing failed")
		return
	}

	if _, err := s.DB.Exec("UPDATE users SET password = ?, must_change_pw = 0 WHERE id = ?", string(newHash), u.ID); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Database error")
		return
	}

	// Revoke all other active sessions on password change (keeps current device logged in)
	if curToken := currentSessionToken(r); curToken != "" {
		_, _ = s.DB.Exec("DELETE FROM sessions WHERE user_id = ? AND token != ?", u.ID, curToken)
	}

	u.MustChangePW = false
	s.logAudit(audit.SeverityInfo, audit.CatAuth, "PW_CHANGE", u.Username, "", clientIP(r), "Password updated; other sessions revoked")
	writeJSON(w, http.StatusOK, map[string]any{
		"message": "Password aggiornata",
		"user":    u,
	})
}

func (s *Service) handleUpdateProfile(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)

	var req profileRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}

	fullName := strings.TrimSpace(req.FullName)
	licence := strings.TrimSpace(req.LicenceNumber)
	defCat := strings.TrimSpace(req.DefaultCategory)
	defAc := strings.TrimSpace(req.DefaultAircraft)
	defJob := strings.TrimSpace(req.DefaultJobType)
	org := strings.TrimSpace(req.Organization)

	if defCat == "" {
		defCat = "B1.1"
	}
	if defJob == "" {
		defJob = "Line"
	}

	_, err := s.DB.Exec(`
		UPDATE users
		SET full_name = ?, licence_number = ?, default_category = ?,
		    default_aircraft = ?, default_job_type = ?, organization = ?
		WHERE id = ?`,
		fullName, licence, defCat, defAc, defJob, org, u.ID,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio profilo")
		return
	}

	u.FullName = fullName
	u.LicenceNumber = licence
	u.DefaultCategory = defCat
	u.DefaultAircraft = defAc
	u.DefaultJobType = defJob
	u.Organization = org

	writeJSON(w, http.StatusOK, map[string]any{
		"user":                      u,
		"admin_email":               s.AdminEmail,
		"instance_disabled_modules": s.InstanceDisabledModules(),
	})
}

func (s *Service) handleAdminListUsers(w http.ResponseWriter, r *http.Request) {
	type userOrgBadge struct {
		ID   int64  `json:"id"`
		Name string `json:"name"`
		Code string `json:"code"`
		Role string `json:"role"`
	}

	// Load all org memberships in a single query grouped by user_id
	orgMap := make(map[int64][]userOrgBadge)
	if mRows, err := s.DB.Query(`
		SELECT m.user_id, o.id, o.name, o.code, m.role
		FROM organization_members m
		JOIN organizations o ON o.id = m.org_id
		ORDER BY LOWER(o.name) ASC, o.id ASC`); err == nil {
		for mRows.Next() {
			var uid int64
			var b userOrgBadge
			if mRows.Scan(&uid, &b.ID, &b.Name, &b.Code, &b.Role) == nil {
				orgMap[uid] = append(orgMap[uid], b)
			}
		}
		mRows.Close()
	}

	rows, err := s.DB.Query(`
		SELECT u.id, u.username, u.is_admin, u.is_moderator, u.is_approved, u.must_change_pw,
		       u.full_name, u.licence_number, u.default_category,
		       u.default_aircraft, u.default_job_type, u.organization, u.totp_enabled,
		       u.created_at, COALESCE(u.last_seen_at, ''),
		       (SELECT COUNT(*) FROM logbook_entries le WHERE le.user_id = u.id) AS entry_count
		FROM users u
		ORDER BY u.is_approved ASC, u.id ASC`)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Database error")
		return
	}
	defer rows.Close()

	type adminUserItem struct {
		User
		EntryCount int            `json:"entry_count"`
		IsOnline   bool           `json:"is_online"`
		LastSeenAt string         `json:"last_seen_at"`
		Orgs       []userOrgBadge `json:"orgs"`
	}

	users := []adminUserItem{}
	for rows.Next() {
		var item adminUserItem
		var storedLastSeen string
		if err := rows.Scan(
			&item.ID, &item.Username, &item.IsAdmin, &item.IsModerator, &item.IsApproved, &item.MustChangePW,
			&item.FullName, &item.LicenceNumber, &item.DefaultCategory,
			&item.DefaultAircraft, &item.DefaultJobType, &item.Organization, &item.TOTPEnabled,
			&item.CreatedAt, &storedLastSeen, &item.EntryCount,
		); err != nil {
			continue
		}
		item.IsOnline, item.LastSeenAt = s.presenceStatus(item.ID, storedLastSeen)
		if list := orgMap[item.ID]; list != nil {
			item.Orgs = list
		} else {
			item.Orgs = []userOrgBadge{}
		}
		users = append(users, item)
	}

	writeJSON(w, http.StatusOK, map[string]any{"users": users})
}

func (s *Service) handleAdminCreateUser(w http.ResponseWriter, r *http.Request) {
	var req createUserRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}

	req.Username = strings.TrimSpace(req.Username)
	if req.Username == "" || len(req.Password) < 4 {
		writeJSONError(w, http.StatusBadRequest, "Username richiesto e password minimo 4 caratteri")
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Password hashing failed")
		return
	}

	isAdminInt := 0
	if req.IsAdmin {
		isAdminInt = 1
	}
	isModInt := 0
	if req.IsModerator && !strings.EqualFold(req.Username, "demo") {
		isModInt = 1
	}

	mustChangeInt := 1
	if strings.EqualFold(req.Username, "demo") {
		mustChangeInt = 0
		isAdminInt = 0
	}

	res, err := s.DB.Exec(`
		INSERT INTO users (username, password, is_admin, is_moderator, must_change_pw, full_name, licence_number)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		req.Username, string(hash), isAdminInt, isModInt, mustChangeInt,
		strings.TrimSpace(req.FullName), strings.TrimSpace(req.LicenceNumber),
	)
	if err != nil {
		writeJSONError(w, http.StatusConflict, "Username già esistente")
		return
	}

	id, _ := res.LastInsertId()
	if !strings.EqualFold(req.Username, "demo") {
		seedWelcomeMarkdownNote(s.DB, id, req.Lang)
	}
	s.logAudit(audit.SeverityInfo, audit.CatUser, "USER_CREATE", CurrentUser(r).Username, req.Username, clientIP(r),
		fmt.Sprintf("admin=%v mod=%v", isAdminInt == 1, isModInt == 1))
	writeJSON(w, http.StatusCreated, map[string]any{
		"id":       id,
		"username": req.Username,
	})
}

func (s *Service) handleAdminUpdateUserRole(w http.ResponseWriter, r *http.Request) {
	me := CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "Invalid user ID")
		return
	}

	var req updateUserRoleRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}

	var username string
	var curAdmin, curMod bool
	if err := s.DB.QueryRow("SELECT username, is_admin, is_moderator FROM users WHERE id = ?", id).Scan(&username, &curAdmin, &curMod); err != nil {
		writeJSONError(w, http.StatusNotFound, "Utente non trovato")
		return
	}
	if strings.EqualFold(username, "demo") {
		writeJSONError(w, http.StatusForbidden, "Non è possibile modificare i privilegi dell'account demo")
		return
	}

	nextAdmin := curAdmin
	if req.IsAdmin != nil {
		if id == me.ID && !*req.IsAdmin {
			writeJSONError(w, http.StatusBadRequest, "Non puoi rimuovere i privilegi admin al tuo account")
			return
		}
		nextAdmin = *req.IsAdmin
	}
	nextMod := curMod
	if req.IsModerator != nil {
		nextMod = *req.IsModerator
	}

	aInt, mInt := 0, 0
	if nextAdmin {
		aInt = 1
	}
	if nextMod {
		mInt = 1
	}
	if _, err := s.DB.Exec("UPDATE users SET is_admin = ?, is_moderator = ? WHERE id = ?", aInt, mInt, id); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Database error")
		return
	}

	s.logAudit(audit.SeverityWarn, audit.CatUser, "USER_ROLE_CHANGE", me.Username, username, clientIP(r),
		fmt.Sprintf("admin=%v mod=%v", nextAdmin, nextMod))

	writeJSON(w, http.StatusOK, map[string]any{
		"id":           id,
		"is_admin":     nextAdmin,
		"is_moderator": nextMod,
	})
}

func (s *Service) handleAdminDeleteUser(w http.ResponseWriter, r *http.Request) {
	me := CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "Invalid user ID")
		return
	}
	if id == me.ID {
		writeJSONError(w, http.StatusBadRequest, "Non puoi eliminare il tuo stesso account")
		return
	}

	var targetUser string
	_ = s.DB.QueryRow("SELECT username FROM users WHERE id = ?", id).Scan(&targetUser)
	if targetUser == "" {
		targetUser = fmt.Sprintf("#%d", id)
	}

	var tokens []string
	if rows, qErr := s.DB.Query("SELECT token FROM sessions WHERE user_id = ?", id); qErr == nil {
		for rows.Next() {
			var tok string
			if rows.Scan(&tok) == nil && tok != "" {
				tokens = append(tokens, tok)
			}
		}
		rows.Close()
	}

	res, err := s.DB.Exec("DELETE FROM users WHERE id = ?", id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Database error")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Utente non trovato")
		return
	}
	_, _ = s.DB.Exec(
		"DELETE FROM notify_sent_log WHERE dedup_key LIKE ? OR dedup_key LIKE ? OR dedup_key LIKE ?",
		fmt.Sprintf("cert:%d:%%", id), fmt.Sprintf("tool:%d:%%", id), fmt.Sprintf("recency:%d:%%", id),
	)
	s.clearPresence(id)
	for _, tok := range tokens {
		s.forgetSessionToken(tok)
	}
	if s.OnUserDeleted != nil {
		go s.OnUserDeleted()
	}

	s.logAudit(audit.SeverityWarn, audit.CatUser, "USER_DELETE", me.Username, targetUser, clientIP(r), "Account & data deleted by admin")
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *Service) handleAdminResetPassword(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "Invalid user ID")
		return
	}

	var req resetPWRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	if len(req.NewPassword) < 4 {
		writeJSONError(w, http.StatusBadRequest, "La password deve avere almeno 4 caratteri")
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Password hashing failed")
		return
	}

	res, err := s.DB.Exec("UPDATE users SET password = ?, must_change_pw = 1 WHERE id = ?", string(hash), id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Database error")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Utente non trovato")
		return
	}

	var targetUser string
	_ = s.DB.QueryRow("SELECT username FROM users WHERE id = ?", id).Scan(&targetUser)
	if targetUser == "" {
		targetUser = fmt.Sprintf("#%d", id)
	}

	// Invalidate existing sessions for the reset user
	_, _ = s.DB.Exec("DELETE FROM sessions WHERE user_id = ?", id)

	s.logAudit(audit.SeverityWarn, audit.CatUser, "USER_RESET_PW", CurrentUser(r).Username, targetUser, clientIP(r), "Temporary password set; sessions revoked")
	writeJSON(w, http.StatusOK, map[string]string{"status": "reset"})
}
