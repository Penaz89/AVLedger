package notify

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"avledger/internal/audit"
	"avledger/internal/auth"
)

const (
	AppSettingAdminNotifyConfigKey = "admin_notify_config"
	AppSettingAdminNotifyStatusKey = "admin_notify_status"
)

type UserConfig struct {
	Enabled       bool   `json:"enabled"`
	Provider      string `json:"provider"`
	Endpoint      string `json:"endpoint"`
	Target        string `json:"target"`
	Secret        string `json:"-"`
	HasSecret     bool   `json:"has_secret"`
	Configured    bool   `json:"configured"`
	NotifyCerts   bool   `json:"notify_certs"`
	NotifyTooling bool   `json:"notify_tooling"`
	NotifyRecency bool   `json:"notify_recency"`
	LastSentAt    string `json:"last_sent_at,omitempty"`
	LastError     string `json:"last_error,omitempty"`
}

type AdminConfig struct {
	Enabled        bool   `json:"enabled"`
	Provider       string `json:"provider"`
	Endpoint       string `json:"endpoint"`
	Target         string `json:"target"`
	Secret         string `json:"secret,omitempty"`
	NotifyCrit     bool   `json:"notify_crit"`
	NotifyPending  bool   `json:"notify_pending"`
	NotifyBackupOK bool   `json:"notify_backup_ok"`
}

type AdminPublicConfig struct {
	Enabled        bool   `json:"enabled"`
	Provider       string `json:"provider"`
	Endpoint       string `json:"endpoint"`
	Target         string `json:"target"`
	HasSecret      bool   `json:"has_secret"`
	Configured     bool   `json:"configured"`
	NotifyCrit     bool   `json:"notify_crit"`
	NotifyPending  bool   `json:"notify_pending"`
	NotifyBackupOK bool   `json:"notify_backup_ok"`
}

type AdminStatus struct {
	LastSentAt string `json:"last_sent_at,omitempty"`
	LastError  string `json:"last_error,omitempty"`
}

type Service struct {
	DB              *sql.DB
	Auth            *auth.Service
	Audit           *audit.Service
	HTTPClient      *http.Client // optional override for tests
	TelegramBaseURL string       // optional override for tests

	coolMu   sync.Mutex
	cooldown map[string]time.Time
	asyncCh  chan audit.Entry
	stopOnce sync.Once
	stopCh   chan struct{}
}

func NewService(db *sql.DB, authSvc *auth.Service, auditSvc *audit.Service) *Service {
	return &Service{
		DB:       db,
		Auth:     authSvc,
		Audit:    auditSvc,
		cooldown: make(map[string]time.Time),
		asyncCh:  make(chan audit.Entry, 64),
		stopCh:   make(chan struct{}),
	}
}

func (s *Service) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/notify/config", s.Auth.RequireAuth(s.handleUserGetConfig))
	mux.HandleFunc("PUT /api/notify/config", s.Auth.RequireAuth(s.handleUserSaveConfig))
	mux.HandleFunc("POST /api/notify/test", s.Auth.RequireAuth(s.handleUserTest))

	mux.HandleFunc("GET /api/admin/notify/config", s.Auth.RequireAdmin(s.handleAdminGetConfig))
	mux.HandleFunc("PUT /api/admin/notify/config", s.Auth.RequireAdmin(s.handleAdminSaveConfig))
	mux.HandleFunc("POST /api/admin/notify/test", s.Auth.RequireAdmin(s.handleAdminTest))
}

// Start launches the background deadline alert scheduler and async Admin real-time push dispatcher.
func (s *Service) Start(ctx context.Context) {
	if s == nil {
		return
	}

	// Real-time Admin push worker (bounded buffer, never blocks audit recording)
	go func() {
		for {
			select {
			case <-ctx.Done():
				s.stopOnce.Do(func() { close(s.stopCh) })
				return
			case entry := <-s.asyncCh:
				s.dispatchAdminAuditEntry(ctx, entry)
			}
		}
	}()

	// Periodic per-user deadline check (Certs, Tooling, 6/24M Recency) + dedup log cleanup
	go func() {
		select {
		case <-time.After(30 * time.Second):
			s.CheckUserDeadlines(ctx)
			s.pruneSentLog()
		case <-ctx.Done():
			return
		}

		ticker := time.NewTicker(6 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.CheckUserDeadlines(ctx)
				s.pruneSentLog()
			}
		}
	}()
}

// HandleAuditEvent is intended to be wired into auditSvc.OnRecord for instant Admin push alerts.
func (s *Service) HandleAuditEvent(e audit.Entry) {
	if s == nil {
		return
	}
	select {
	case s.asyncCh <- e:
	default:
		// Drop rather than blocking when queue is saturated
	}
}

func (s *Service) shouldCooldown(key string, window time.Duration) bool {
	now := time.Now()
	s.coolMu.Lock()
	defer s.coolMu.Unlock()
	if prev, ok := s.cooldown[key]; ok && now.Sub(prev) < window {
		return true
	}
	s.cooldown[key] = now
	// Opportunistic cleanup
	if len(s.cooldown) > 128 {
		for k, ts := range s.cooldown {
			if now.Sub(ts) > 10*time.Minute {
				delete(s.cooldown, k)
			}
		}
	}
	return false
}

func (s *Service) dispatchAdminAuditEntry(ctx context.Context, e audit.Entry) {
	cfg := s.LoadAdminConfig()
	if !cfg.Enabled || !cfg.isConfigured() {
		return
	}

	var shouldSend bool
	var title string
	switch {
	case e.Severity == audit.SeverityCrit && cfg.NotifyCrit:
		shouldSend = true
		title = fmt.Sprintf("AVLedger CRIT - %s", e.Action)
	case e.Action == "REGISTER_PENDING" && cfg.NotifyPending:
		shouldSend = true
		title = "AVLedger - New Account Pending Approval"
	case e.Action == "CLOUD_UPLOAD" && cfg.NotifyBackupOK:
		shouldSend = true
		title = "AVLedger - S3 Cloud Backup Uploaded"
	}
	if !shouldSend {
		return
	}

	// Avoid flooding admin's phone on bursts of identical CRIT errors (60s cooldown per action)
	if e.Severity == audit.SeverityCrit && s.shouldCooldown("adm:"+e.Action, 60*time.Second) {
		return
	}

	var parts []string
	if e.Actor != "" {
		if e.Target != "" {
			parts = append(parts, fmt.Sprintf("%s -> %s", e.Actor, e.Target))
		} else {
			parts = append(parts, "Actor: "+e.Actor)
		}
	} else if e.Target != "" {
		parts = append(parts, "Target: "+e.Target)
	}
	if e.IPAddress != "" {
		parts = append(parts, "IP: "+e.IPAddress)
	}
	if e.Detail != "" {
		parts = append(parts, e.Detail)
	}
	body := strings.Join(parts, "\n")
	if body == "" {
		body = fmt.Sprintf("[%s] %s", e.Category, e.Action)
	}

	sendCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	st := s.LoadAdminStatus()
	if err := s.sendPush(sendCtx, cfg.toChannel(), Message{
		Title:    title,
		Body:     body,
		Severity: e.Severity,
		Event:    e.Action,
	}, true); err != nil {
		st.LastError = err.Error()
		s.saveAdminStatus(st)
		log.Printf("notify(admin): failed to push %s: %v", e.Action, err)
		return
	}
	st.LastSentAt = time.Now().UTC().Format(time.RFC3339)
	st.LastError = ""
	s.saveAdminStatus(st)
}

// ── Per-User Deadline Alerts (Certs, Tooling, 6/24M Recency) ──

func milestoneForDaysLeft(daysLeft, warnDays int) (string, string) {
	if warnDays <= 0 {
		warnDays = 30
	}
	if daysLeft < 0 {
		return "expired", "CRIT"
	}
	if daysLeft > warnDays {
		return "", ""
	}
	switch {
	case daysLeft <= 1:
		return "1d", "CRIT"
	case daysLeft <= 7:
		return "7d", "WARN"
	case daysLeft <= 14:
		return "14d", "WARN"
	default:
		return "30d", "WARN"
	}
}

func (s *Service) alreadySent(key string) bool {
	var dummy string
	err := s.DB.QueryRow("SELECT dedup_key FROM notify_sent_log WHERE dedup_key = ?", key).Scan(&dummy)
	return err == nil
}

func (s *Service) markSent(key string) {
	_, _ = s.DB.Exec(
		`INSERT INTO notify_sent_log (dedup_key, sent_at) VALUES (?, ?)
		 ON CONFLICT(dedup_key) DO UPDATE SET sent_at = excluded.sent_at`,
		key, time.Now().UTC().Format(time.RFC3339),
	)
}

func (s *Service) pruneSentLog() {
	cutoff := time.Now().UTC().AddDate(0, 0, -90).Format(time.RFC3339)
	_, _ = s.DB.Exec("DELETE FROM notify_sent_log WHERE sent_at < ?", cutoff)
}

// CheckUserDeadlines evaluates all enabled users' Certs, Tooling, and 6/24M Recency deadlines
// and sends deduplicated push notifications. Returns the number of notifications dispatched.
func (s *Service) CheckUserDeadlines(ctx context.Context) int {
	if s == nil || s.DB == nil {
		return 0
	}

	type userRow struct {
		userID        int64
		username      string
		isAdmin       bool
		cfg           UserConfig
		disabledMods  []string
	}

	rows, err := s.DB.Query(`
		SELECT c.user_id, u.username, u.is_admin, COALESCE(u.disabled_modules, '[]'),
		       c.provider, c.endpoint, c.target, c.secret,
		       c.notify_certs, c.notify_tooling, c.notify_recency
		FROM user_notify_configs c
		JOIN users u ON u.id = c.user_id
		WHERE c.enabled = 1 AND u.is_approved = 1 AND LOWER(u.username) != 'demo'`)
	if err != nil {
		return 0
	}
	var users []userRow
	for rows.Next() {
		var r userRow
		var disabledRaw string
		var nc, nt, nr int
		if err := rows.Scan(
			&r.userID, &r.username, &r.isAdmin, &disabledRaw,
			&r.cfg.Provider, &r.cfg.Endpoint, &r.cfg.Target, &r.cfg.Secret,
			&nc, &nt, &nr,
		); err == nil {
			r.cfg.Enabled = true
			r.cfg.NotifyCerts = nc == 1
			r.cfg.NotifyTooling = nt == 1
			r.cfg.NotifyRecency = nr == 1
			r.disabledMods = auth.ParseDisabledModules(disabledRaw)
			users = append(users, r)
		}
	}
	rows.Close()

	todayUTC := time.Now().UTC().Truncate(24 * time.Hour)
	sentCount := 0

	modAllowed := func(u userRow, id string) bool {
		if s.Auth != nil && !s.Auth.IsModuleAllowed(id) {
			return false
		}
		for _, d := range u.disabledMods {
			if d == id {
				return false
			}
		}
		return true
	}

	for _, u := range users {
		ch := u.cfg.toChannel()
		if _, err := ValidateChannel(ch, u.isAdmin); err != nil {
			continue
		}

		type pendingAlert struct {
			dedupKey string
			severity string
			line     string
		}
		var alerts []pendingAlert
		maxSev := "INFO"
		bumpSev := func(sev string) {
			if sev == "CRIT" || (sev == "WARN" && maxSev == "INFO") {
				maxSev = sev
			}
		}

		// 1. Certs & Currency deadlines (materialize rows before querying notify_sent_log; SQLite MaxOpenConns=1)
		if u.cfg.NotifyCerts && modAllowed(u, "certs") {
			type certItem struct {
				id       int64
				name     string
				expStr   string
				warnDays int
			}
			var certs []certItem
			cRows, err := s.DB.Query(
				"SELECT id, name, expiry_date, warn_days FROM user_certs WHERE user_id = ? AND expiry_date != ''",
				u.userID,
			)
			if err == nil {
				for cRows.Next() {
					var item certItem
					if cRows.Scan(&item.id, &item.name, &item.expStr, &item.warnDays) == nil {
						certs = append(certs, item)
					}
				}
				cRows.Close()
			}
			for _, item := range certs {
				expT, pErr := time.Parse("2006-01-02", item.expStr)
				if pErr != nil {
					continue
				}
				daysLeft := int(expT.Sub(todayUTC).Hours() / 24)
				ms, sev := milestoneForDaysLeft(daysLeft, item.warnDays)
				if ms == "" {
					continue
				}
				dk := fmt.Sprintf("cert:%d:%d:%s:%s", u.userID, item.id, item.expStr, ms)
				if s.alreadySent(dk) {
					continue
				}
				var desc string
				if daysLeft < 0 {
					desc = fmt.Sprintf("[CERT EXPIRED] %s (expired %s)", item.name, item.expStr)
				} else {
					desc = fmt.Sprintf("[CERT %dd] %s (due %s)", daysLeft, item.name, item.expStr)
				}
				alerts = append(alerts, pendingAlert{dedupKey: dk, severity: sev, line: desc})
				bumpSev(sev)
			}
		}

		// 2. Calibrated Tooling (personal + shared org tools)
		if u.cfg.NotifyTooling && modAllowed(u, "tooling") {
			type toolItem struct {
				id       int64
				name     string
				toolCode string
				dueStr   string
				warnDays int
			}
			var tools []toolItem
			tQuery := `
				SELECT id, name, tool_id, cal_due, warn_days
				FROM user_tools
				WHERE cal_due != '' AND (
					(org_id IS NULL AND user_id = ?)
					OR org_id IN (SELECT org_id FROM organization_members WHERE user_id = ?)
				)`
			tRows, err := s.DB.Query(tQuery, u.userID, u.userID)
			if err == nil {
				for tRows.Next() {
					var item toolItem
					if tRows.Scan(&item.id, &item.name, &item.toolCode, &item.dueStr, &item.warnDays) == nil {
						tools = append(tools, item)
					}
				}
				tRows.Close()
			}
			for _, item := range tools {
				dueT, pErr := time.Parse("2006-01-02", item.dueStr)
				if pErr != nil {
					continue
				}
				daysLeft := int(dueT.Sub(todayUTC).Hours() / 24)
				ms, sev := milestoneForDaysLeft(daysLeft, item.warnDays)
				if ms == "" {
					continue
				}
				dk := fmt.Sprintf("tool:%d:%d:%s:%s", u.userID, item.id, item.dueStr, ms)
				if s.alreadySent(dk) {
					continue
				}
				lbl := item.name
				if strings.TrimSpace(item.toolCode) != "" {
					lbl = fmt.Sprintf("%s (%s)", item.name, item.toolCode)
				}
				var desc string
				if daysLeft < 0 {
					desc = fmt.Sprintf("[TOOLING DO NOT USE] %s (cal expired %s)", lbl, item.dueStr)
				} else {
					desc = fmt.Sprintf("[TOOLING CAL %dd] %s (due %s)", daysLeft, lbl, item.dueStr)
				}
				alerts = append(alerts, pendingAlert{dedupKey: dk, severity: sev, line: desc})
				bumpSev(sev)
			}
		}

		// 3. EASA 6-in-24M Recency check (at most once per calendar month if < 6 active months & user has logbook entries)
		if u.cfg.NotifyRecency && modAllowed(u, "logbook") && modAllowed(u, "certs") {
			var totalEntries int
			_ = s.DB.QueryRow("SELECT COUNT(*) FROM logbook_entries WHERE user_id = ?", u.userID).Scan(&totalEntries)
			if totalEntries > 0 {
				cutoff24m := todayUTC.AddDate(-2, 0, 0).Format("2006-01-02")
				var activeMonths int
				_ = s.DB.QueryRow(`
					SELECT COUNT(DISTINCT substr(entry_date, 1, 7))
					FROM logbook_entries
					WHERE user_id = ? AND entry_date >= ?`,
					u.userID, cutoff24m,
				).Scan(&activeMonths)
				if activeMonths < 6 {
					ym := todayUTC.Format("2006-01")
					dk := fmt.Sprintf("recency:%d:%s", u.userID, ym)
					if !s.alreadySent(dk) {
						alerts = append(alerts, pendingAlert{
							dedupKey: dk,
							severity: "WARN",
							line:     fmt.Sprintf("[EASA RECENCY 6/24M] %d/6 active months in last 24 months", activeMonths),
						})
						bumpSev("WARN")
					}
				}
			}
		}

		if len(alerts) == 0 {
			continue
		}

		// Bundle user's pending alerts into one clean digest notification
		lines := make([]string, len(alerts))
		for i, a := range alerts {
			lines[i] = "• " + a.line
		}
		title := fmt.Sprintf("AVLedger - %d Maintenance Alert(s)", len(alerts))
		if len(alerts) == 1 {
			title = "AVLedger - Maintenance Alert"
		}

		sendCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
		err := s.sendPush(sendCtx, ch, Message{
			Title:    title,
			Body:     strings.Join(lines, "\n"),
			Severity: maxSev,
			Event:    "DEADLINE_ALERT",
		}, u.isAdmin)
		cancel()

		if err != nil {
			_, _ = s.DB.Exec("UPDATE user_notify_configs SET last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?", err.Error(), u.userID)
			log.Printf("notify(user=%s): failed: %v", u.username, err)
			continue
		}

		for _, a := range alerts {
			s.markSent(a.dedupKey)
		}
		_, _ = s.DB.Exec(
			"UPDATE user_notify_configs SET last_sent_at = ?, last_error = '', updated_at = CURRENT_TIMESTAMP WHERE user_id = ?",
			time.Now().UTC().Format(time.RFC3339), u.userID,
		)
		sentCount++
	}
	return sentCount
}

// ── Config Helpers ──

func (c UserConfig) isConfigured() bool {
	if c.Provider == ProviderTelegram {
		return c.Target != "" && c.Secret != ""
	}
	if c.Provider == ProviderGotify {
		return c.Endpoint != "" && c.Secret != ""
	}
	return c.Endpoint != ""
}

func (c UserConfig) toChannel() Channel {
	return Channel{
		Provider: c.Provider,
		Endpoint: c.Endpoint,
		Target:   c.Target,
		Secret:   c.Secret,
	}
}

func (s *Service) LoadUserConfig(userID int64) UserConfig {
	cfg := UserConfig{
		Provider:      ProviderNtfy,
		NotifyCerts:   true,
		NotifyTooling: true,
		NotifyRecency: true,
	}
	if s.DB == nil {
		return cfg
	}
	var en, nc, nt, nr int
	err := s.DB.QueryRow(`
		SELECT enabled, provider, endpoint, target, secret,
		       notify_certs, notify_tooling, notify_recency, last_sent_at, last_error
		FROM user_notify_configs WHERE user_id = ?`,
		userID,
	).Scan(
		&en, &cfg.Provider, &cfg.Endpoint, &cfg.Target, &cfg.Secret,
		&nc, &nt, &nr, &cfg.LastSentAt, &cfg.LastError,
	)
	if err != nil {
		return cfg
	}
	cfg.Enabled = en == 1
	cfg.Provider = normalizeProvider(cfg.Provider)
	cfg.NotifyCerts = nc == 1
	cfg.NotifyTooling = nt == 1
	cfg.NotifyRecency = nr == 1
	cfg.HasSecret = cfg.Secret != ""
	cfg.Configured = cfg.isConfigured()
	return cfg
}

func defaultAdminConfig() AdminConfig {
	return AdminConfig{
		Enabled:        false,
		Provider:       ProviderNtfy,
		NotifyCrit:     true,
		NotifyPending:  true,
		NotifyBackupOK: false,
	}
}

func (c AdminConfig) isConfigured() bool {
	if c.Provider == ProviderTelegram {
		return c.Target != "" && c.Secret != ""
	}
	if c.Provider == ProviderGotify {
		return c.Endpoint != "" && c.Secret != ""
	}
	return c.Endpoint != ""
}

func (c AdminConfig) toChannel() Channel {
	return Channel{
		Provider: c.Provider,
		Endpoint: c.Endpoint,
		Target:   c.Target,
		Secret:   c.Secret,
	}
}

func (c AdminConfig) toPublic() AdminPublicConfig {
	return AdminPublicConfig{
		Enabled:        c.Enabled,
		Provider:       normalizeProvider(c.Provider),
		Endpoint:       c.Endpoint,
		Target:         c.Target,
		HasSecret:      c.Secret != "",
		Configured:     c.isConfigured(),
		NotifyCrit:     c.NotifyCrit,
		NotifyPending:  c.NotifyPending,
		NotifyBackupOK: c.NotifyBackupOK,
	}
}

func (s *Service) LoadAdminConfig() AdminConfig {
	cfg := defaultAdminConfig()
	if s.DB == nil {
		return cfg
	}
	var raw string
	if err := s.DB.QueryRow("SELECT value FROM app_settings WHERE key = ?", AppSettingAdminNotifyConfigKey).Scan(&raw); err != nil || strings.TrimSpace(raw) == "" {
		return cfg
	}
	_ = json.Unmarshal([]byte(raw), &cfg)
	cfg.Provider = normalizeProvider(cfg.Provider)
	return cfg
}

func (s *Service) SaveAdminConfig(cfg AdminConfig) error {
	cfg.Provider = normalizeProvider(cfg.Provider)
	b, err := json.Marshal(cfg)
	if err != nil {
		return err
	}
	_, err = s.DB.Exec(`
		INSERT INTO app_settings (key, value, updated_at)
		VALUES (?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
		AppSettingAdminNotifyConfigKey, string(b),
	)
	return err
}

func (s *Service) LoadAdminStatus() AdminStatus {
	var st AdminStatus
	if s.DB == nil {
		return st
	}
	var raw string
	if err := s.DB.QueryRow("SELECT value FROM app_settings WHERE key = ?", AppSettingAdminNotifyStatusKey).Scan(&raw); err != nil || strings.TrimSpace(raw) == "" {
		return st
	}
	_ = json.Unmarshal([]byte(raw), &st)
	return st
}

func (s *Service) saveAdminStatus(st AdminStatus) {
	if s.DB == nil {
		return
	}
	b, err := json.Marshal(st)
	if err != nil {
		return
	}
	_, _ = s.DB.Exec(`
		INSERT INTO app_settings (key, value, updated_at)
		VALUES (?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
		AppSettingAdminNotifyStatusKey, string(b),
	)
}

// ── HTTP Handlers (Per-User & Admin) ──

type userConfigPayload struct {
	Enabled       bool   `json:"enabled"`
	Provider      string `json:"provider"`
	Endpoint      string `json:"endpoint"`
	Target        string `json:"target"`
	Secret        string `json:"secret"`
	ClearSecret   bool   `json:"clear_secret"`
	NotifyCerts   *bool  `json:"notify_certs"`
	NotifyTooling *bool  `json:"notify_tooling"`
	NotifyRecency *bool  `json:"notify_recency"`
}

func (s *Service) handleUserGetConfig(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	isDemo := strings.EqualFold(u.Username, "demo")
	cfg := s.LoadUserConfig(u.ID)
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"config":          cfg,
		"demo_restricted": isDemo,
	})
}

func (s *Service) mergeUserPayload(cur UserConfig, req userConfigPayload) UserConfig {
	next := UserConfig{
		Enabled:       req.Enabled,
		Provider:      normalizeProvider(req.Provider),
		Endpoint:      strings.TrimSpace(req.Endpoint),
		Target:        strings.TrimSpace(req.Target),
		Secret:        strings.TrimSpace(req.Secret),
		NotifyCerts:   cur.NotifyCerts,
		NotifyTooling: cur.NotifyTooling,
		NotifyRecency: cur.NotifyRecency,
		LastSentAt:    cur.LastSentAt,
		LastError:     cur.LastError,
	}
	if req.NotifyCerts != nil {
		next.NotifyCerts = *req.NotifyCerts
	}
	if req.NotifyTooling != nil {
		next.NotifyTooling = *req.NotifyTooling
	}
	if req.NotifyRecency != nil {
		next.NotifyRecency = *req.NotifyRecency
	}
	if next.Secret == "" && !req.ClearSecret {
		next.Secret = cur.Secret
	}
	next.HasSecret = next.Secret != ""
	next.Configured = next.isConfigured()
	return next
}

func (s *Service) handleUserSaveConfig(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	if strings.EqualFold(u.Username, "demo") {
		writeJSONError(w, http.StatusForbidden, "Notifiche push disabilitate sull'account demo pubblico")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
	var req userConfigPayload
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	cur := s.LoadUserConfig(u.ID)
	next := s.mergeUserPayload(cur, req)

	if next.Enabled {
		ch, err := ValidateChannel(next.toChannel(), u.IsAdmin)
		if err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		next.Endpoint = ch.Endpoint
		next.Target = ch.Target
	} else if next.Endpoint != "" {
		if _, err := validateEndpointURL(next.Endpoint, u.IsAdmin); err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
	}

	bInt := func(b bool) int {
		if b {
			return 1
		}
		return 0
	}
	_, err := s.DB.Exec(`
		INSERT INTO user_notify_configs (
			user_id, enabled, provider, endpoint, target, secret,
			notify_certs, notify_tooling, notify_recency, last_error, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', CURRENT_TIMESTAMP)
		ON CONFLICT(user_id) DO UPDATE SET
			enabled = excluded.enabled,
			provider = excluded.provider,
			endpoint = excluded.endpoint,
			target = excluded.target,
			secret = excluded.secret,
			notify_certs = excluded.notify_certs,
			notify_tooling = excluded.notify_tooling,
			notify_recency = excluded.notify_recency,
			last_error = '',
			updated_at = CURRENT_TIMESTAMP`,
		u.ID, bInt(next.Enabled), next.Provider, next.Endpoint, next.Target, next.Secret,
		bInt(next.NotifyCerts), bInt(next.NotifyTooling), bInt(next.NotifyRecency),
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio notifiche")
		return
	}

	saved := s.LoadUserConfig(u.ID)
	writeJSON(w, http.StatusOK, map[string]any{"config": saved})
}

func (s *Service) handleUserTest(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	if strings.EqualFold(u.Username, "demo") {
		writeJSONError(w, http.StatusForbidden, "Notifiche push disabilitate sull'account demo pubblico")
		return
	}
	if s.shouldCooldown(fmt.Sprintf("utest:%d", u.ID), 5*time.Second) {
		writeJSONError(w, http.StatusTooManyRequests, "Attendi qualche secondo prima di inviare un'altra notifica di test")
		return
	}
	var req userConfigPayload
	if r.Body != nil {
		r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
		_ = json.NewDecoder(r.Body).Decode(&req)
	}
	cur := s.LoadUserConfig(u.ID)
	var cfg UserConfig
	if strings.TrimSpace(req.Provider) != "" || strings.TrimSpace(req.Endpoint) != "" || strings.TrimSpace(req.Target) != "" || strings.TrimSpace(req.Secret) != "" {
		cfg = s.mergeUserPayload(cur, req)
	} else {
		cfg = cur
	}

	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	if err := s.sendPush(ctx, cfg.toChannel(), Message{
		Title:    "AVLedger - Test Notification",
		Body:     fmt.Sprintf("Push notifications active for @%s (%s).", u.Username, cfg.Provider),
		Severity: "INFO",
		Event:    "TEST",
	}, u.IsAdmin); err != nil {
		writeJSONError(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	_, _ = s.DB.Exec("UPDATE user_notify_configs SET last_error = '' WHERE user_id = ? AND last_error != ''", u.ID)
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

type adminConfigPayload struct {
	Enabled        bool   `json:"enabled"`
	Provider       string `json:"provider"`
	Endpoint       string `json:"endpoint"`
	Target         string `json:"target"`
	Secret         string `json:"secret"`
	ClearSecret    bool   `json:"clear_secret"`
	NotifyCrit     *bool  `json:"notify_crit"`
	NotifyPending  *bool  `json:"notify_pending"`
	NotifyBackupOK *bool  `json:"notify_backup_ok"`
}

func (s *Service) mergeAdminPayload(cur AdminConfig, req adminConfigPayload) AdminConfig {
	next := AdminConfig{
		Enabled:        req.Enabled,
		Provider:       normalizeProvider(req.Provider),
		Endpoint:       strings.TrimSpace(req.Endpoint),
		Target:         strings.TrimSpace(req.Target),
		Secret:         strings.TrimSpace(req.Secret),
		NotifyCrit:     cur.NotifyCrit,
		NotifyPending:  cur.NotifyPending,
		NotifyBackupOK: cur.NotifyBackupOK,
	}
	if req.NotifyCrit != nil {
		next.NotifyCrit = *req.NotifyCrit
	}
	if req.NotifyPending != nil {
		next.NotifyPending = *req.NotifyPending
	}
	if req.NotifyBackupOK != nil {
		next.NotifyBackupOK = *req.NotifyBackupOK
	}
	if next.Secret == "" && !req.ClearSecret {
		next.Secret = cur.Secret
	}
	return next
}

func (s *Service) handleAdminGetConfig(w http.ResponseWriter, r *http.Request) {
	cfg := s.LoadAdminConfig()
	st := s.LoadAdminStatus()
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"config": cfg.toPublic(),
		"status": st,
	})
}

func (s *Service) handleAdminSaveConfig(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
	var req adminConfigPayload
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	cur := s.LoadAdminConfig()
	next := s.mergeAdminPayload(cur, req)

	if next.Enabled {
		ch, err := ValidateChannel(next.toChannel(), true)
		if err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		next.Endpoint = ch.Endpoint
		next.Target = ch.Target
	} else if next.Endpoint != "" {
		if _, err := validateEndpointURL(next.Endpoint, true); err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
	}

	if err := s.SaveAdminConfig(next); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio notifiche admin")
		return
	}
	st := s.LoadAdminStatus()
	if st.LastError != "" {
		st.LastError = ""
		s.saveAdminStatus(st)
	}
	if s.Audit != nil {
		actor := "admin"
		if u := auth.CurrentUser(r); u != nil {
			actor = u.Username
		}
		s.Audit.Record(audit.SeverityWarn, audit.CatAdmin, "NOTIFY_CONFIG", actor, next.Provider, audit.ClientIP(r),
			fmt.Sprintf("enabled=%v crit=%v pending=%v backup_ok=%v", next.Enabled, next.NotifyCrit, next.NotifyPending, next.NotifyBackupOK))
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"config": next.toPublic(),
		"status": st,
	})
}

func (s *Service) handleAdminTest(w http.ResponseWriter, r *http.Request) {
	var req adminConfigPayload
	if r.Body != nil {
		r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
		_ = json.NewDecoder(r.Body).Decode(&req)
	}
	cur := s.LoadAdminConfig()
	var cfg AdminConfig
	if strings.TrimSpace(req.Provider) != "" || strings.TrimSpace(req.Endpoint) != "" || strings.TrimSpace(req.Target) != "" || strings.TrimSpace(req.Secret) != "" {
		cfg = s.mergeAdminPayload(cur, req)
	} else {
		cfg = cur
	}

	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	if err := s.sendPush(ctx, cfg.toChannel(), Message{
		Title:    "AVLedger Admin - Test Alert",
		Body:     fmt.Sprintf("Admin security & backup push alerts active (%s).", cfg.Provider),
		Severity: "INFO",
		Event:    "ADMIN_TEST",
	}, true); err != nil {
		writeJSONError(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	st := s.LoadAdminStatus()
	if st.LastError != "" {
		st.LastError = ""
		s.saveAdminStatus(st)
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
