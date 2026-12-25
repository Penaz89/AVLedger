package auth

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/bcrypt"

	"avledger/internal/audit"
)

const (
	SessionCookieName = "avledger_session"
	SessionTTL        = 30 * 24 * time.Hour
	OnlineWindow      = 3 * time.Minute
	dbSeenThrottle    = 5 * time.Minute
)

type ctxKey string

const userCtxKey ctxKey = "auth_user"

type User struct {
	ID              int64  `json:"id"`
	Username        string `json:"username"`
	IsAdmin         bool   `json:"is_admin"`
	IsModerator     bool   `json:"is_moderator"`
	IsApproved      bool   `json:"is_approved"`
	MustChangePW    bool   `json:"must_change_pw"`
	FullName        string `json:"full_name"`
	LicenceNumber   string `json:"licence_number"`
	DefaultCategory string `json:"default_category"`
	DefaultAircraft string `json:"default_aircraft"`
	DefaultJobType  string `json:"default_job_type"`
	Organization    string   `json:"organization"`
	TOTPEnabled     bool     `json:"totp_enabled"`
	DisabledModules []string `json:"disabled_modules"`
	CreatedAt       string   `json:"created_at"`
}

type Service struct {
	DB               *sql.DB
	CookieSecure     bool
	AppVersion       string
	DemoEnabled      bool
	RegistrationMode string
	MaxUsers            int
	AdminEmail          string
	BackupRetentionDays int
	BackupIntervalHours int
	DemoResetHours      int
	PrivacyURL          string
	PrivacyController   string
	PrivacyHosting      string
	AttachmentsDir      string
	MaxAttachmentBytes  int64
	OnUserDeleted       func()
	Audit               *audit.Service
	loginLimiter        *loginRateLimiter
	registerLimiter     *registerRateLimiter

	presenceMu sync.RWMutex
	lastSeen   map[int64]time.Time
	dbSeen     map[int64]time.Time
	sessSeen   map[string]time.Time

	totpMu           sync.Mutex
	pendingTOTP      map[int64]pendingTOTPSetup
	pending2FALogins map[string]pending2FALogin

	modMu            sync.RWMutex
	modLoaded        bool
	instanceDisabled map[string]bool
}

func NewService(db *sql.DB, cookieSecure bool) *Service {
	return &Service{
		DB:               db,
		CookieSecure:     cookieSecure,
		DemoEnabled:      true,
		RegistrationMode: "closed",
		loginLimiter:     newLoginRateLimiter(),
		registerLimiter:  newRegisterRateLimiter(),
		lastSeen:         make(map[int64]time.Time),
		dbSeen:           make(map[int64]time.Time),
		sessSeen:         make(map[string]time.Time),
		pendingTOTP:      make(map[int64]pendingTOTPSetup),
		pending2FALogins: make(map[string]pending2FALogin),
	}
}

func (s *Service) logAudit(severity, category, action, actor, target, ip, detail string) {
	if s != nil && s.Audit != nil {
		s.Audit.Record(severity, category, action, actor, target, ip, detail)
	}
}

func (s *Service) touchPresence(userID int64, forceDB bool) {
	now := time.Now()
	s.presenceMu.Lock()
	if s.lastSeen == nil {
		s.lastSeen = make(map[int64]time.Time)
	}
	if s.dbSeen == nil {
		s.dbSeen = make(map[int64]time.Time)
	}
	s.lastSeen[userID] = now
	shouldWriteDB := forceDB || now.Sub(s.dbSeen[userID]) >= dbSeenThrottle
	if shouldWriteDB {
		s.dbSeen[userID] = now
	}
	s.presenceMu.Unlock()

	if shouldWriteDB && s.DB != nil {
		_, _ = s.DB.Exec("UPDATE users SET last_seen_at = ? WHERE id = ?", now.UTC().Format(time.RFC3339), userID)
	}
}

func (s *Service) clearPresence(userID int64) {
	s.presenceMu.Lock()
	delete(s.lastSeen, userID)
	s.presenceMu.Unlock()
	s.cleanExpiredPendingTOTP()
}

func (s *Service) presenceStatus(userID int64, storedLastSeen string) (bool, string) {
	s.presenceMu.RLock()
	ts, ok := s.lastSeen[userID]
	s.presenceMu.RUnlock()
	if ok {
		return time.Since(ts) <= OnlineWindow, ts.UTC().Format(time.RFC3339)
	}
	return false, storedLastSeen
}

func (s *Service) SeedAdmin(username, password string) {
	var count int
	if err := s.DB.QueryRow("SELECT COUNT(*) FROM users WHERE is_admin = 1").Scan(&count); err != nil {
		log.Printf("auth: check admin error: %v", err)
		return
	}
	if count > 0 {
		return
	}

	hashed, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		log.Printf("auth: hash admin password error: %v", err)
		return
	}

	res, err := s.DB.Exec(
		`INSERT INTO users (username, password, is_admin, must_change_pw, default_category, default_job_type)
		 VALUES (?, ?, 1, 1, 'B1.1', 'Line')`,
		username, string(hashed),
	)
	if err != nil {
		log.Printf("auth: seed admin error: %v", err)
		return
	}
	if adminID, idErr := res.LastInsertId(); idErr == nil && adminID > 0 {
		seedWelcomeMarkdownNote(s.DB, adminID, "en")
	}
	log.Printf("auth: default admin created (%s) — password change required on first login", username)
}

func (s *Service) CleanExpiredSessions() {
	if s.DB != nil {
		_, _ = s.DB.Exec("DELETE FROM sessions WHERE expires_at < ?", time.Now().Unix())
	}
	cutoff := time.Now().Add(-24 * time.Hour)
	s.presenceMu.Lock()
	for tok, ts := range s.sessSeen {
		if ts.Before(cutoff) {
			delete(s.sessSeen, tok)
		}
	}
	s.presenceMu.Unlock()
	s.cleanExpiredPendingTOTP()
}

// StartSessionCleaner periodically purges expired session records (and their IP/UA metadata)
// in the background until ctx is cancelled.
func (s *Service) StartSessionCleaner(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(6 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.CleanExpiredSessions()
			}
		}
	}()
}

func generateToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func (s *Service) createSession(userID int64) (string, time.Time, error) {
	return s.createSessionWithMeta(userID, nil)
}

func (s *Service) GetUserBySession(r *http.Request) (*User, bool) {
	cookie, err := r.Cookie(SessionCookieName)
	if err != nil || cookie.Value == "" {
		return nil, false
	}

	var u User
	var expiresAt int64
	var sessID, sessUA, disabledModsRaw string
	err = s.DB.QueryRow(`
		SELECT u.id, u.username, u.is_admin, u.is_moderator, u.is_approved, u.must_change_pw,
		       u.full_name, u.licence_number, u.default_category,
		       u.default_aircraft, u.default_job_type, u.organization, u.totp_enabled,
		       COALESCE(u.disabled_modules, '[]'),
		       u.created_at, sess.expires_at, sess.id, sess.user_agent
		FROM sessions sess
		JOIN users u ON u.id = sess.user_id
		WHERE sess.token = ?`,
		cookie.Value,
	).Scan(
		&u.ID, &u.Username, &u.IsAdmin, &u.IsModerator, &u.IsApproved, &u.MustChangePW,
		&u.FullName, &u.LicenceNumber, &u.DefaultCategory,
		&u.DefaultAircraft, &u.DefaultJobType, &u.Organization, &u.TOTPEnabled,
		&disabledModsRaw,
		&u.CreatedAt, &expiresAt, &sessID, &sessUA,
	)
	if err != nil {
		return nil, false
	}
	u.DisabledModules = ParseDisabledModules(disabledModsRaw)

	if time.Now().Unix() > expiresAt {
		_, _ = s.DB.Exec("DELETE FROM sessions WHERE token = ?", cookie.Value)
		s.forgetSessionToken(cookie.Value)
		return nil, false
	}

	if !u.IsApproved {
		return nil, false
	}

	if strings.EqualFold(u.Username, "demo") {
		if !s.DemoEnabled {
			return nil, false
		}
		u.MustChangePW = false
	}

	s.touchPresence(u.ID, false)
	s.touchSessionActivity(cookie.Value, r, sessID != "" && sessUA != "")
	return &u, true
}

func (s *Service) RequireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, ok := s.GetUserBySession(r)
		if !ok {
			writeJSONError(w, http.StatusUnauthorized, "Authentication required")
			return
		}
		ctx := context.WithValue(r.Context(), userCtxKey, u)
		next(w, r.WithContext(ctx))
	}
}

func (s *Service) RequireAdmin(next http.HandlerFunc) http.HandlerFunc {
	return s.RequireAuth(func(w http.ResponseWriter, r *http.Request) {
		u := CurrentUser(r)
		if u == nil || !u.IsAdmin {
			writeJSONError(w, http.StatusForbidden, "Admin access required")
			return
		}
		next(w, r)
	})
}

func CurrentUser(r *http.Request) *User {
	u, _ := r.Context().Value(userCtxKey).(*User)
	return u
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
