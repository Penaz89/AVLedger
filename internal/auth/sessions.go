package auth

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strings"
	"time"
)

const sessionSeenThrottle = 2 * time.Minute

type SessionInfo struct {
	ID          string `json:"id"`
	IsCurrent   bool   `json:"is_current"`
	DeviceType  string `json:"device_type"` // "mobile" | "tablet" | "desktop" | "unknown"
	Browser     string `json:"browser"`
	OS          string `json:"os"`
	DeviceLabel string `json:"device_label"`
	IPAddress   string `json:"ip_address"`
	CreatedAt   string `json:"created_at"`
	LastSeenAt  string `json:"last_seen_at"`
	ExpiresAt   string `json:"expires_at"`
}

// sessionPublicID derives a stable, non-reversible public identifier from a session token
// so secret cookie tokens are never returned to the frontend or placed in DOM attributes.
func sessionPublicID(token string) string {
	sum := sha256.Sum256([]byte("avledger-sess-id:" + token))
	return hex.EncodeToString(sum[:8])
}

func truncateUA(ua string) string {
	ua = strings.TrimSpace(ua)
	if len(ua) > 256 {
		return ua[:256]
	}
	return ua
}

func parseSessionDevice(ua string) (deviceType, browser, osName, label string) {
	raw := strings.TrimSpace(ua)
	if raw == "" {
		return "unknown", "Unknown Browser", "Unknown OS", "Unknown Device"
	}
	low := strings.ToLower(raw)

	// OS detection
	switch {
	case strings.Contains(low, "ipad"):
		osName = "iPadOS"
		deviceType = "tablet"
	case strings.Contains(low, "iphone"):
		osName = "iOS"
		deviceType = "mobile"
	case strings.Contains(low, "android"):
		osName = "Android"
		if strings.Contains(low, "mobile") {
			deviceType = "mobile"
		} else {
			deviceType = "tablet"
		}
	case strings.Contains(low, "windows"):
		osName = "Windows"
		deviceType = "desktop"
	case strings.Contains(low, "mac os x") || strings.Contains(low, "macintosh"):
		osName = "macOS"
		deviceType = "desktop"
	case strings.Contains(low, "cros"):
		osName = "ChromeOS"
		deviceType = "desktop"
	case strings.Contains(low, "linux"):
		osName = "Linux"
		deviceType = "desktop"
	default:
		osName = "Unknown OS"
		deviceType = "unknown"
	}

	// Browser detection (order matters because Chrome/Edge/Samsung include Safari/Chrome tokens)
	switch {
	case strings.Contains(low, "edg/") || strings.Contains(low, "edga/") || strings.Contains(low, "edgios/"):
		browser = "Edge"
	case strings.Contains(low, "samsungbrowser/"):
		browser = "Samsung Internet"
	case strings.Contains(low, "opr/") || strings.Contains(low, "opera"):
		browser = "Opera"
	case strings.Contains(low, "firefox/") || strings.Contains(low, "fxios/"):
		browser = "Firefox"
	case strings.Contains(low, "vivaldi/"):
		browser = "Vivaldi"
	case strings.Contains(low, "brave"):
		browser = "Brave"
	case strings.Contains(low, "chrome/") || strings.Contains(low, "crios/"):
		browser = "Chrome"
	case strings.Contains(low, "safari/"):
		browser = "Safari"
	case strings.Contains(low, "curl/"):
		browser = "curl"
	default:
		browser = "Browser"
	}

	if osName == "Unknown OS" {
		label = browser
	} else {
		label = browser + " · " + osName
	}
	return deviceType, browser, osName, label
}

func (s *Service) createSessionWithMeta(userID int64, r *http.Request) (string, time.Time, error) {
	token, err := generateToken()
	if err != nil {
		return "", time.Time{}, err
	}
	pubID := sessionPublicID(token)
	now := time.Now()
	nowUnix := now.Unix()
	exp := now.Add(SessionTTL)

	ua := ""
	ip := ""
	if r != nil {
		ua = truncateUA(r.UserAgent())
		ip = clientIP(r)
	}

	_, err = s.DB.Exec(
		`INSERT INTO sessions (token, id, user_id, user_agent, ip_address, last_seen_at, expires_at, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		token, pubID, userID, ua, ip, nowUnix, exp.Unix(), nowUnix,
	)
	if err != nil {
		return "", time.Time{}, err
	}

	s.presenceMu.Lock()
	if s.sessSeen == nil {
		s.sessSeen = make(map[string]time.Time)
	}
	s.sessSeen[token] = now
	s.presenceMu.Unlock()

	return token, exp, nil
}

func (s *Service) touchSessionActivity(token string, r *http.Request, hasMeta bool) {
	if token == "" || s.DB == nil {
		return
	}
	now := time.Now()
	s.presenceMu.Lock()
	if s.sessSeen == nil {
		s.sessSeen = make(map[string]time.Time)
	}
	last, seen := s.sessSeen[token]
	needUpdate := !hasMeta || !seen || now.Sub(last) >= sessionSeenThrottle
	if needUpdate {
		s.sessSeen[token] = now
	}
	s.presenceMu.Unlock()

	if !needUpdate {
		return
	}
	ua := ""
	ip := ""
	if r != nil {
		ua = truncateUA(r.UserAgent())
		ip = clientIP(r)
	}
	pubID := sessionPublicID(token)
	_, _ = s.DB.Exec(`
		UPDATE sessions
		SET last_seen_at = ?,
		    id = CASE WHEN id = '' THEN ? ELSE id END,
		    user_agent = CASE WHEN user_agent = '' THEN ? ELSE user_agent END,
		    ip_address = CASE WHEN ? != '' THEN ? ELSE ip_address END
		WHERE token = ?`,
		now.Unix(), pubID, ua, ip, ip, token,
	)
}

func (s *Service) forgetSessionToken(token string) {
	if token == "" {
		return
	}
	s.presenceMu.Lock()
	delete(s.sessSeen, token)
	s.presenceMu.Unlock()
}

func currentSessionToken(r *http.Request) string {
	cookie, err := r.Cookie(SessionCookieName)
	if err != nil {
		return ""
	}
	return cookie.Value
}

func (s *Service) handleListSessions(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	curToken := currentSessionToken(r)
	isDemo := strings.EqualFold(u.Username, "demo")

	s.CleanExpiredSessions()

	rows, err := s.DB.Query(`
		SELECT token, id, user_agent, ip_address, created_at, last_seen_at, expires_at
		FROM sessions
		WHERE user_id = ? AND expires_at >= ?
		ORDER BY CASE WHEN token = ? THEN 0 ELSE 1 END ASC,
		         CASE WHEN last_seen_at > 0 THEN last_seen_at ELSE created_at END DESC,
		         created_at DESC`,
		u.ID, time.Now().Unix(), curToken,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento sessioni attive")
		return
	}
	defer rows.Close()

	sessions := []SessionInfo{}
	otherCount := 0
	for rows.Next() {
		var token, pubID, ua, ip string
		var createdAt, lastSeenAt, expiresAt int64
		if err := rows.Scan(&token, &pubID, &ua, &ip, &createdAt, &lastSeenAt, &expiresAt); err != nil {
			continue
		}
		isCurrent := token == curToken
		// On the public demo account, never expose other visitors' sessions or IP addresses.
		if isDemo && !isCurrent {
			continue
		}
		if pubID == "" {
			pubID = sessionPublicID(token)
		}
		if lastSeenAt <= 0 {
			lastSeenAt = createdAt
		}
		if isDemo {
			ip = ""
		}
		devType, browser, osName, label := parseSessionDevice(ua)
		if !isCurrent {
			otherCount++
		}
		sessions = append(sessions, SessionInfo{
			ID:          pubID,
			IsCurrent:   isCurrent,
			DeviceType:  devType,
			Browser:     browser,
			OS:          osName,
			DeviceLabel: label,
			IPAddress:   ip,
			CreatedAt:   time.Unix(createdAt, 0).UTC().Format(time.RFC3339),
			LastSeenAt:  time.Unix(lastSeenAt, 0).UTC().Format(time.RFC3339),
			ExpiresAt:   time.Unix(expiresAt, 0).UTC().Format(time.RFC3339),
		})
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"sessions":        sessions,
		"total":           len(sessions),
		"other_count":     otherCount,
		"demo_restricted": isDemo,
	})
}

func (s *Service) handleRevokeSession(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	if strings.EqualFold(u.Username, "demo") {
		writeJSONError(w, http.StatusForbidden, "Gestione sessioni disabilitata sull'account demo pubblico")
		return
	}

	targetID := strings.TrimSpace(r.PathValue("id"))
	if targetID == "" {
		writeJSONError(w, http.StatusBadRequest, "ID sessione non valido")
		return
	}

	curToken := currentSessionToken(r)
	// Match by stored public id or deterministic hash for legacy sessions not yet backfilled.
	rows, err := s.DB.Query(`SELECT token, id FROM sessions WHERE user_id = ?`, u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore ricerca sessione")
		return
	}
	var matchedToken string
	for rows.Next() {
		var tok, pid string
		if rows.Scan(&tok, &pid) != nil {
			continue
		}
		if pid == "" {
			pid = sessionPublicID(tok)
		}
		if pid == targetID {
			matchedToken = tok
			break
		}
	}
	rows.Close()

	if matchedToken == "" {
		writeJSONError(w, http.StatusNotFound, "Sessione non trovata")
		return
	}
	if matchedToken == curToken {
		writeJSONError(w, http.StatusBadRequest, "Usa Esci per chiudere la sessione corrente")
		return
	}

	if _, err := s.DB.Exec(`DELETE FROM sessions WHERE token = ? AND user_id = ?`, matchedToken, u.ID); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore revoca sessione")
		return
	}
	s.forgetSessionToken(matchedToken)

	writeJSON(w, http.StatusOK, map[string]any{"status": "revoked", "id": targetID})
}

func (s *Service) handleRevokeOtherSessions(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	if strings.EqualFold(u.Username, "demo") {
		writeJSONError(w, http.StatusForbidden, "Gestione sessioni disabilitata sull'account demo pubblico")
		return
	}

	curToken := currentSessionToken(r)
	var tokensToForget []string
	if rows, err := s.DB.Query(`SELECT token FROM sessions WHERE user_id = ? AND token != ?`, u.ID, curToken); err == nil {
		for rows.Next() {
			var tok string
			if rows.Scan(&tok) == nil && tok != "" {
				tokensToForget = append(tokensToForget, tok)
			}
		}
		rows.Close()
	}

	res, err := s.DB.Exec(`DELETE FROM sessions WHERE user_id = ? AND token != ?`, u.ID, curToken)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore disconnessione altri dispositivi")
		return
	}
	revoked, _ := res.RowsAffected()
	for _, tok := range tokensToForget {
		s.forgetSessionToken(tok)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"status":  "ok",
		"revoked": revoked,
	})
}
