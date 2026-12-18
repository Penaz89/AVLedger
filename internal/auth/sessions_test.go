package auth_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"avledger/internal/auth"
	"avledger/internal/db"
)

func loginWithUA(t *testing.T, srvURL, username, password, ua, xff string) *http.Cookie {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/auth/login",
		strings.NewReader(fmt.Sprintf(`{"username":%q,"password":%q}`, username, password)))
	if err != nil {
		t.Fatalf("NewRequest: %v", err)
	}
	req.Header.Set("Content-Type", "application/json")
	if ua != "" {
		req.Header.Set("User-Agent", ua)
	}
	if xff != "" {
		req.Header.Set("X-Forwarded-For", xff)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("login %s: %v", username, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(resp.Body)
		t.Fatalf("login %s failed: status=%d body=%s", username, resp.StatusCode, string(raw))
	}
	for _, c := range resp.Cookies() {
		if c.Name == auth.SessionCookieName {
			return c
		}
	}
	t.Fatalf("missing session cookie for %s", username)
	return nil
}

func checkMeStatus(t *testing.T, srvURL string, ck *http.Cookie) int {
	t.Helper()
	req, _ := http.NewRequest(http.MethodGet, srvURL+"/api/auth/me", nil)
	req.AddCookie(ck)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("GET /api/auth/me: %v", err)
	}
	resp.Body.Close()
	return resp.StatusCode
}

func TestActiveSessionsTrackingRevokeAndPrivacy(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "sessions_test.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	defer conn.Close()

	svc := auth.NewService(conn, false)
	svc.DemoEnabled = true
	svc.SeedAdmin("admin", "admin1234")

	mux := http.NewServeMux()
	svc.RegisterRoutes(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()

	adminCk := loginWithUA(t, srv.URL, "admin", "admin1234",
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36", "10.0.0.1")

	// Create regular engineer + second engineer + demo user
	for _, body := range []string{
		`{"username":"eng1","password":"password123"}`,
		`{"username":"eng2","password":"password123"}`,
		`{"username":"demo","password":"password123"}`,
	} {
		req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/admin/users", strings.NewReader(body))
		req.AddCookie(adminCk)
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil || resp.StatusCode != http.StatusCreated {
			t.Fatalf("create user failed: err=%v resp=%v", err, resp)
		}
		resp.Body.Close()
	}

	// eng1 logs in from 3 different devices: Android Firefox, Windows Hangar PC (Chrome), iPhone Safari
	ckPhone := loginWithUA(t, srv.URL, "eng1", "password123",
		"Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0", "192.168.10.5")
	ckHangarPC := loginWithUA(t, srv.URL, "eng1", "password123",
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36", "192.168.10.20")
	ckIPhone := loginWithUA(t, srv.URL, "eng1", "password123",
		"Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 Version/17.6 Mobile/15E148 Safari/604.1", "192.168.10.30")
	ckEng2 := loginWithUA(t, srv.URL, "eng2", "password123",
		"Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/132.0", "192.168.10.99")

	// 1. List sessions from eng1's phone
	reqList, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/auth/sessions", nil)
	reqList.AddCookie(ckPhone)
	respList, err := http.DefaultClient.Do(reqList)
	if err != nil || respList.StatusCode != http.StatusOK {
		t.Fatalf("list sessions failed: err=%v resp=%v", err, respList)
	}
	rawList, _ := io.ReadAll(respList.Body)
	respList.Body.Close()

	// Must NEVER leak raw secret session tokens in JSON
	for _, secret := range []string{ckPhone.Value, ckHangarPC.Value, ckIPhone.Value} {
		if strings.Contains(string(rawList), secret) {
			t.Fatalf("secret session token leaked in /api/auth/sessions response!")
		}
	}

	var listOut struct {
		Sessions   []auth.SessionInfo `json:"sessions"`
		Total      int                `json:"total"`
		OtherCount int                `json:"other_count"`
	}
	if err := json.Unmarshal(rawList, &listOut); err != nil {
		t.Fatalf("decode sessions: %v", err)
	}
	if listOut.Total != 3 || listOut.OtherCount != 2 || len(listOut.Sessions) != 3 {
		t.Fatalf("expected 3 total / 2 other sessions, got %+v", listOut)
	}
	if !listOut.Sessions[0].IsCurrent || listOut.Sessions[0].DeviceLabel != "Firefox · Android" || listOut.Sessions[0].DeviceType != "mobile" {
		t.Fatalf("expected current session first (Firefox · Android), got %+v", listOut.Sessions[0])
	}

	// Find Hangar PC session ID
	var hangarID string
	for _, s := range listOut.Sessions {
		if s.DeviceLabel == "Chrome · Windows" {
			hangarID = s.ID
		}
	}
	if hangarID == "" {
		t.Fatalf("expected Chrome · Windows session in list: %+v", listOut.Sessions)
	}

	// 2. Attempting to revoke current session via DELETE returns 400
	reqSelfDel, _ := http.NewRequest(http.MethodDelete, srv.URL+"/api/auth/sessions/"+listOut.Sessions[0].ID, nil)
	reqSelfDel.AddCookie(ckPhone)
	respSelfDel, _ := http.DefaultClient.Do(reqSelfDel)
	respSelfDel.Body.Close()
	if respSelfDel.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 when revoking current session, got %d", respSelfDel.StatusCode)
	}

	// 3. eng2 CANNOT revoke eng1's Hangar PC session (404)
	reqCrossDel, _ := http.NewRequest(http.MethodDelete, srv.URL+"/api/auth/sessions/"+hangarID, nil)
	reqCrossDel.AddCookie(ckEng2)
	respCrossDel, _ := http.DefaultClient.Do(reqCrossDel)
	respCrossDel.Body.Close()
	if respCrossDel.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 on cross-user session revoke, got %d", respCrossDel.StatusCode)
	}
	if checkMeStatus(t, srv.URL, ckHangarPC) != http.StatusOK {
		t.Fatalf("hangar PC session should still be valid after failed cross-user revoke")
	}

	// 4. eng1 revokes Hangar PC session remotely from phone -> Hangar PC gets 401, phone & iPhone stay 200
	reqDelHangar, _ := http.NewRequest(http.MethodDelete, srv.URL+"/api/auth/sessions/"+hangarID, nil)
	reqDelHangar.AddCookie(ckPhone)
	respDelHangar, _ := http.DefaultClient.Do(reqDelHangar)
	respDelHangar.Body.Close()
	if respDelHangar.StatusCode != http.StatusOK {
		t.Fatalf("revoke hangar session failed: %d", respDelHangar.StatusCode)
	}
	if checkMeStatus(t, srv.URL, ckHangarPC) != http.StatusUnauthorized {
		t.Fatalf("expected 401 on revoked Hangar PC session")
	}
	if checkMeStatus(t, srv.URL, ckPhone) != http.StatusOK || checkMeStatus(t, srv.URL, ckIPhone) != http.StatusOK {
		t.Fatalf("expected phone & iPhone sessions to remain valid")
	}

	// 5. Revoke all other devices from phone -> iPhone gets 401, phone stays 200, eng2 untouched
	reqRevAll, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/sessions/revoke-others", nil)
	reqRevAll.AddCookie(ckPhone)
	respRevAll, _ := http.DefaultClient.Do(reqRevAll)
	var revAllOut struct {
		Revoked int64 `json:"revoked"`
	}
	_ = json.NewDecoder(respRevAll.Body).Decode(&revAllOut)
	respRevAll.Body.Close()
	if respRevAll.StatusCode != http.StatusOK || revAllOut.Revoked != 1 {
		t.Fatalf("expected 1 revoked session, got status=%d out=%+v", respRevAll.StatusCode, revAllOut)
	}
	if checkMeStatus(t, srv.URL, ckIPhone) != http.StatusUnauthorized {
		t.Fatalf("expected 401 on iPhone after revoke-others")
	}
	if checkMeStatus(t, srv.URL, ckPhone) != http.StatusOK || checkMeStatus(t, srv.URL, ckEng2) != http.StatusOK {
		t.Fatalf("expected phone & eng2 sessions untouched")
	}

	// 6. Changing password automatically revokes other sessions of eng1 while keeping current session alive
	ckExtra := loginWithUA(t, srv.URL, "eng1", "password123", "Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605.1.15", "192.168.10.40")
	reqChPW, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/change-password",
		strings.NewReader(`{"old_password":"password123","new_password":"newpassword456"}`))
	reqChPW.AddCookie(ckPhone)
	reqChPW.Header.Set("Content-Type", "application/json")
	respChPW, _ := http.DefaultClient.Do(reqChPW)
	respChPW.Body.Close()
	if respChPW.StatusCode != http.StatusOK {
		t.Fatalf("change password failed: %d", respChPW.StatusCode)
	}
	if checkMeStatus(t, srv.URL, ckExtra) != http.StatusUnauthorized {
		t.Fatalf("expected other session revoked on password change")
	}
	if checkMeStatus(t, srv.URL, ckPhone) != http.StatusOK {
		t.Fatalf("expected current session to remain valid after password change")
	}

	// 7. Public demo privacy: 2 demo visitors cannot see each other's sessions/IPs or revoke each other
	ckDemo1 := loginWithUA(t, srv.URL, "demo", "password123", "Mozilla/5.0 (Android 14; Mobile) Firefox/132.0", "203.0.113.10")
	ckDemo2 := loginWithUA(t, srv.URL, "demo", "password123", "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0", "203.0.113.20")

	reqDemoList, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/auth/sessions", nil)
	reqDemoList.AddCookie(ckDemo1)
	respDemoList, _ := http.DefaultClient.Do(reqDemoList)
	var demoOut struct {
		Sessions       []auth.SessionInfo `json:"sessions"`
		DemoRestricted bool               `json:"demo_restricted"`
	}
	_ = json.NewDecoder(respDemoList.Body).Decode(&demoOut)
	respDemoList.Body.Close()
	if !demoOut.DemoRestricted || len(demoOut.Sessions) != 1 || demoOut.Sessions[0].IPAddress != "" {
		t.Fatalf("expected demo to see only 1 masked current session, got %+v", demoOut)
	}

	reqDemoRev, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/sessions/revoke-others", nil)
	reqDemoRev.AddCookie(ckDemo1)
	respDemoRev, _ := http.DefaultClient.Do(reqDemoRev)
	respDemoRev.Body.Close()
	if respDemoRev.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for demo revoke-others, got %d", respDemoRev.StatusCode)
	}
	if checkMeStatus(t, srv.URL, ckDemo2) != http.StatusOK {
		t.Fatalf("demo visitor 2 should remain unaffected")
	}
}
