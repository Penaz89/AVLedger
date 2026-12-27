package audit

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	SeverityInfo = "INFO"
	SeverityWarn = "WARN"
	SeverityCrit = "CRIT"

	CatAuth   = "AUTH"
	CatUser   = "USER"
	CatBackup = "BACKUP"
	CatAdmin  = "ADMIN"
	CatSystem = "SYSTEM"

	DefaultRetentionDays = 30
	DefaultMaxRows       = 5000
	maxSubscribers       = 16
	subChannelBuffer     = 64
)

type Entry struct {
	ID        int64  `json:"id"`
	CreatedAt string `json:"created_at"` // RFC3339 UTC
	Severity  string `json:"severity"`   // INFO | WARN | CRIT
	Category  string `json:"category"`   // AUTH | USER | BACKUP | ADMIN | SYSTEM
	Action    string `json:"action"`
	Actor     string `json:"actor"`
	Target    string `json:"target"`
	IPAddress string `json:"ip_address"`
	Detail    string `json:"detail"`
}

type Stats struct {
	Total         int `json:"total"`
	WarnCount     int `json:"warn_count"`
	CritCount     int `json:"crit_count"`
	RetentionDays int `json:"retention_days"`
	MaxRows       int `json:"max_rows"`
	LiveClients   int `json:"live_clients"`
}

type Service struct {
	DB            *sql.DB
	RetentionDays int
	MaxRows       int
	OnRecord      func(Entry) // optional non-blocking listener (e.g. Admin push alerts)

	subMu   sync.RWMutex
	subs    map[chan Entry]struct{}
	stopCh  chan struct{}
	stopOne sync.Once
}

func NewService(db *sql.DB) *Service {
	return &Service{
		DB:            db,
		RetentionDays: DefaultRetentionDays,
		MaxRows:       DefaultMaxRows,
		subs:          make(map[chan Entry]struct{}),
		stopCh:        make(chan struct{}),
	}
}

func (s *Service) effectiveRetentionDays() int {
	if s.RetentionDays > 0 {
		return s.RetentionDays
	}
	return DefaultRetentionDays
}

func (s *Service) effectiveMaxRows() int {
	if s.MaxRows > 0 {
		return s.MaxRows
	}
	return DefaultMaxRows
}

// Start runs initial retention pruning and launches a periodic cleanup goroutine until ctx is cancelled.
func (s *Service) Start(ctx context.Context) {
	if s == nil {
		return
	}
	s.Prune()
	go func() {
		ticker := time.NewTicker(6 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				s.stopOne.Do(func() { close(s.stopCh) })
				return
			case <-ticker.C:
				s.Prune()
			}
		}
	}()
}

// Stop closes active SSE streams cleanly (useful in tests or shutdown).
func (s *Service) Stop() {
	if s == nil {
		return
	}
	s.stopOne.Do(func() { close(s.stopCh) })
}

func normalizeSeverity(v string) string {
	switch strings.ToUpper(strings.TrimSpace(v)) {
	case SeverityWarn:
		return SeverityWarn
	case SeverityCrit:
		return SeverityCrit
	default:
		return SeverityInfo
	}
}

func normalizeCategory(v string) string {
	switch strings.ToUpper(strings.TrimSpace(v)) {
	case CatAuth:
		return CatAuth
	case CatUser:
		return CatUser
	case CatBackup:
		return CatBackup
	case CatAdmin:
		return CatAdmin
	default:
		return CatSystem
	}
}

func cleanField(v string, maxRunes int) string {
	v = strings.ReplaceAll(v, "\r", " ")
	v = strings.ReplaceAll(v, "\n", " ")
	v = strings.TrimSpace(v)
	r := []rune(v)
	if len(r) > maxRunes {
		return string(r[:maxRunes])
	}
	return v
}

// ClientIP extracts a sanitized client IP from standard reverse-proxy headers or RemoteAddr.
func ClientIP(r *http.Request) string {
	if r == nil {
		return ""
	}
	if cf := strings.TrimSpace(r.Header.Get("CF-Connecting-IP")); cf != "" {
		return cleanField(cf, 64)
	}
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		if first, _, ok := strings.Cut(xff, ","); ok {
			return cleanField(first, 64)
		}
		return cleanField(xff, 64)
	}
	if xr := strings.TrimSpace(r.Header.Get("X-Real-IP")); xr != "" {
		return cleanField(xr, 64)
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil && host != "" {
		return cleanField(host, 64)
	}
	return cleanField(r.RemoteAddr, 64)
}

// Record persists an audit event in SQLite and broadcasts it immediately to all connected live SSE admins.
func (s *Service) Record(severity, category, action, actor, target, ip, detail string) {
	if s == nil {
		return
	}
	sev := normalizeSeverity(severity)
	cat := normalizeCategory(category)
	act := strings.ToUpper(cleanField(action, 64))
	if act == "" {
		act = "EVENT"
	}
	actorClean := cleanField(actor, 64)
	targetClean := cleanField(target, 128)
	ipClean := cleanField(ip, 64)
	detailClean := cleanField(detail, 400)

	// GDPR demo privacy: never retain real visitor IPs for events involving the shared public demo account
	if strings.EqualFold(actorClean, "demo") || strings.EqualFold(targetClean, "demo") {
		ipClean = ""
	}

	entry := Entry{
		CreatedAt: time.Now().UTC().Format(time.RFC3339),
		Severity:  sev,
		Category:  cat,
		Action:    act,
		Actor:     actorClean,
		Target:    targetClean,
		IPAddress: ipClean,
		Detail:    detailClean,
	}

	if s.DB != nil {
		res, err := s.DB.Exec(`
			INSERT INTO audit_logs (created_at, severity, category, action, actor, target, ip_address, detail)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			entry.CreatedAt, entry.Severity, entry.Category, entry.Action,
			entry.Actor, entry.Target, entry.IPAddress, entry.Detail,
		)
		if err != nil {
			log.Printf("audit: insert error (%s/%s): %v", entry.Category, entry.Action, err)
		} else if id, idErr := res.LastInsertId(); idErr == nil {
			entry.ID = id
		}
	}

	s.broadcast(entry)
	if s.OnRecord != nil {
		s.OnRecord(entry)
	}
}

func (s *Service) broadcast(e Entry) {
	s.subMu.RLock()
	for ch := range s.subs {
		select {
		case ch <- e:
		default:
			// Slow consumer: drop event rather than blocking security handlers
		}
	}
	s.subMu.RUnlock()
}

func (s *Service) subscribe() (chan Entry, bool) {
	s.subMu.Lock()
	defer s.subMu.Unlock()
	if len(s.subs) >= maxSubscribers {
		return nil, false
	}
	ch := make(chan Entry, subChannelBuffer)
	s.subs[ch] = struct{}{}
	return ch, true
}

func (s *Service) unsubscribe(ch chan Entry) {
	s.subMu.Lock()
	delete(s.subs, ch)
	s.subMu.Unlock()
}

func (s *Service) liveClientCount() int {
	s.subMu.RLock()
	n := len(s.subs)
	s.subMu.RUnlock()
	return n
}

// Prune enforces the GDPR retention window (default 30 days) and maximum row cap (default 5,000 rows).
func (s *Service) Prune() int64 {
	if s == nil || s.DB == nil {
		return 0
	}
	var removed int64
	cutoff := time.Now().UTC().AddDate(0, 0, -s.effectiveRetentionDays()).Format(time.RFC3339)
	if res, err := s.DB.Exec("DELETE FROM audit_logs WHERE created_at < ?", cutoff); err == nil {
		if n, _ := res.RowsAffected(); n > 0 {
			removed += n
		}
	}
	maxRows := s.effectiveMaxRows()
	if res, err := s.DB.Exec(`
		DELETE FROM audit_logs
		WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY id DESC LIMIT ?)`,
		maxRows,
	); err == nil {
		if n, _ := res.RowsAffected(); n > 0 {
			removed += n
		}
	}
	return removed
}

type QueryFilter struct {
	Category string
	Severity string
	Search   string
	BeforeID int64
	Limit    int
}

func (s *Service) Query(f QueryFilter) ([]Entry, error) {
	if s == nil || s.DB == nil {
		return []Entry{}, nil
	}
	limit := f.Limit
	if limit <= 0 {
		limit = 200
	}
	if limit > 1000 {
		limit = 1000
	}

	var where []string
	var args []any

	if f.BeforeID > 0 {
		where = append(where, "id < ?")
		args = append(args, f.BeforeID)
	}
	if cat := strings.ToUpper(strings.TrimSpace(f.Category)); cat != "" && cat != "ALL" {
		where = append(where, "category = ?")
		args = append(args, cat)
	}
	if sev := strings.ToUpper(strings.TrimSpace(f.Severity)); sev != "" && sev != "ALL" {
		where = append(where, "severity = ?")
		args = append(args, sev)
	}
	if q := strings.TrimSpace(f.Search); q != "" {
		like := "%" + strings.ToLower(q) + "%"
		where = append(where, "(LOWER(action) LIKE ? OR LOWER(actor) LIKE ? OR LOWER(target) LIKE ? OR LOWER(ip_address) LIKE ? OR LOWER(detail) LIKE ?)")
		args = append(args, like, like, like, like, like)
	}

	qSQL := "SELECT id, created_at, severity, category, action, actor, target, ip_address, detail FROM audit_logs"
	if len(where) > 0 {
		qSQL += " WHERE " + strings.Join(where, " AND ")
	}
	qSQL += " ORDER BY id DESC LIMIT ?"
	args = append(args, limit)

	rows, err := s.DB.Query(qSQL, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	entries := make([]Entry, 0, 64)
	for rows.Next() {
		var e Entry
		if err := rows.Scan(
			&e.ID, &e.CreatedAt, &e.Severity, &e.Category,
			&e.Action, &e.Actor, &e.Target, &e.IPAddress, &e.Detail,
		); err == nil {
			entries = append(entries, e)
		}
	}
	return entries, nil
}

func (s *Service) GetStats() Stats {
	st := Stats{
		RetentionDays: s.effectiveRetentionDays(),
		MaxRows:       s.effectiveMaxRows(),
		LiveClients:   s.liveClientCount(),
	}
	if s == nil || s.DB == nil {
		return st
	}
	_ = s.DB.QueryRow(`
		SELECT
			COUNT(*),
			COALESCE(SUM(CASE WHEN severity = 'WARN' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN severity = 'CRIT' THEN 1 ELSE 0 END), 0)
		FROM audit_logs`,
	).Scan(&st.Total, &st.WarnCount, &st.CritCount)
	return st
}

// RegisterRoutes registers Admin-only Security & Audit Log endpoints (list, live SSE stream, CSV export, prune/clear).
func (s *Service) RegisterRoutes(
	mux *http.ServeMux,
	requireAdmin func(http.HandlerFunc) http.HandlerFunc,
	actorFromReq func(*http.Request) string,
) {
	mux.HandleFunc("GET /api/admin/audit", requireAdmin(s.handleList))
	mux.HandleFunc("GET /api/admin/audit/stream", requireAdmin(s.handleStream))
	mux.HandleFunc("GET /api/admin/audit/export", requireAdmin(s.handleExportCSV(actorFromReq)))
	mux.HandleFunc("DELETE /api/admin/audit", requireAdmin(s.handleClear(actorFromReq)))
}

func (s *Service) handleList(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	if limit <= 0 {
		limit = 200
	}
	if limit > 500 {
		limit = 500
	}
	beforeID, _ := strconv.ParseInt(q.Get("before_id"), 10, 64)
	entries, err := s.Query(QueryFilter{
		Category: q.Get("category"),
		Severity: q.Get("severity"),
		Search:   q.Get("q"),
		BeforeID: beforeID,
		Limit:    limit + 1,
	})
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore lettura audit log")
		return
	}
	hasMore := false
	if len(entries) > limit {
		hasMore = true
		entries = entries[:limit]
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"entries":  entries,
		"has_more": hasMore,
		"stats":    s.GetStats(),
	})
}

func (s *Service) handleStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeJSONError(w, http.StatusInternalServerError, "Streaming SSE non supportato")
		return
	}

	ch, acquired := s.subscribe()
	if !acquired {
		writeJSONError(w, http.StatusTooManyRequests, "Troppi stream live audit aperti contemporaneamente")
		return
	}
	defer s.unsubscribe(ch)

	// Disable HTTP server's WriteTimeout for this long-lived SSE stream
	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Time{})

	h := w.Header()
	h.Set("Content-Type", "text/event-stream; charset=utf-8")
	h.Set("Cache-Control", "no-cache, no-store, must-revalidate")
	h.Set("Connection", "keep-alive")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	_, _ = fmt.Fprint(w, "event: ready\ndata: {\"status\":\"live\"}\n\n")
	flusher.Flush()

	heartbeat := time.NewTicker(25 * time.Second)
	defer heartbeat.Stop()

	ctx := r.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.stopCh:
			return
		case <-heartbeat.C:
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil {
				return
			}
			flusher.Flush()
		case entry := <-ch:
			b, err := json.Marshal(entry)
			if err != nil {
				continue
			}
			if _, err := fmt.Fprintf(w, "id: %d\nevent: audit\ndata: %s\n\n", entry.ID, b); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

func sanitizeCSVCell(v string) string {
	if v == "" {
		return ""
	}
	switch v[0] {
	case '=', '+', '-', '@', '\t', '\r':
		return "'" + v
	default:
		return v
	}
}

func (s *Service) handleExportCSV(actorFromReq func(*http.Request) string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		entries, err := s.Query(QueryFilter{
			Category: q.Get("category"),
			Severity: q.Get("severity"),
			Search:   q.Get("q"),
			Limit:    1000,
		})
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore export audit log")
			return
		}

		actor := ""
		if actorFromReq != nil {
			actor = actorFromReq(r)
		}
		s.Record(SeverityInfo, CatAdmin, "AUDIT_EXPORT", actor, "", ClientIP(r),
			fmt.Sprintf("Exported %d audit events (CSV)", len(entries)))

		filename := fmt.Sprintf("avledger_audit_%s.csv", time.Now().UTC().Format("2006-01-02_150405"))
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusOK)

		// UTF-8 BOM for Excel compatibility
		_, _ = w.Write([]byte{0xEF, 0xBB, 0xBF})
		cw := csv.NewWriter(w)
		_ = cw.Write([]string{"ID", "Timestamp (UTC)", "Severity", "Category", "Action", "Actor", "Target", "IP", "Detail"})
		for _, e := range entries {
			_ = cw.Write([]string{
				strconv.FormatInt(e.ID, 10),
				e.CreatedAt,
				e.Severity,
				e.Category,
				sanitizeCSVCell(e.Action),
				sanitizeCSVCell(e.Actor),
				sanitizeCSVCell(e.Target),
				sanitizeCSVCell(e.IPAddress),
				sanitizeCSVCell(e.Detail),
			})
		}
		cw.Flush()
	}
}

func (s *Service) handleClear(actorFromReq func(*http.Request) string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		olderDays, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("older_than_days")))
		var deleted int64
		var err error
		if olderDays > 0 {
			cutoff := time.Now().UTC().AddDate(0, 0, -olderDays).Format(time.RFC3339)
			var res sql.Result
			res, err = s.DB.Exec("DELETE FROM audit_logs WHERE created_at < ?", cutoff)
			if err == nil {
				deleted, _ = res.RowsAffected()
			}
		} else {
			var res sql.Result
			res, err = s.DB.Exec("DELETE FROM audit_logs")
			if err == nil {
				deleted, _ = res.RowsAffected()
			}
		}
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore pulizia audit log")
			return
		}

		actor := ""
		if actorFromReq != nil {
			actor = actorFromReq(r)
		}
		detail := fmt.Sprintf("Cleared all audit logs (%d rows removed)", deleted)
		if olderDays > 0 {
			detail = fmt.Sprintf("Pruned audit logs older than %d days (%d rows removed)", olderDays, deleted)
		}
		s.Record(SeverityWarn, CatAdmin, "AUDIT_CLEARED", actor, "", ClientIP(r), detail)

		writeJSON(w, http.StatusOK, map[string]any{
			"status":  "cleared",
			"deleted": deleted,
			"stats":   s.GetStats(),
		})
	}
}

// Middleware captures unexpected HTTP 5xx responses and panics into the Security & Audit Log
// while preserving ResponseWriter Unwrap() and Flusher support for SSE and ResponseController.
func (s *Service) Middleware(next http.Handler) http.Handler {
	if s == nil {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sr := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("http: panic on %s %s: %v", r.Method, r.URL.Path, rec)
				s.Record(SeverityCrit, CatSystem, "HTTP_PANIC", "system", r.URL.Path, ClientIP(r),
					fmt.Sprintf("%s %s panicked: %v", r.Method, r.URL.Path, rec))
				if !sr.wroteHeader {
					writeJSONError(sr, http.StatusInternalServerError, "Internal server error")
				}
			}
		}()

		next.ServeHTTP(sr, r)

		if sr.status >= 500 {
			// Skip query string so tokens/invite codes never enter audit logs
			s.Record(SeverityCrit, CatSystem, "HTTP_5XX", "system", r.URL.Path, ClientIP(r),
				fmt.Sprintf("%s %s -> HTTP %d", r.Method, r.URL.Path, sr.status))
		}
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status      int
	wroteHeader bool
}

func (sr *statusRecorder) WriteHeader(code int) {
	if !sr.wroteHeader {
		sr.status = code
		sr.wroteHeader = true
	}
	sr.ResponseWriter.WriteHeader(code)
}

func (sr *statusRecorder) Write(b []byte) (int, error) {
	if !sr.wroteHeader {
		sr.wroteHeader = true
	}
	return sr.ResponseWriter.Write(b)
}

func (sr *statusRecorder) Flush() {
	if f, ok := sr.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (sr *statusRecorder) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	if h, ok := sr.ResponseWriter.(http.Hijacker); ok {
		return h.Hijack()
	}
	return nil, nil, fmt.Errorf("hijack not supported")
}

func (sr *statusRecorder) Unwrap() http.ResponseWriter {
	return sr.ResponseWriter
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
