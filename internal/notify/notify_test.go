package notify_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"avledger/internal/audit"
	"avledger/internal/auth"
	"avledger/internal/db"
	"avledger/internal/notify"
)

func TestValidateChannelSSRFGuard(t *testing.T) {
	// Non-admin MUST be blocked from HTTP and private/loopback/metadata URLs
	blocked := []notify.Channel{
		{Provider: notify.ProviderNtfy, Endpoint: "http://ntfy.sh/topic"},
		{Provider: notify.ProviderWebhook, Endpoint: "https://127.0.0.1/hook"},
		{Provider: notify.ProviderWebhook, Endpoint: "https://169.254.169.254/latest/meta-data"},
		{Provider: notify.ProviderWebhook, Endpoint: "https://192.168.1.10/hook"},
		{Provider: notify.ProviderWebhook, Endpoint: "https://10.0.0.5/hook"},
		{Provider: notify.ProviderWebhook, Endpoint: "https://ntfy.local/topic"},
		{Provider: notify.ProviderGotify, Endpoint: "http://gotify:80", Secret: "tok"},
	}
	for _, ch := range blocked {
		if _, err := notify.ValidateChannel(ch, false); err == nil {
			t.Fatalf("expected non-admin SSRF guard to block %+v", ch)
		}
	}

	// Non-admin public HTTPS endpoints succeed
	if _, err := notify.ValidateChannel(notify.Channel{Provider: notify.ProviderNtfy, Endpoint: "https://ntfy.sh/my-topic"}, false); err != nil {
		t.Fatalf("expected public ntfy HTTPS allowed for user, got %v", err)
	}
	if _, err := notify.ValidateChannel(notify.Channel{Provider: notify.ProviderTelegram, Target: "123456", Secret: "123:ABC"}, false); err != nil {
		t.Fatalf("expected Telegram allowed for user, got %v", err)
	}

	// Admin CAN use LAN / Docker HTTP endpoints (self-hosted ntfy / Gotify)
	if _, err := notify.ValidateChannel(notify.Channel{Provider: notify.ProviderGotify, Endpoint: "http://gotify:80", Secret: "apptok"}, true); err != nil {
		t.Fatalf("expected admin local Gotify HTTP allowed, got %v", err)
	}
}

func TestUserDeadlineAlertsDedupAndProviders(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "notify_test.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	defer conn.Close()

	var mu sync.Mutex
	type receivedReq struct {
		path   string
		title  string
		auth   string
		gotify string
		body   string
	}
	var received []receivedReq

	mockSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		mu.Lock()
		received = append(received, receivedReq{
			path:   r.URL.Path,
			title:  r.Header.Get("Title"),
			auth:   r.Header.Get("Authorization"),
			gotify: r.Header.Get("X-Gotify-Key"),
			body:   string(raw),
		})
		mu.Unlock()
		w.WriteHeader(http.StatusOK)
	}))
	defer mockSrv.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin123")
	auditSvc := audit.NewService(conn)
	notifSvc := notify.NewService(conn, authSvc, auditSvc)
	notifSvc.HTTPClient = mockSrv.Client()
	notifSvc.TelegramBaseURL = mockSrv.URL

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	notifSvc.RegisterRoutes(mux)

	// Login as admin (allows local httptest URL)
	loginReq := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{"username":"admin","password":"admin123"}`))
	loginRec := httptest.NewRecorder()
	mux.ServeHTTP(loginRec, loginReq)
	var adminCk *http.Cookie
	for _, c := range loginRec.Result().Cookies() {
		if c.Name == auth.SessionCookieName {
			adminCk = c
		}
	}
	if adminCk == nil {
		t.Fatalf("missing admin cookie")
	}

	// 1. Save per-user ntfy config & verify secret is never leaked back
	cfgBody := `{"enabled":true,"provider":"ntfy","endpoint":"` + mockSrv.URL + `/avledger-test","secret":"super-ntfy-secret","notify_certs":true,"notify_tooling":true,"notify_recency":true}`
	saveReq := httptest.NewRequest(http.MethodPut, "/api/notify/config", strings.NewReader(cfgBody))
	saveReq.AddCookie(adminCk)
	saveRec := httptest.NewRecorder()
	mux.ServeHTTP(saveRec, saveReq)
	if saveRec.Code != http.StatusOK {
		t.Fatalf("save user notify config failed: %d %s", saveRec.Code, saveRec.Body.String())
	}
	if strings.Contains(saveRec.Body.String(), "super-ntfy-secret") {
		t.Fatalf("response leaked secret token: %s", saveRec.Body.String())
	}

	// 2. Test endpoint triggers real push with Bearer header (and enforces per-user cooldown on immediate retry)
	testReq := httptest.NewRequest(http.MethodPost, "/api/notify/test", strings.NewReader(`{}`))
	testReq.AddCookie(adminCk)
	testRec := httptest.NewRecorder()
	mux.ServeHTTP(testRec, testReq)
	if testRec.Code != http.StatusOK {
		t.Fatalf("user test push failed: %d %s", testRec.Code, testRec.Body.String())
	}
	testReq2 := httptest.NewRequest(http.MethodPost, "/api/notify/test", strings.NewReader(`{}`))
	testReq2.AddCookie(adminCk)
	testRec2 := httptest.NewRecorder()
	mux.ServeHTTP(testRec2, testReq2)
	if testRec2.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 cooldown on rapid /api/notify/test retry, got %d", testRec2.Code)
	}

	// Test Telegram, Gotify, Discord, Generic Webhook via /api/admin/notify/test
	for _, payload := range []string{
		`{"provider":"telegram","target":"987654","secret":"111:TGTOK"}`,
		`{"provider":"gotify","endpoint":"` + mockSrv.URL + `","secret":"GOTIFY_KEY"}`,
		`{"provider":"discord","endpoint":"` + mockSrv.URL + `/discord"}`,
		`{"provider":"webhook","endpoint":"` + mockSrv.URL + `/webhook","secret":"WH_BEARER"}`,
	} {
		req := httptest.NewRequest(http.MethodPost, "/api/admin/notify/test", strings.NewReader(payload))
		req.AddCookie(adminCk)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("admin provider test failed (%s): %d %s", payload, rec.Code, rec.Body.String())
		}
	}

	mu.Lock()
	if len(received) != 5 {
		t.Fatalf("expected 5 test pushes across all 5 providers, got %d", len(received))
	}
	if received[0].auth != "Bearer super-ntfy-secret" {
		t.Fatalf("expected ntfy Bearer token, got %q", received[0].auth)
	}
	if !strings.Contains(received[1].path, "/bot111:TGTOK/sendMessage") || !strings.Contains(received[1].body, "987654") {
		t.Fatalf("unexpected telegram push: %+v", received[1])
	}
	if received[2].gotify != "GOTIFY_KEY" || received[2].path != "/message" {
		t.Fatalf("unexpected gotify push: %+v", received[2])
	}
	if !strings.Contains(received[3].body, `"embeds"`) {
		t.Fatalf("unexpected discord push: %+v", received[3])
	}
	if received[4].auth != "Bearer WH_BEARER" || !strings.Contains(received[4].body, `"AVLedger"`) {
		t.Fatalf("unexpected webhook push: %+v", received[4])
	}
	received = nil
	mu.Unlock()

	// 3. Seed an expiring Cert (5d), an expired Tool (-2d), and 1 Logbook entry (<6 months recency)
	in5d := time.Now().UTC().AddDate(0, 0, 5).Format("2006-01-02")
	ago2d := time.Now().UTC().AddDate(0, 0, -2).Format("2006-01-02")
	today := time.Now().UTC().Format("2006-01-02")
	_, _ = conn.Exec(`INSERT INTO user_certs (user_id, category, name, expiry_date, warn_days) VALUES (1, 'TRAINING', 'EWIS Recurrent', ?, 30)`, in5d)
	_, _ = conn.Exec(`INSERT INTO user_tools (user_id, category, name, tool_id, cal_due, warn_days) VALUES (1, 'TORQUE', 'Torque Wrench', 'TW-01', ?, 30)`, ago2d)
	_, _ = conn.Exec(`INSERT INTO logbook_entries (user_id, entry_date, task_detail) VALUES (1, ?, 'MLG check')`, today)

	// First check dispatches 1 bundled digest containing all 3 alerts
	sent1 := notifSvc.CheckUserDeadlines(context.Background())
	if sent1 != 1 {
		t.Fatalf("expected 1 bundled alert sent, got %d", sent1)
	}
	mu.Lock()
	if len(received) != 1 || !strings.Contains(received[0].body, "EWIS Recurrent") ||
		!strings.Contains(received[0].body, "Torque Wrench") || !strings.Contains(received[0].body, "RECENCY") {
		t.Fatalf("unexpected deadline digest body: %+v", received)
	}
	received = nil
	mu.Unlock()

	// Second check immediately after MUST send 0 (deduplicated!)
	sent2 := notifSvc.CheckUserDeadlines(context.Background())
	if sent2 != 0 {
		t.Fatalf("expected 0 duplicate alerts on re-check, got %d", sent2)
	}

	// 4. Real-time Admin push on CRIT audit event
	admCfgBody := `{"enabled":true,"provider":"webhook","endpoint":"` + mockSrv.URL + `/admin-crit","notify_crit":true,"notify_pending":true,"notify_backup_ok":false}`
	admSaveReq := httptest.NewRequest(http.MethodPut, "/api/admin/notify/config", strings.NewReader(admCfgBody))
	admSaveReq.AddCookie(adminCk)
	admSaveRec := httptest.NewRecorder()
	mux.ServeHTTP(admSaveRec, admSaveReq)
	if admSaveRec.Code != http.StatusOK {
		t.Fatalf("save admin notify config failed: %d %s", admSaveRec.Code, admSaveRec.Body.String())
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	notifSvc.Start(ctx)
	auditSvc.OnRecord = notifSvc.HandleAuditEvent

	auditSvc.Record(audit.SeverityCrit, audit.CatBackup, "CLOUD_UPLOAD_FAIL", "system", "bkp.zip", "", "S3 HTTP 503")

	deadline := time.Now().Add(2 * time.Second)
	gotCritPush := false
	for time.Now().Before(deadline) {
		mu.Lock()
		for _, r := range received {
			if r.path == "/admin-crit" && strings.Contains(r.body, "CLOUD_UPLOAD_FAIL") {
				gotCritPush = true
			}
		}
		mu.Unlock()
		if gotCritPush {
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	if !gotCritPush {
		t.Fatalf("expected real-time CRIT audit event to trigger admin push notification")
	}

	// Verify GET /api/notify/config response JSON structure
	getReq := httptest.NewRequest(http.MethodGet, "/api/notify/config", nil)
	getReq.AddCookie(adminCk)
	getRec := httptest.NewRecorder()
	mux.ServeHTTP(getRec, getReq)
	var getOut struct {
		Config notify.UserConfig `json:"config"`
	}
	if err := json.Unmarshal(getRec.Body.Bytes(), &getOut); err != nil || !getOut.Config.HasSecret || !getOut.Config.Configured {
		t.Fatalf("unexpected get config response: err=%v body=%s", err, getRec.Body.String())
	}

	// 5. Verify Telegram bot token is redacted even on network error
	notifSvc.TelegramBaseURL = "http://127.0.0.1:1"
	tgErrReq := httptest.NewRequest(http.MethodPost, "/api/admin/notify/test", strings.NewReader(`{"provider":"telegram","target":"123","secret":"999999:SUPER_SECRET_TG_BOT"}`))
	tgErrReq.AddCookie(adminCk)
	tgErrRec := httptest.NewRecorder()
	mux.ServeHTTP(tgErrRec, tgErrReq)
	if tgErrRec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422 on unreachable telegram endpoint, got %d", tgErrRec.Code)
	}
	if strings.Contains(tgErrRec.Body.String(), "SUPER_SECRET_TG_BOT") {
		t.Fatalf("telegram bot token leaked in error response: %s", tgErrRec.Body.String())
	}

	// 6. Verify public demo account cannot save or send push notifications
	mkDemoReq := httptest.NewRequest(http.MethodPost, "/api/admin/users", strings.NewReader(`{"username":"demo","password":"demo123","full_name":"Demo User","is_admin":false,"lang":"en"}`))
	mkDemoReq.AddCookie(adminCk)
	mkDemoRec := httptest.NewRecorder()
	mux.ServeHTTP(mkDemoRec, mkDemoReq)
	if mkDemoRec.Code != http.StatusCreated && mkDemoRec.Code != http.StatusOK {
		t.Fatalf("failed to create demo user: %d %s", mkDemoRec.Code, mkDemoRec.Body.String())
	}
	demoLoginReq := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{"username":"demo","password":"demo123"}`))
	demoLoginRec := httptest.NewRecorder()
	mux.ServeHTTP(demoLoginRec, demoLoginReq)
	var demoCk *http.Cookie
	for _, c := range demoLoginRec.Result().Cookies() {
		if c.Name == auth.SessionCookieName {
			demoCk = c
		}
	}
	if demoCk == nil {
		t.Fatalf("missing demo cookie")
	}
	demoSaveReq := httptest.NewRequest(http.MethodPut, "/api/notify/config", strings.NewReader(`{"enabled":true,"provider":"ntfy","endpoint":"https://ntfy.sh/demo-test"}`))
	demoSaveReq.AddCookie(demoCk)
	demoSaveRec := httptest.NewRecorder()
	mux.ServeHTTP(demoSaveRec, demoSaveReq)
	if demoSaveRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for demo user save config, got %d", demoSaveRec.Code)
	}
	demoTestReq := httptest.NewRequest(http.MethodPost, "/api/notify/test", strings.NewReader(`{"provider":"ntfy","endpoint":"https://ntfy.sh/demo-test"}`))
	demoTestReq.AddCookie(demoCk)
	demoTestRec := httptest.NewRecorder()
	mux.ServeHTTP(demoTestRec, demoTestReq)
	if demoTestRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for demo user test push, got %d", demoTestRec.Code)
	}
}
