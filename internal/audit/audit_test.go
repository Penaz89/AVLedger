package audit_test

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"avledger/internal/audit"
	"avledger/internal/db"
)

func TestAuditRecordQueryPruneAndDemoIPMasking(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "audit_test.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	defer conn.Close()

	svc := audit.NewService(conn)
	svc.RetentionDays = 30
	svc.MaxRows = 5

	// 1. Demo events MUST mask real visitor IP for GDPR privacy
	svc.Record(audit.SeverityInfo, audit.CatAuth, "LOGIN_OK", "demo", "", "203.0.113.42", "Demo login")
	svc.Record(audit.SeverityWarn, audit.CatAuth, "LOGIN_FAIL", "alice", "", "198.51.100.7", "Invalid password")
	svc.Record(audit.SeverityCrit, audit.CatBackup, "CLOUD_UPLOAD_FAIL", "system", "avledger/bkp.zip", "", "S3 503")

	list, err := svc.Query(audit.QueryFilter{Limit: 20})
	if err != nil {
		t.Fatalf("Query: %v", err)
	}
	if len(list) != 3 {
		t.Fatalf("expected 3 audit rows, got %d", len(list))
	}
	// Newest first
	if list[0].Action != "CLOUD_UPLOAD_FAIL" || list[0].Severity != audit.SeverityCrit {
		t.Fatalf("unexpected newest entry: %+v", list[0])
	}
	if list[2].Actor != "demo" || list[2].IPAddress != "" {
		t.Fatalf("expected demo IP to be masked empty, got %+v", list[2])
	}
	if list[1].Actor != "alice" || list[1].IPAddress != "198.51.100.7" {
		t.Fatalf("expected alice IP preserved, got %+v", list[1])
	}

	// 2. Filtering by category, severity, search term, and cursor before_id
	authWarn, err := svc.Query(audit.QueryFilter{Category: "AUTH", Severity: "WARN", Search: "alice"})
	if err != nil || len(authWarn) != 1 || authWarn[0].Action != "LOGIN_FAIL" {
		t.Fatalf("filtered query mismatch: err=%v got=%+v", err, authWarn)
	}
	older, err := svc.Query(audit.QueryFilter{BeforeID: list[0].ID, Limit: 10})
	if err != nil || len(older) != 2 || older[0].ID != list[1].ID {
		t.Fatalf("before_id cursor query mismatch: err=%v got=%+v", err, older)
	}

	// 3. Stats check
	st := svc.GetStats()
	if st.Total != 3 || st.WarnCount != 1 || st.CritCount != 1 {
		t.Fatalf("unexpected stats: %+v", st)
	}

	// 4. Retention pruning by age (>30d) and MaxRows cap (5)
	oldTS := time.Now().UTC().AddDate(0, 0, -45).Format(time.RFC3339)
	_, _ = conn.Exec(`INSERT INTO audit_logs (created_at, severity, category, action, actor) VALUES (?, 'INFO', 'SYSTEM', 'OLD_EVENT', 'system')`, oldTS)
	for i := 0; i < 6; i++ {
		svc.Record(audit.SeverityInfo, audit.CatAdmin, "BULK_TEST", "admin", "", "10.0.0.1", "row")
	}
	removed := svc.Prune()
	if removed < 4 {
		t.Fatalf("expected old + overflow rows pruned, removed=%d", removed)
	}
	after, _ := svc.Query(audit.QueryFilter{Limit: 50})
	if len(after) != 5 {
		t.Fatalf("expected MaxRows=5 remaining after prune, got %d", len(after))
	}
}

func TestAuditLiveSSEStreamExportClearAnd5xxMiddleware(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "audit_sse.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	defer conn.Close()

	svc := audit.NewService(conn)
	defer svc.Stop()

	passThroughAdmin := func(next http.HandlerFunc) http.HandlerFunc { return next }
	actorFn := func(r *http.Request) string { return "admin" }

	mux := http.NewServeMux()
	svc.RegisterRoutes(mux, passThroughAdmin, actorFn)
	mux.HandleFunc("GET /boom", func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "boom", http.StatusInternalServerError)
	})
	mux.HandleFunc("GET /panic", func(w http.ResponseWriter, r *http.Request) {
		panic("unexpected nil deref")
	})

	srv := httptest.NewServer(svc.Middleware(mux))
	defer srv.Close()

	// 1. Open SSE stream and verify real-time delivery of a new event
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+"/api/admin/audit/stream", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("SSE connect failed: err=%v resp=%v", err, resp)
	}
	defer resp.Body.Close()
	if !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("expected text/event-stream, got %q", resp.Header.Get("Content-Type"))
	}

	reader := bufio.NewReader(resp.Body)
	// Read until initial ready event completes
	gotReady := false
	for i := 0; i < 6; i++ {
		line, err := reader.ReadString('\n')
		if err != nil {
			t.Fatalf("read ready line: %v", err)
		}
		if strings.Contains(line, `"status":"live"`) {
			gotReady = true
			break
		}
	}
	if !gotReady {
		t.Fatalf("did not receive initial SSE ready event")
	}

	// Emit a live event -> MUST arrive on the open SSE stream immediately!
	svc.Record(audit.SeverityWarn, audit.CatAuth, "LOGIN_FAIL", "bob", "", "10.1.2.3", "Bad password")

	var gotPayload string
	for i := 0; i < 10; i++ {
		line, err := reader.ReadString('\n')
		if err != nil {
			t.Fatalf("read live audit event: %v", err)
		}
		if strings.HasPrefix(line, "data: ") && strings.Contains(line, "LOGIN_FAIL") {
			gotPayload = strings.TrimPrefix(line, "data: ")
			break
		}
	}
	if gotPayload == "" {
		t.Fatalf("did not receive live LOGIN_FAIL event via SSE")
	}
	var streamed audit.Entry
	if err := json.Unmarshal([]byte(gotPayload), &streamed); err != nil {
		t.Fatalf("unmarshal streamed entry: %v", err)
	}
	if streamed.Actor != "bob" || streamed.Severity != "WARN" {
		t.Fatalf("unexpected streamed entry: %+v", streamed)
	}
	cancel()

	// 2. Verify HTTP 5xx and Panic middleware automatically record CRIT events (without query string)
	rBoom, err := http.Get(srv.URL + "/boom?secret_token=xyz")
	if err != nil || rBoom.StatusCode != http.StatusInternalServerError {
		t.Fatalf("expected 500 from /boom, got err=%v resp=%v", err, rBoom)
	}
	rBoom.Body.Close()

	rPanic, err := http.Get(srv.URL + "/panic")
	if err != nil || rPanic.StatusCode != http.StatusInternalServerError {
		t.Fatalf("expected 500 from /panic, got err=%v resp=%v", err, rPanic)
	}
	rPanic.Body.Close()

	critEntries, _ := svc.Query(audit.QueryFilter{Severity: "CRIT"})
	if len(critEntries) != 2 {
		t.Fatalf("expected 2 CRIT entries (HTTP_5XX + HTTP_PANIC), got %d: %+v", len(critEntries), critEntries)
	}
	for _, ce := range critEntries {
		if strings.Contains(ce.Target, "secret_token") || strings.Contains(ce.Detail, "secret_token") {
			t.Fatalf("audit middleware leaked query string secret: %+v", ce)
		}
	}

	// 3. Export CSV endpoint (check BOM + CSV formula escaping)
	svc.Record(audit.SeverityInfo, audit.CatAdmin, "FORMULA_TEST", "admin", "=CMD()", "10.0.0.1", "+1+1")
	expResp, err := http.Get(srv.URL + "/api/admin/audit/export")
	if err != nil || expResp.StatusCode != http.StatusOK {
		t.Fatalf("export CSV failed: err=%v resp=%v", err, expResp)
	}
	var csvBuf strings.Builder
	sc := bufio.NewScanner(expResp.Body)
	for sc.Scan() {
		csvBuf.WriteString(sc.Text() + "\n")
	}
	expResp.Body.Close()
	if !strings.Contains(csvBuf.String(), "'=CMD()") || !strings.Contains(csvBuf.String(), "'+1+1") {
		t.Fatalf("CSV export missing formula escaping: %s", csvBuf.String())
	}

	// 4. Clear endpoint removes old rows and records AUDIT_CLEARED
	delReq, _ := http.NewRequest(http.MethodDelete, srv.URL+"/api/admin/audit", nil)
	delResp, err := http.DefaultClient.Do(delReq)
	if err != nil || delResp.StatusCode != http.StatusOK {
		t.Fatalf("DELETE /api/admin/audit failed: err=%v resp=%v", err, delResp)
	}
	delResp.Body.Close()

	afterClear, _ := svc.Query(audit.QueryFilter{Limit: 10})
	if len(afterClear) != 1 || afterClear[0].Action != "AUDIT_CLEARED" {
		t.Fatalf("expected only AUDIT_CLEARED after clear, got %+v", afterClear)
	}
}
