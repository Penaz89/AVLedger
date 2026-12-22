package roster_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"avledger/internal/auth"
	"avledger/internal/db"
	"avledger/internal/roster"
)

func TestRosterLiveWebCalFeedLifecycleSecurityAndOptions(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "roster_feed.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.DemoEnabled = true
	authSvc.SeedAdmin("admin", "admin")
	rosSvc := roster.NewService(conn, authSvc)

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	rosSvc.RegisterRoutes(mux)

	srv := httptest.NewServer(mux)
	defer srv.Close()

	login := func(user, pass string) *http.Cookie {
		r, err := http.Post(srv.URL+"/api/auth/login", "application/json",
			strings.NewReader(fmt.Sprintf(`{"username":%q,"password":%q}`, user, pass)))
		if err != nil || r.StatusCode != http.StatusOK {
			t.Fatalf("login %s failed", user)
		}
		c := r.Cookies()[0]
		r.Body.Close()
		return c
	}

	do := func(ck *http.Cookie, method, path, body string) *http.Response {
		req, _ := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
		if ck != nil {
			req.AddCookie(ck)
		}
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		r, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("%s %s: %v", method, path, err)
		}
		return r
	}

	adminCk := login("admin", "admin")
	for _, u := range [][2]string{{"eng1", "pass123"}, {"demo", "demo"}} {
		r := do(adminCk, "POST", "/api/admin/users", fmt.Sprintf(`{"username":%q,"password":%q}`, u[0], u[1]))
		r.Body.Close()
	}
	engCk := login("eng1", "pass123")
	demoCk := login("demo", "demo")

	// Seed a night shift (with private note) and an OFF day for eng1 within the rolling window
	today := time.Now().Format("2006-01-02")
	tomorrow := time.Now().AddDate(0, 0, 1).Format("2006-01-02")
	r := do(engCk, "PUT", "/api/roster/days/"+today, `{"shift_code":"N","shift_name":"Night","category":"NIGHT","start_time":"22:00","end_time":"06:00","hours":8,"overtime_hours":2,"notes":"CONFIDENTIAL AOG NOTE"}`)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("upsert night shift status=%d", r.StatusCode)
	}
	r.Body.Close()
	r = do(engCk, "PUT", "/api/roster/days/"+tomorrow, `{"shift_code":"OFF","shift_name":"Off","category":"OFF","hours":0,"notes":"OFF PRIVATE NOTE"}`)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("upsert off day status=%d", r.StatusCode)
	}
	r.Body.Close()

	// 1. Default state: disabled
	r = do(engCk, "GET", "/api/roster/feed-config", "")
	var cfgOut struct {
		Feed roster.FeedConfig `json:"feed"`
	}
	_ = json.NewDecoder(r.Body).Decode(&cfgOut)
	r.Body.Close()
	if cfgOut.Feed.Enabled || cfgOut.Feed.Token != "" {
		t.Fatalf("expected disabled feed by default, got %+v", cfgOut.Feed)
	}

	// 2. Demo account is blocked from enabling or revoking feed
	r = do(demoCk, "PUT", "/api/roster/feed-config", `{"cal_name":"Demo"}`)
	r.Body.Close()
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for demo enabling feed, got %d", r.StatusCode)
	}
	r = do(demoCk, "DELETE", "/api/roster/feed-config", "")
	r.Body.Close()
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for demo deleting feed, got %d", r.StatusCode)
	}

	// 3. Enable feed with include_off=false, include_notes=false
	r = do(engCk, "PUT", "/api/roster/feed-config", `{"cal_name":"Turni Linea MXP","include_off":false,"include_notes":false}`)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("enable feed status=%d", r.StatusCode)
	}
	_ = json.NewDecoder(r.Body).Decode(&cfgOut)
	r.Body.Close()
	tok1 := cfgOut.Feed.Token
	if !cfgOut.Feed.Enabled || len(tok1) != 64 || cfgOut.Feed.CalName != "Turni Linea MXP" || cfgOut.Feed.IncludeOff || cfgOut.Feed.IncludeNotes {
		t.Fatalf("unexpected enabled feed config: %+v", cfgOut.Feed)
	}

	// 4. Fetch unauthenticated (cookie-less) .ics feed -> 200, text/calendar, no OFF day, no private notes
	r = do(nil, "GET", "/api/roster/feed/"+tok1+".ics", "")
	body1Bytes, _ := io.ReadAll(r.Body)
	r.Body.Close()
	body1 := string(body1Bytes)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("public feed status=%d", r.StatusCode)
	}
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "text/calendar") || !strings.Contains(r.Header.Get("X-Robots-Tag"), "noindex") {
		t.Fatalf("unexpected feed headers: ct=%q robots=%q", r.Header.Get("Content-Type"), r.Header.Get("X-Robots-Tag"))
	}
	if !strings.Contains(body1, "X-WR-CALNAME:Turni Linea MXP") || !strings.Contains(body1, "REFRESH-INTERVAL;VALUE=DURATION:PT1H") {
		t.Fatalf("missing calname or refresh interval in ICS:\n%s", body1)
	}
	if !strings.Contains(body1, "[N] Night (+2h OT)") {
		t.Fatalf("expected night shift event in ICS:\n%s", body1)
	}
	if strings.Contains(body1, "CONFIDENTIAL AOG NOTE") || strings.Contains(body1, "[OFF]") || strings.Contains(body1, "OFF PRIVATE NOTE") {
		t.Fatalf("expected OFF day and private notes to be excluded when disabled:\n%s", body1)
	}

	// Verify last_accessed_at was recorded
	r = do(engCk, "GET", "/api/roster/feed-config", "")
	_ = json.NewDecoder(r.Body).Decode(&cfgOut)
	r.Body.Close()
	if cfgOut.Feed.LastAccessedAt == "" {
		t.Fatalf("expected last_accessed_at to be populated after feed poll")
	}

	// 5. Update options (include_off=true, include_notes=true) without rotating -> same token, updated output
	r = do(engCk, "PUT", "/api/roster/feed-config", `{"cal_name":"Turni Linea MXP","include_off":true,"include_notes":true}`)
	_ = json.NewDecoder(r.Body).Decode(&cfgOut)
	r.Body.Close()
	if cfgOut.Feed.Token != tok1 {
		t.Fatalf("expected token to remain unchanged when regenerate=false")
	}

	r = do(nil, "GET", "/api/roster/feed/"+tok1, "") // also works without .ics suffix
	body2Bytes, _ := io.ReadAll(r.Body)
	r.Body.Close()
	body2 := string(body2Bytes)
	if r.StatusCode != http.StatusOK || !strings.Contains(body2, "CONFIDENTIAL AOG NOTE") || !strings.Contains(body2, "SUMMARY:OFF") || !strings.Contains(body2, "OFF PRIVATE NOTE") {
		t.Fatalf("expected notes and OFF day to appear after enabling options (status=%d):\n%s", r.StatusCode, body2)
	}

	// 6. Rotate token -> old URL immediately returns 404, new URL returns 200
	r = do(engCk, "PUT", "/api/roster/feed-config", `{"regenerate":true}`)
	_ = json.NewDecoder(r.Body).Decode(&cfgOut)
	r.Body.Close()
	tok2 := cfgOut.Feed.Token
	if tok2 == "" || tok2 == tok1 || len(tok2) != 64 {
		t.Fatalf("expected fresh rotated token, got %q", tok2)
	}

	r = do(nil, "GET", "/api/roster/feed/"+tok1+".ics", "")
	r.Body.Close()
	if r.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for rotated-out token, got %d", r.StatusCode)
	}
	r = do(nil, "GET", "/api/roster/feed/"+tok2+".ics", "")
	r.Body.Close()
	if r.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for new rotated token, got %d", r.StatusCode)
	}

	// 7. Admin disabling Roster module globally blocks feed with 403; re-enabling restores 200
	r = do(adminCk, "PUT", "/api/admin/modules", `{"disabled_modules":["roster"]}`)
	r.Body.Close()
	r = do(nil, "GET", "/api/roster/feed/"+tok2+".ics", "")
	r.Body.Close()
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 when admin disables roster module, got %d", r.StatusCode)
	}
	r = do(adminCk, "PUT", "/api/admin/modules", `{"disabled_modules":[]}`)
	r.Body.Close()
	r = do(nil, "GET", "/api/roster/feed/"+tok2+".ics", "")
	r.Body.Close()
	if r.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 after admin re-enables roster module, got %d", r.StatusCode)
	}

	// 8. Revoking feed invalidates URL immediately (404) & junk tokens return 404
	r = do(engCk, "DELETE", "/api/roster/feed-config", "")
	r.Body.Close()
	if r.StatusCode != http.StatusOK {
		t.Fatalf("delete feed status=%d", r.StatusCode)
	}
	r = do(nil, "GET", "/api/roster/feed/"+tok2+".ics", "")
	r.Body.Close()
	if r.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 after revoking feed, got %d", r.StatusCode)
	}
	r = do(nil, "GET", "/api/roster/feed/not-a-valid-token.ics", "")
	r.Body.Close()
	if r.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for malformed token, got %d", r.StatusCode)
	}
}
