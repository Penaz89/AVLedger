package auth_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"avledger/internal/auth"
	"avledger/internal/db"
)

func TestPersonalExportJSONAndIsolation(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "export_test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.AppVersion = "2.7.3-test"
	authSvc.SeedAdmin("admin", "admin1234")

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()

	// Unauthenticated request -> 401
	resp, err := http.Get(srv.URL + "/api/auth/export/json")
	if err != nil {
		t.Fatalf("unauth get: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 unauthenticated, got %d", resp.StatusCode)
	}

	// Login as admin (user A)
	loginAs := func(username, password string) *http.Cookie {
		body := `{"username":"` + username + `","password":"` + password + `"}`
		r, err := http.Post(srv.URL+"/api/auth/login", "application/json", strings.NewReader(body))
		if err != nil {
			t.Fatalf("login %s: %v", username, err)
		}
		defer r.Body.Close()
		if r.StatusCode != http.StatusOK {
			t.Fatalf("login %s expected 200, got %d", username, r.StatusCode)
		}
		for _, c := range r.Cookies() {
			if c.Name == auth.SessionCookieName {
				return c
			}
		}
		t.Fatalf("missing session cookie for %s", username)
		return nil
	}
	cookieA := loginAs("admin", "admin1234")

	// Create second user (userB) via admin API
	createReq, _ := http.NewRequest("POST", srv.URL+"/api/admin/users", strings.NewReader(`{"username":"engb","password":"pass1234","full_name":"Engineer B"}`))
	createReq.AddCookie(cookieA)
	createReq.Header.Set("Content-Type", "application/json")
	cr, err := http.DefaultClient.Do(createReq)
	if err != nil || cr.StatusCode != http.StatusCreated {
		t.Fatalf("create engb failed: err=%v status=%d", err, cr.StatusCode)
	}
	cr.Body.Close()

	var idA, idB int64
	_ = conn.QueryRow("SELECT id FROM users WHERE username = 'admin'").Scan(&idA)
	_ = conn.QueryRow("SELECT id FROM users WHERE username = 'engb'").Scan(&idB)

	// Seed full personal data for userA + private data for userB + a shared org between A and B
	_, _ = conn.Exec(`UPDATE users SET full_name='Mario Rossi', licence_number='IT.66.DEMO' WHERE id=?`, idA)
	_, _ = conn.Exec(`INSERT INTO logbook_entries (user_id, entry_date, aircraft_type, reg_marks, task_detail, category, job_type, ata, work_order, duration) VALUES (?, '2026-12-01', 'A320 (CFM56)', 'I-DEMO', 'HYD PUMP CHECK', 'B1.1', 'Line', '29', 'WO-100', 2.5)`, idA)
	_, _ = conn.Exec(`INSERT INTO logbook_entries (user_id, entry_date, task_detail) VALUES (?, '2026-12-02', 'SECRET_USERB_TASK')`, idB)
	_, _ = conn.Exec(`INSERT INTO user_aircraft (user_id, label, aircraft_model, engine_type) VALUES (?, 'A320 (CFM56)', 'A320', 'CFM56')`, idA)
	_, _ = conn.Exec(`INSERT INTO user_assessors (user_id, label, full_name, auth_number) VALUES (?, 'Assessor Demo - IT.145.XXX', 'Assessor Demo', 'IT.145.XXX')`, idA)
	_, _ = conn.Exec(`INSERT INTO user_certs (user_id, category, name, expiry_date) VALUES (?, 'TRAINING', 'EWIS', '2028-01-01')`, idA)
	_, _ = conn.Exec(`INSERT INTO user_certs (user_id, category, name, expiry_date) VALUES (?, 'TRAINING', 'SECRET_USERB_CERT', '2028-01-01')`, idB)
	_, _ = conn.Exec(`INSERT INTO user_shift_types (user_id, code, name, category, hours) VALUES (?, 'M', 'Mattina / Early', 'WORK', 8)`, idA)
	_, _ = conn.Exec(`INSERT INTO user_roster_days (user_id, shift_date, shift_code, shift_name, category, hours) VALUES (?, '2026-12-10', 'M', 'Mattina / Early', 'WORK', 8)`, idA)

	// Organization with secret invite code + shared note & tool authored by userB
	resOrg, _ := conn.Exec(`INSERT INTO organizations (name, code, invite_code, created_by) VALUES ('Line Ops Guild', 'LOG', 'SECRET-INVITE-999', ?)`, idA)
	orgID, _ := resOrg.LastInsertId()
	_, _ = conn.Exec(`INSERT INTO organization_members (org_id, user_id, role) VALUES (?, ?, 'LEAD'), (?, ?, 'MEMBER')`, orgID, idA, orgID, idB)

	_, _ = conn.Exec(`INSERT INTO user_notes (user_id, kind, title, body) VALUES (?, 'NOTE', 'My Private Note', 'Body A')`, idA)
	_, _ = conn.Exec(`INSERT INTO user_notes (user_id, kind, title, body) VALUES (?, 'NOTE', 'SECRET_USERB_PRIVATE_NOTE', 'Secret B')`, idB)
	_, _ = conn.Exec(`INSERT INTO user_notes (user_id, org_id, kind, title, body) VALUES (?, ?, 'REF', 'Shared Guild Note', 'Team Ref')`, idB, orgID)

	_, _ = conn.Exec(`INSERT INTO user_tools (user_id, category, name, cal_due) VALUES (?, 'TORQUE', 'My Wrench', '2027-06-01')`, idA)
	_, _ = conn.Exec(`INSERT INTO user_tools (user_id, category, name, cal_due) VALUES (?, 'TORQUE', 'SECRET_USERB_TOOL', '2027-06-01')`, idB)
	_, _ = conn.Exec(`INSERT INTO user_tools (user_id, org_id, category, name, cal_due) VALUES (?, ?, 'TORQUE', 'Shared Guild Wrench', '2027-08-01')`, idB, orgID)

	fetchExport := func(query string) ([]byte, *http.Response) {
		req, _ := http.NewRequest("GET", srv.URL+"/api/auth/export/json"+query, nil)
		req.AddCookie(cookieA)
		r, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("export %s: %v", query, err)
		}
		var buf bytes.Buffer
		_, _ = buf.ReadFrom(r.Body)
		r.Body.Close()
		return buf.Bytes(), r
	}

	// 1. Default export (personal only, include_shared=false)
	raw, r1 := fetchExport("")
	if r1.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", r1.StatusCode, string(raw))
	}
	if !strings.Contains(r1.Header.Get("Content-Disposition"), "attachment;") || !strings.Contains(r1.Header.Get("Content-Disposition"), "AVLedger_Export_admin_") {
		t.Fatalf("unexpected Content-Disposition: %q", r1.Header.Get("Content-Disposition"))
	}

	bodyStr := string(raw)
	for _, forbidden := range []string{"SECRET_USERB_TASK", "SECRET_USERB_CERT", "SECRET_USERB_PRIVATE_NOTE", "SECRET_USERB_TOOL", "SECRET-INVITE-999", "Shared Guild Note", "Shared Guild Wrench", "$2a$"} {
		if strings.Contains(bodyStr, forbidden) {
			t.Fatalf("personal export leaked forbidden string %q", forbidden)
		}
	}

	var parsed struct {
		Schema     string         `json:"schema"`
		AppVersion string         `json:"app_version"`
		Counts     map[string]int `json:"counts"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("invalid JSON export: %v", err)
	}
	if parsed.Schema != "avledger.personal-export.v1" || parsed.AppVersion != "2.7.3-test" {
		t.Fatalf("unexpected header metadata: %+v", parsed)
	}
	if parsed.Counts["logbook_entries"] != 1 || parsed.Counts["aircraft"] != 1 || parsed.Counts["assessors"] != 1 ||
		parsed.Counts["notes"] != 2 || parsed.Counts["certs"] != 1 || parsed.Counts["tooling"] != 1 ||
		parsed.Counts["roster_shift_types"] != 1 || parsed.Counts["roster_days"] != 1 || parsed.Counts["organizations"] != 1 {
		t.Fatalf("unexpected personal counts: %+v", parsed.Counts)
	}

	// 2. Export with ?include_shared=1 -> includes org-shared items, still excludes userB private data & invite code
	rawShared, r2 := fetchExport("?include_shared=1")
	if r2.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with include_shared=1, got %d", r2.StatusCode)
	}
	sharedStr := string(rawShared)
	if !strings.Contains(sharedStr, "Shared Guild Note") || !strings.Contains(sharedStr, "Shared Guild Wrench") {
		t.Fatalf("expected shared org items when include_shared=1")
	}
	for _, forbidden := range []string{"SECRET_USERB_TASK", "SECRET_USERB_CERT", "SECRET_USERB_PRIVATE_NOTE", "SECRET_USERB_TOOL", "SECRET-INVITE-999"} {
		if strings.Contains(sharedStr, forbidden) {
			t.Fatalf("shared export leaked forbidden string %q", forbidden)
		}
	}
}

func TestDemoDisabledEnforcement(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "demo_disabled.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin1234")
	// Seed a legacy demo account while DemoEnabled is true, then login to get a live session
	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()

	// Create demo user via admin API
	rAdmin, _ := http.Post(srv.URL+"/api/auth/login", "application/json", strings.NewReader(`{"username":"admin","password":"admin1234"}`))
	var adminCookie *http.Cookie
	for _, c := range rAdmin.Cookies() {
		if c.Name == auth.SessionCookieName {
			adminCookie = c
		}
	}
	rAdmin.Body.Close()

	reqNew, _ := http.NewRequest("POST", srv.URL+"/api/admin/users", strings.NewReader(`{"username":"demo","password":"demo"}`))
	reqNew.AddCookie(adminCookie)
	reqNew.Header.Set("Content-Type", "application/json")
	rNew, _ := http.DefaultClient.Do(reqNew)
	rNew.Body.Close()

	rDemoLogin, _ := http.Post(srv.URL+"/api/auth/login", "application/json", strings.NewReader(`{"username":"demo","password":"demo"}`))
	if rDemoLogin.StatusCode != http.StatusOK {
		t.Fatalf("expected demo login 200 when enabled, got %d", rDemoLogin.StatusCode)
	}
	var demoCookie *http.Cookie
	for _, c := range rDemoLogin.Cookies() {
		if c.Name == auth.SessionCookieName {
			demoCookie = c
		}
	}
	rDemoLogin.Body.Close()

	// Now disable demo!
	authSvc.DemoEnabled = false

	// 1. Existing demo session must be rejected (401)
	reqMe, _ := http.NewRequest("GET", srv.URL+"/api/auth/me", nil)
	reqMe.AddCookie(demoCookie)
	rMe, _ := http.DefaultClient.Do(reqMe)
	rMe.Body.Close()
	if rMe.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected existing demo session to be rejected with 401 when disabled, got %d", rMe.StatusCode)
	}

	// 2. New demo login must be rejected (403)
	rBlocked, _ := http.Post(srv.URL+"/api/auth/login", "application/json", strings.NewReader(`{"username":"demo","password":"demo"}`))
	rBlocked.Body.Close()
	if rBlocked.StatusCode != http.StatusForbidden {
		t.Fatalf("expected demo login 403 when disabled, got %d", rBlocked.StatusCode)
	}
}
