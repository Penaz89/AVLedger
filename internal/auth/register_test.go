package auth_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"avledger/internal/auth"
	"avledger/internal/db"
)

func setupRegisterServer(t *testing.T, mode string, maxUsers int) (*httptest.Server, *auth.Service, *http.Cookie) {
	t.Helper()
	conn, err := db.Open(filepath.Join(t.TempDir(), "reg_test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { conn.Close() })

	authSvc := auth.NewService(conn, false)
	authSvc.RegistrationMode = mode
	authSvc.MaxUsers = maxUsers
	authSvc.SeedAdmin("admin", "admin1234")

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	r, err := http.Post(srv.URL+"/api/auth/login", "application/json", strings.NewReader(`{"username":"admin","password":"admin1234"}`))
	if err != nil || r.StatusCode != http.StatusOK {
		t.Fatalf("admin login failed: err=%v", err)
	}
	defer r.Body.Close()
	var cookie *http.Cookie
	for _, c := range r.Cookies() {
		if c.Name == auth.SessionCookieName {
			cookie = c
		}
	}
	return srv, authSvc, cookie
}

func TestRegistrationClosedMode(t *testing.T) {
	srv, _, _ := setupRegisterServer(t, "closed", 0)
	r, err := http.Post(srv.URL+"/api/auth/register", "application/json", strings.NewReader(`{"username":"neweng","password":"password123"}`))
	if err != nil {
		t.Fatalf("post register: %v", err)
	}
	r.Body.Close()
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 in closed mode, got %d", r.StatusCode)
	}
}

func TestRegistrationOpenModeValidationHoneypotAndCap(t *testing.T) {
	srv, _, _ := setupRegisterServer(t, "open", 2) // admin + 1 new user max

	// Honeypot triggered -> 400
	r, _ := http.Post(srv.URL+"/api/auth/register", "application/json", strings.NewReader(`{"username":"bot1","password":"password123","website":"http://spam.example"}`))
	r.Body.Close()
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 on honeypot, got %d", r.StatusCode)
	}

	// Reserved username -> 400
	r, _ = http.Post(srv.URL+"/api/auth/register", "application/json", strings.NewReader(`{"username":"demo","password":"password123"}`))
	r.Body.Close()
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 on reserved username, got %d", r.StatusCode)
	}

	// Valid registration -> 201 + live session cookie
	r, _ = http.Post(srv.URL+"/api/auth/register", "application/json", strings.NewReader(`{"username":"eng_open","password":"password123","full_name":"Mario Rossi","organization":"Line Ops","privacy_accepted":true}`))
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 in open mode, got %d", r.StatusCode)
	}
	var sessCookie *http.Cookie
	for _, c := range r.Cookies() {
		if c.Name == auth.SessionCookieName {
			sessCookie = c
		}
	}
	r.Body.Close()
	if sessCookie == nil {
		t.Fatalf("expected session cookie on open registration")
	}

	// Verify session works on /api/auth/me
	reqMe, _ := http.NewRequest("GET", srv.URL+"/api/auth/me", nil)
	reqMe.AddCookie(sessCookie)
	rMe, _ := http.DefaultClient.Do(reqMe)
	rMe.Body.Close()
	if rMe.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on /api/auth/me, got %d", rMe.StatusCode)
	}

	// Exceeding MAX_USERS (2: admin + eng_open) -> 403
	r, _ = http.Post(srv.URL+"/api/auth/register", "application/json", strings.NewReader(`{"username":"eng_overcap","password":"password123","privacy_accepted":true}`))
	r.Body.Close()
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 when MAX_USERS cap reached, got %d", r.StatusCode)
	}
}

func TestRegistrationApprovalModeWorkflow(t *testing.T) {
	srv, _, adminCookie := setupRegisterServer(t, "approval", 0)

	// 1. Register -> 201 pending, NO session cookie
	r, _ := http.Post(srv.URL+"/api/auth/register", "application/json", strings.NewReader(`{"username":"eng_wait","password":"password123","full_name":"Pending Eng","privacy_accepted":true}`))
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 in approval mode, got %d", r.StatusCode)
	}
	for _, c := range r.Cookies() {
		if c.Name == auth.SessionCookieName {
			t.Fatalf("pending user must NOT receive a session cookie")
		}
	}
	var regRes struct {
		PendingApproval bool `json:"pending_approval"`
		User            struct {
			ID int64 `json:"id"`
		} `json:"user"`
	}
	_ = json.NewDecoder(r.Body).Decode(&regRes)
	r.Body.Close()
	if !regRes.PendingApproval || regRes.User.ID <= 0 {
		t.Fatalf("unexpected pending response: %+v", regRes)
	}

	// 2. Login before approval -> 403
	rLogin, _ := http.Post(srv.URL+"/api/auth/login", "application/json", strings.NewReader(`{"username":"eng_wait","password":"password123"}`))
	rLogin.Body.Close()
	if rLogin.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 before approval, got %d", rLogin.StatusCode)
	}

	// 3. Admin approves user -> 200
	reqApp, _ := http.NewRequest("POST", srv.URL+"/api/admin/users/"+strconv.FormatInt(regRes.User.ID, 10)+"/approve", nil)
	reqApp.AddCookie(adminCookie)
	rApp, _ := http.DefaultClient.Do(reqApp)
	rApp.Body.Close()
	if rApp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on admin approve, got %d", rApp.StatusCode)
	}

	// 4. Login after approval -> 200
	rLogin2, _ := http.Post(srv.URL+"/api/auth/login", "application/json", strings.NewReader(`{"username":"eng_wait","password":"password123"}`))
	rLogin2.Body.Close()
	if rLogin2.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 after approval, got %d", rLogin2.StatusCode)
	}
}

func TestRegistrationInviteModeWorkflow(t *testing.T) {
	srv, _, adminCookie := setupRegisterServer(t, "invite", 0)

	// 1. Register without invite code -> 400
	r, _ := http.Post(srv.URL+"/api/auth/register", "application/json", strings.NewReader(`{"username":"eng_noinv","password":"password123","privacy_accepted":true}`))
	r.Body.Close()
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 without invite code, got %d", r.StatusCode)
	}

	// 2. Admin creates single-use invite code
	reqCreate, _ := http.NewRequest("POST", srv.URL+"/api/admin/invites", strings.NewReader(`{"label":"Line Team","max_uses":1}`))
	reqCreate.AddCookie(adminCookie)
	reqCreate.Header.Set("Content-Type", "application/json")
	rCreate, _ := http.DefaultClient.Do(reqCreate)
	if rCreate.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 create invite, got %d", rCreate.StatusCode)
	}
	var invRes struct {
		Invite struct {
			ID   int64  `json:"id"`
			Code string `json:"code"`
		} `json:"invite"`
	}
	_ = json.NewDecoder(rCreate.Body).Decode(&invRes)
	rCreate.Body.Close()
	if invRes.Invite.Code == "" {
		t.Fatalf("expected generated invite code")
	}

	// 3. First user registers with invite code (case-insensitive) -> 201 + auto-login cookie
	rUse1, _ := http.Post(srv.URL+"/api/auth/register", "application/json", strings.NewReader(`{"username":"eng_inv1","password":"password123","privacy_accepted":true,"invite_code":"`+strings.ToLower(invRes.Invite.Code)+`"}`))
	rUse1.Body.Close()
	if rUse1.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 with valid invite, got %d", rUse1.StatusCode)
	}

	// 4. Second user with exhausted single-use invite -> 400
	rUse2, _ := http.Post(srv.URL+"/api/auth/register", "application/json", strings.NewReader(`{"username":"eng_inv2","password":"password123","privacy_accepted":true,"invite_code":"`+invRes.Invite.Code+`"}`))
	rUse2.Body.Close()
	if rUse2.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 on exhausted invite, got %d", rUse2.StatusCode)
	}

	// 5. Admin lists & revokes invite
	reqList, _ := http.NewRequest("GET", srv.URL+"/api/admin/invites", nil)
	reqList.AddCookie(adminCookie)
	rList, _ := http.DefaultClient.Do(reqList)
	rList.Body.Close()
	if rList.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 list invites, got %d", rList.StatusCode)
	}

	reqDel, _ := http.NewRequest("DELETE", srv.URL+"/api/admin/invites/"+strconv.FormatInt(invRes.Invite.ID, 10), nil)
	reqDel.AddCookie(adminCookie)
	rDel, _ := http.DefaultClient.Do(reqDel)
	rDel.Body.Close()
	if rDel.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 delete invite, got %d", rDel.StatusCode)
	}
}
