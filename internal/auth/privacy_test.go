package auth_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"avledger/internal/auth"
	"avledger/internal/db"
)

func TestGDPRPrivacyEndpointConsentAndSelfDelete(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "gdpr_test.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	defer conn.Close()

	var deletedHookCalls atomic.Int32
	svc := auth.NewService(conn, false)
	svc.DemoEnabled = true
	svc.DemoResetHours = 24
	svc.RegistrationMode = "open"
	svc.AdminEmail = "privacy@example.test"
	svc.BackupIntervalHours = 24
	svc.BackupRetentionDays = 14
	svc.PrivacyController = "AVLedger EU Operator"
	svc.PrivacyHosting = "EU — Germany"
	svc.PrivacyURL = "javascript:alert(1)" // must be rejected by sanitizer!
	svc.OnUserDeleted = func() {
		deletedHookCalls.Add(1)
	}
	svc.SeedAdmin("admin", "admin1234")

	mux := http.NewServeMux()
	svc.RegisterRoutes(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()

	// 1. Public /api/auth/privacy works unauthenticated & strips unsafe URL schemes
	respPriv, err := http.Get(srv.URL + "/api/auth/privacy")
	if err != nil || respPriv.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/auth/privacy failed: err=%v resp=%v", err, respPriv)
	}
	var privOut struct {
		PrivacyURL          string `json:"privacy_url"`
		Controller          string `json:"controller"`
		Hosting             string `json:"hosting"`
		ContactEmail        string `json:"contact_email"`
		BackupEnabled       bool   `json:"backup_enabled"`
		BackupRetentionDays int    `json:"backup_retention_days"`
		DemoEnabled         bool   `json:"demo_enabled"`
	}
	_ = json.NewDecoder(respPriv.Body).Decode(&privOut)
	respPriv.Body.Close()
	if privOut.PrivacyURL != "" {
		t.Fatalf("expected unsafe javascript: privacy_url to be stripped, got %q", privOut.PrivacyURL)
	}
	if privOut.Controller != "AVLedger EU Operator" || privOut.Hosting != "EU — Germany" ||
		privOut.ContactEmail != "privacy@example.test" || !privOut.BackupEnabled ||
		privOut.BackupRetentionDays != 14 || !privOut.DemoEnabled {
		t.Fatalf("unexpected privacy metadata: %+v", privOut)
	}

	// Valid https:// URL is preserved
	svc.PrivacyURL = "https://example.test/privacy"
	respPriv2, _ := http.Get(srv.URL + "/api/auth/privacy")
	_ = json.NewDecoder(respPriv2.Body).Decode(&privOut)
	respPriv2.Body.Close()
	if privOut.PrivacyURL != "https://example.test/privacy" {
		t.Fatalf("expected valid https privacy_url, got %q", privOut.PrivacyURL)
	}

	// 2. Registration rejects missing or false privacy_accepted (400), accepts true & saves timestamp
	rNoConsent, _ := http.Post(srv.URL+"/api/auth/register", "application/json",
		strings.NewReader(`{"username":"gdpr_eng","password":"password123"}`))
	rNoConsent.Body.Close()
	if rNoConsent.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 when privacy_accepted missing, got %d", rNoConsent.StatusCode)
	}
	rFalseConsent, _ := http.Post(srv.URL+"/api/auth/register", "application/json",
		strings.NewReader(`{"username":"gdpr_eng","password":"password123","privacy_accepted":false}`))
	rFalseConsent.Body.Close()
	if rFalseConsent.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 when privacy_accepted=false, got %d", rFalseConsent.StatusCode)
	}

	rOK, _ := http.Post(srv.URL+"/api/auth/register", "application/json",
		strings.NewReader(`{"username":"gdpr_eng","password":"password123","privacy_accepted":true}`))
	if rOK.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 with privacy_accepted=true, got %d", rOK.StatusCode)
	}
	var engCk *http.Cookie
	for _, c := range rOK.Cookies() {
		if c.Name == auth.SessionCookieName {
			engCk = c
		}
	}
	rOK.Body.Close()
	if engCk == nil {
		t.Fatalf("expected session cookie after registration")
	}

	var acceptedAt string
	var engID int64
	if err := conn.QueryRow("SELECT id, privacy_accepted_at FROM users WHERE username = 'gdpr_eng'").Scan(&engID, &acceptedAt); err != nil {
		t.Fatalf("query gdpr_eng: %v", err)
	}
	if acceptedAt == "" {
		t.Fatalf("expected non-empty privacy_accepted_at timestamp")
	}

	// Seed a logbook row for gdpr_eng to verify cascade deletion
	_, _ = conn.Exec(`INSERT INTO logbook_entries (user_id, entry_date, task_detail) VALUES (?, '2026-12-18', 'MLG check')`, engID)

	// 3. Create demo user + login as admin & demo
	adminCk := loginWithUA(t, srv.URL, "admin", "admin1234", "Chrome/131.0", "10.0.0.1")
	reqMkDemo, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/admin/users",
		strings.NewReader(`{"username":"demo","password":"password123"}`))
	reqMkDemo.AddCookie(adminCk)
	reqMkDemo.Header.Set("Content-Type", "application/json")
	respMkDemo, _ := http.DefaultClient.Do(reqMkDemo)
	respMkDemo.Body.Close()
	demoCk := loginWithUA(t, srv.URL, "demo", "password123", "Chrome/131.0", "10.0.0.2")

	postDelete := func(ck *http.Cookie, body string) *http.Response {
		req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/delete-account", strings.NewReader(body))
		req.AddCookie(ck)
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("delete-account: %v", err)
		}
		return resp
	}

	// 4. Demo account CANNOT delete itself (403)
	rDemo := postDelete(demoCk, `{"password":"password123","confirm_username":"demo"}`)
	rDemo.Body.Close()
	if rDemo.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for demo self-delete, got %d", rDemo.StatusCode)
	}

	// 5. Last admin CANNOT delete itself (400)
	rLastAdm := postDelete(adminCk, `{"password":"admin1234","confirm_username":"admin"}`)
	rLastAdm.Body.Close()
	if rLastAdm.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 when last admin tries to self-delete, got %d", rLastAdm.StatusCode)
	}

	// 6. Wrong username confirmation -> 400; wrong password -> 401
	rBadUser := postDelete(engCk, `{"password":"password123","confirm_username":"wrong_user"}`)
	rBadUser.Body.Close()
	if rBadUser.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 on wrong confirm_username, got %d", rBadUser.StatusCode)
	}
	rBadPW := postDelete(engCk, `{"password":"wrongpassword","confirm_username":"gdpr_eng"}`)
	rBadPW.Body.Close()
	if rBadPW.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on wrong password, got %d", rBadPW.StatusCode)
	}

	// 7. Valid self-delete -> 200, cookie cleared, session revoked (401), cascade cleanup, OnUserDeleted called
	rDel := postDelete(engCk, `{"password":"password123","confirm_username":"GDPR_ENG"}`)
	rDel.Body.Close()
	if rDel.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on valid self-delete, got %d", rDel.StatusCode)
	}
	if deletedHookCalls.Load() != 1 {
		t.Fatalf("expected OnUserDeleted called once, got %d", deletedHookCalls.Load())
	}
	if checkMeStatus(t, srv.URL, engCk) != http.StatusUnauthorized {
		t.Fatalf("expected 401 on old cookie after account deletion")
	}
	var remUsers, remLB, remNotes int
	_ = conn.QueryRow("SELECT COUNT(*) FROM users WHERE id = ?", engID).Scan(&remUsers)
	_ = conn.QueryRow("SELECT COUNT(*) FROM logbook_entries WHERE user_id = ?", engID).Scan(&remLB)
	_ = conn.QueryRow("SELECT COUNT(*) FROM user_notes WHERE user_id = ?", engID).Scan(&remNotes)
	if remUsers != 0 || remLB != 0 || remNotes != 0 {
		t.Fatalf("expected zero leftover rows after erasure, got users=%d lb=%d notes=%d", remUsers, remLB, remNotes)
	}
}

func TestPrivacyInfoCloudBackupDisclosure(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "privacy_cloud.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()

	// Seed active encrypted cloud backup config in app_settings
	_, err = conn.Exec(`
		INSERT INTO app_settings (key, value)
		VALUES ('cloud_backup_config', '{"enabled":true,"endpoint":"https://secret-r2.example.com","bucket":"private-bkt","access_key":"AKIASECRET","secret_key":"SUPERSECRETKEY","interval_hours":24,"retention_count":10,"encryption_passphrase":"my-vault-pass"}')
	`)
	if err != nil {
		t.Fatalf("insert cloud config: %v", err)
	}

	resp, err := http.Get(srv.URL + "/api/auth/privacy")
	if err != nil {
		t.Fatalf("GET /api/auth/privacy: %v", err)
	}
	defer resp.Body.Close()

	var body bytes.Buffer
	_, _ = body.ReadFrom(resp.Body)
	raw := body.String()

	// MUST NEVER leak endpoint, bucket, keys, or passphrase
	for _, secret := range []string{"secret-r2.example.com", "private-bkt", "AKIASECRET", "SUPERSECRETKEY", "my-vault-pass"} {
		if strings.Contains(raw, secret) {
			t.Fatalf("/api/auth/privacy leaked sensitive cloud field %q: %s", secret, raw)
		}
	}

	var got struct {
		CloudEnabled   bool `json:"cloud_backup_enabled"`
		CloudEncrypted bool `json:"cloud_backup_encrypted"`
		CloudRetCount  int  `json:"cloud_backup_retention_count"`
		CloudRetDays   int  `json:"cloud_backup_retention_days"`
	}
	if err := json.Unmarshal(body.Bytes(), &got); err != nil {
		t.Fatalf("decode privacy info: %v", err)
	}
	if !got.CloudEnabled || !got.CloudEncrypted || got.CloudRetCount != 10 || got.CloudRetDays != 10 {
		t.Fatalf("unexpected cloud privacy disclosure: %+v", got)
	}
}
