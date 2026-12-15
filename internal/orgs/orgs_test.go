package orgs_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"avledger/internal/auth"
	"avledger/internal/db"
	"avledger/internal/notes"
	"avledger/internal/orgs"
	"avledger/internal/tooling"
)

func loginCookie(t *testing.T, url, user, pass string) *http.Cookie {
	t.Helper()
	resp, err := http.Post(url+"/api/auth/login", "application/json",
		strings.NewReader(fmt.Sprintf(`{"username":%q,"password":%q}`, user, pass)))
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("login %s failed: err=%v status=%v", user, err, resp)
	}
	c := resp.Cookies()[0]
	resp.Body.Close()
	return c
}

func reqJSON(t *testing.T, url string, cookie *http.Cookie, method, path, body string) *http.Response {
	t.Helper()
	req, err := http.NewRequest(method, url+path, strings.NewReader(body))
	if err != nil {
		t.Fatalf("new req: %v", err)
	}
	req.AddCookie(cookie)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("do %s %s: %v", method, path, err)
	}
	return resp
}

func TestOrganizationsGuildAndSharedNotes(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "orgs_test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin")
	orgsSvc := orgs.NewService(conn, authSvc)
	notesSvc := notes.NewService(conn, authSvc)
	toolingSvc := tooling.NewService(conn, authSvc)

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	orgsSvc.RegisterRoutes(mux)
	notesSvc.RegisterRoutes(mux)
	toolingSvc.RegisterRoutes(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()

	adminCk := loginCookie(t, srv.URL, "admin", "admin")

	// Create mod1, techA, techB, demo
	createUser := func(username, fullName string, isMod bool) int64 {
		r := reqJSON(t, srv.URL, adminCk, "POST", "/api/admin/users",
			fmt.Sprintf(`{"username":%q,"password":"pass123","full_name":%q,"is_moderator":%v}`, username, fullName, isMod))
		if r.StatusCode != http.StatusCreated {
			t.Fatalf("create user %s: status %d", username, r.StatusCode)
		}
		var out struct {
			ID int64 `json:"id"`
		}
		_ = json.NewDecoder(r.Body).Decode(&out)
		r.Body.Close()
		return out.ID
	}

	modID := createUser("mod1", "Mod One", false)
	_ = createUser("techa", "Tech Alpha", false)
	techBID := createUser("techb", "Tech Beta", false)
	_ = createUser("demo", "Mario Rossi", false)

	// Admin promotes mod1 to Moderator via role endpoint
	r := reqJSON(t, srv.URL, adminCk, "PUT", fmt.Sprintf("/api/admin/users/%d/role", modID), `{"is_moderator":true}`)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("promote mod1: %d", r.StatusCode)
	}
	r.Body.Close()

	modCk := loginCookie(t, srv.URL, "mod1", "pass123")
	techACk := loginCookie(t, srv.URL, "techa", "pass123")
	techBCk := loginCookie(t, srv.URL, "techb", "pass123")
	demoCk := loginCookie(t, srv.URL, "demo", "pass123")

	// Regular user cannot create org
	r = reqJSON(t, srv.URL, techACk, "POST", "/api/orgs", `{"name":"Unauthorized Org"}`)
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for regular user creating org, got %d", r.StatusCode)
	}
	r.Body.Close()

	// Moderator creates 2 airlines (multi-org support)
	r = reqJSON(t, srv.URL, modCk, "POST", "/api/orgs", `{"name":"Airline Alpha","code":"ALP","description":"Line MXP"}`)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("create Airline Alpha: %d", r.StatusCode)
	}
	var alphaRes struct {
		Org orgs.Organization `json:"org"`
	}
	_ = json.NewDecoder(r.Body).Decode(&alphaRes)
	r.Body.Close()
	if alphaRes.Org.ID <= 0 || alphaRes.Org.InviteCode == "" || alphaRes.Org.MyRole != "LEAD" {
		t.Fatalf("unexpected alpha org: %+v", alphaRes.Org)
	}

	r = reqJSON(t, srv.URL, modCk, "POST", "/api/orgs", `{"name":"Airline Beta","code":"BET","description":"Base FCO"}`)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("create Airline Beta: %d", r.StatusCode)
	}
	var betaRes struct {
		Org orgs.Organization `json:"org"`
	}
	_ = json.NewDecoder(r.Body).Decode(&betaRes)
	r.Body.Close()

	// 1) techA joins Alpha via invite code
	r = reqJSON(t, srv.URL, techACk, "POST", "/api/orgs/join",
		fmt.Sprintf(`{"invite_code":%q}`, alphaRes.Org.InviteCode))
	if r.StatusCode != http.StatusOK {
		t.Fatalf("techA join by code: %d", r.StatusCode)
	}
	r.Body.Close()

	// 2) mod1 adds techA directly to Beta by username (multi-org!)
	r = reqJSON(t, srv.URL, modCk, "POST", fmt.Sprintf("/api/orgs/%d/members", betaRes.Org.ID),
		`{"username":"techa","role":"MEMBER"}`)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("add techA to Beta: %d", r.StatusCode)
	}
	r.Body.Close()

	// Demo is blocked from joining via invite code or being added
	r = reqJSON(t, srv.URL, demoCk, "POST", "/api/orgs/join",
		fmt.Sprintf(`{"invite_code":%q}`, alphaRes.Org.InviteCode))
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for demo join, got %d", r.StatusCode)
	}
	r.Body.Close()

	r = reqJSON(t, srv.URL, modCk, "POST", fmt.Sprintf("/api/orgs/%d/members", alphaRes.Org.ID), `{"username":"demo"}`)
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 adding demo, got %d", r.StatusCode)
	}
	r.Body.Close()

	// Verify techA sees both orgs
	r = reqJSON(t, srv.URL, techACk, "GET", "/api/orgs", "")
	var aOrgs struct {
		Orgs []orgs.Organization `json:"orgs"`
	}
	_ = json.NewDecoder(r.Body).Decode(&aOrgs)
	r.Body.Close()
	if len(aOrgs.Orgs) != 2 {
		t.Fatalf("expected techA in 2 orgs, got %d", len(aOrgs.Orgs))
	}

	// Verify GET /api/admin/users exposes online status + org memberships, and flips offline on logout
	r = reqJSON(t, srv.URL, techACk, "POST", "/api/auth/ping", "")
	if r.StatusCode != http.StatusOK {
		t.Fatalf("ping failed: %d", r.StatusCode)
	}
	r.Body.Close()

	r = reqJSON(t, srv.URL, adminCk, "GET", "/api/admin/users", "")
	var admUsers struct {
		Users []struct {
			Username string `json:"username"`
			IsOnline bool   `json:"is_online"`
			Orgs     []struct {
				Code string `json:"code"`
				Role string `json:"role"`
			} `json:"orgs"`
		} `json:"users"`
	}
	_ = json.NewDecoder(r.Body).Decode(&admUsers)
	r.Body.Close()
	foundTechA := false
	for _, u := range admUsers.Users {
		if u.Username == "techa" {
			foundTechA = true
			if !u.IsOnline || len(u.Orgs) != 2 {
				t.Fatalf("expected techa online with 2 orgs in admin/users, got online=%v orgs=%+v", u.IsOnline, u.Orgs)
			}
		}
	}
	if !foundTechA {
		t.Fatalf("techa missing from /api/admin/users")
	}

	// Logout demo -> demo should report offline immediately
	r = reqJSON(t, srv.URL, demoCk, "POST", "/api/auth/logout", "")
	r.Body.Close()
	r = reqJSON(t, srv.URL, adminCk, "GET", "/api/admin/users", "")
	admUsers.Users = nil
	_ = json.NewDecoder(r.Body).Decode(&admUsers)
	r.Body.Close()
	for _, u := range admUsers.Users {
		if u.Username == "demo" && u.IsOnline {
			t.Fatalf("expected demo offline immediately after logout")
		}
	}

	// techA creates 1 personal note + 1 Alpha shared note + 1 Beta shared note
	r = reqJSON(t, srv.URL, techACk, "POST", "/api/notes", `{"kind":"NOTE","title":"My Private Note","body":"Secret"}`)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("create personal note: %d", r.StatusCode)
	}
	r.Body.Close()

	r = reqJSON(t, srv.URL, techACk, "POST", "/api/notes",
		fmt.Sprintf(`{"kind":"REF","title":"Alpha MLG Torque","org_id":%d,"reference_code":"AMM 32-41-11"}`, alphaRes.Org.ID))
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("create alpha note: %d", r.StatusCode)
	}
	var alphaNoteRes struct {
		Note notes.Note `json:"note"`
	}
	_ = json.NewDecoder(r.Body).Decode(&alphaNoteRes)
	r.Body.Close()

	r = reqJSON(t, srv.URL, techACk, "POST", "/api/notes",
		fmt.Sprintf(`{"kind":"PN","title":"Beta O-Ring","org_id":%d,"reference_code":"MS28775-214"}`, betaRes.Org.ID))
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("create beta note: %d", r.StatusCode)
	}
	r.Body.Close()

	// techA also creates 1 personal tool + 1 Alpha shared tool + 1 Beta shared tool
	r = reqJSON(t, srv.URL, techACk, "POST", "/api/tooling", `{"category":"TORQUE","name":"Personal Wrench","cal_due":"2027-06-01"}`)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("create personal tool: %d", r.StatusCode)
	}
	r.Body.Close()

	r = reqJSON(t, srv.URL, techACk, "POST", "/api/tooling",
		fmt.Sprintf(`{"category":"TORQUE","name":"Alpha Station Wrench","org_id":%d,"serial_number":"SN-ALP-1","cal_due":"2027-06-01"}`, alphaRes.Org.ID))
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("create alpha tool: %d", r.StatusCode)
	}
	var alphaToolRes struct {
		Tool tooling.Tool `json:"tool"`
	}
	_ = json.NewDecoder(r.Body).Decode(&alphaToolRes)
	r.Body.Close()

	r = reqJSON(t, srv.URL, techACk, "POST", "/api/tooling",
		fmt.Sprintf(`{"category":"PRESSURE","name":"Beta Tire Gauge","org_id":%d,"serial_number":"SN-BET-1","cal_due":"2027-06-01"}`, betaRes.Org.ID))
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("create beta tool: %d", r.StatusCode)
	}
	r.Body.Close()

	// techB (not in any org yet) sees only their own starter Markdown guide note (no org notes)
	r = reqJSON(t, srv.URL, techBCk, "GET", "/api/notes", "")
	var bNotes struct {
		Notes []notes.Note `json:"notes"`
	}
	_ = json.NewDecoder(r.Body).Decode(&bNotes)
	r.Body.Close()
	if len(bNotes.Notes) != 1 || bNotes.Notes[0].OrgID != nil || bNotes.Notes[0].ReferenceCode != "MARKDOWN" {
		t.Fatalf("expected only starter guide note for techB before joining, got %+v", bNotes.Notes)
	}

	// techB joins Alpha -> sees their starter note + ONLY Alpha note (NOT techA's personal note, NOT Beta note)
	r = reqJSON(t, srv.URL, techBCk, "POST", "/api/orgs/join",
		fmt.Sprintf(`{"invite_code":%q}`, alphaRes.Org.InviteCode))
	r.Body.Close()

	r = reqJSON(t, srv.URL, techBCk, "GET", "/api/notes", "")
	bNotes.Notes = nil
	_ = json.NewDecoder(r.Body).Decode(&bNotes)
	r.Body.Close()
	var alphaSeen *notes.Note
	for i := range bNotes.Notes {
		if bNotes.Notes[i].OrgID != nil {
			alphaSeen = &bNotes.Notes[i]
		}
	}
	if len(bNotes.Notes) != 2 || alphaSeen == nil || alphaSeen.Title != "Alpha MLG Torque" || alphaSeen.CanEdit || alphaSeen.CanManage {
		t.Fatalf("unexpected notes for techB after joining Alpha: %+v", bNotes.Notes)
	}

	// techB cannot delete or pin techA's shared note
	r = reqJSON(t, srv.URL, techBCk, "DELETE", fmt.Sprintf("/api/notes/%d", alphaNoteRes.Note.ID), "")
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 deleting teammate note, got %d", r.StatusCode)
	}
	r.Body.Close()

	// mod1 (Org LEAD) CAN pin techA's shared note!
	r = reqJSON(t, srv.URL, modCk, "POST", fmt.Sprintf("/api/notes/%d/pin", alphaNoteRes.Note.ID), "")
	if r.StatusCode != http.StatusOK {
		t.Fatalf("expected LEAD to pin org note, got %d", r.StatusCode)
	}
	r.Body.Close()

	// Verify shared Tooling visibility & permissions for techB (member) and mod1 (LEAD)
	r = reqJSON(t, srv.URL, techBCk, "GET", "/api/tooling", "")
	var bTools struct {
		Tools []tooling.Tool `json:"tools"`
	}
	_ = json.NewDecoder(r.Body).Decode(&bTools)
	r.Body.Close()
	if len(bTools.Tools) != 1 || bTools.Tools[0].Name != "Alpha Station Wrench" || bTools.Tools[0].CanEdit || bTools.Tools[0].CanManage {
		t.Fatalf("unexpected tools for techB after joining Alpha: %+v", bTools.Tools)
	}

	// techB cannot calibrate or delete Alpha's shared tool
	r = reqJSON(t, srv.URL, techBCk, "POST", fmt.Sprintf("/api/tooling/%d/calibrate", alphaToolRes.Tool.ID), `{"cal_due":"2028-06-01"}`)
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 calibrating teammate tool, got %d", r.StatusCode)
	}
	r.Body.Close()

	// mod1 (Org LEAD) CAN calibrate Alpha's shared tool!
	r = reqJSON(t, srv.URL, modCk, "POST", fmt.Sprintf("/api/tooling/%d/calibrate", alphaToolRes.Tool.ID), `{"cal_date":"2026-12-07","cal_due":"2028-06-01"}`)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("expected LEAD to calibrate org tool, got %d", r.StatusCode)
	}
	r.Body.Close()

	// Removing techB revokes visibility immediately (both notes and tooling)
	r = reqJSON(t, srv.URL, modCk, "DELETE", fmt.Sprintf("/api/orgs/%d/members/%d", alphaRes.Org.ID, techBID), "")
	if r.StatusCode != http.StatusOK {
		t.Fatalf("remove techB: %d", r.StatusCode)
	}
	r.Body.Close()

	r = reqJSON(t, srv.URL, techBCk, "GET", "/api/notes", "")
	bNotes.Notes = nil
	_ = json.NewDecoder(r.Body).Decode(&bNotes)
	r.Body.Close()
	if len(bNotes.Notes) != 1 || bNotes.Notes[0].OrgID != nil || bNotes.Notes[0].ReferenceCode != "MARKDOWN" {
		t.Fatalf("expected only starter guide note for techB after removal, got %+v", bNotes.Notes)
	}
	r = reqJSON(t, srv.URL, techBCk, "GET", "/api/tooling", "")
	bTools.Tools = nil
	_ = json.NewDecoder(r.Body).Decode(&bTools)
	r.Body.Close()
	if len(bTools.Tools) != 0 {
		t.Fatalf("expected 0 tools for techB after removal, got %d", len(bTools.Tools))
	}

	// Deleting Beta deletes Beta's shared note & tool, preserving personal & Alpha items
	r = reqJSON(t, srv.URL, modCk, "DELETE", fmt.Sprintf("/api/orgs/%d", betaRes.Org.ID), "")
	if r.StatusCode != http.StatusOK {
		t.Fatalf("delete Beta org: %d", r.StatusCode)
	}
	r.Body.Close()

	r = reqJSON(t, srv.URL, techACk, "GET", "/api/notes", "")
	var aNotesAfter struct {
		Notes []notes.Note `json:"notes"`
		Stats notes.Stats  `json:"stats"`
	}
	_ = json.NewDecoder(r.Body).Decode(&aNotesAfter)
	r.Body.Close()
	if len(aNotesAfter.Notes) != 3 || aNotesAfter.Stats.Personal != 2 || aNotesAfter.Stats.Shared != 1 {
		t.Fatalf("expected 2 personal (starter + private) + 1 alpha note after Beta delete, got len=%d stats=%+v", len(aNotesAfter.Notes), aNotesAfter.Stats)
	}
	r = reqJSON(t, srv.URL, techACk, "GET", "/api/tooling", "")
	var aToolsAfter struct {
		Tools   []tooling.Tool  `json:"tools"`
		Summary tooling.Summary `json:"summary"`
	}
	_ = json.NewDecoder(r.Body).Decode(&aToolsAfter)
	r.Body.Close()
	if len(aToolsAfter.Tools) != 2 || aToolsAfter.Summary.Personal != 1 || aToolsAfter.Summary.Shared != 1 {
		t.Fatalf("expected 1 personal + 1 alpha tool after Beta delete, got len=%d sum=%+v", len(aToolsAfter.Tools), aToolsAfter.Summary)
	}

	// Deleting Alpha with keep_notes=1 converts BOTH Alpha's shared note AND shared tool back to personal!
	r = reqJSON(t, srv.URL, modCk, "DELETE", fmt.Sprintf("/api/orgs/%d?keep_notes=1", alphaRes.Org.ID), "")
	if r.StatusCode != http.StatusOK {
		t.Fatalf("delete Alpha org keep_notes=1: %d", r.StatusCode)
	}
	r.Body.Close()

	r = reqJSON(t, srv.URL, techACk, "GET", "/api/notes", "")
	var aNotesKept struct {
		Notes []notes.Note `json:"notes"`
		Stats notes.Stats  `json:"stats"`
	}
	_ = json.NewDecoder(r.Body).Decode(&aNotesKept)
	r.Body.Close()
	if len(aNotesKept.Notes) != 3 || aNotesKept.Stats.Personal != 3 || aNotesKept.Stats.Shared != 0 {
		t.Fatalf("expected 3 personal notes (0 shared) after Alpha delete with keep_notes=1, got len=%d stats=%+v", len(aNotesKept.Notes), aNotesKept.Stats)
	}

	r = reqJSON(t, srv.URL, techACk, "GET", "/api/tooling", "")
	var aToolsKept struct {
		Tools   []tooling.Tool  `json:"tools"`
		Summary tooling.Summary `json:"summary"`
	}
	_ = json.NewDecoder(r.Body).Decode(&aToolsKept)
	r.Body.Close()
	if len(aToolsKept.Tools) != 2 || aToolsKept.Summary.Personal != 2 || aToolsKept.Summary.Shared != 0 {
		t.Fatalf("expected 2 personal tools (0 shared) after Alpha delete with keep_notes=1, got len=%d sum=%+v", len(aToolsKept.Tools), aToolsKept.Summary)
	}
}

func TestOrgCandidatesDynamicFiltering(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "orgs_cand_test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin")
	orgsSvc := orgs.NewService(conn, authSvc)

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	orgsSvc.RegisterRoutes(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()

	adminCk := loginCookie(t, srv.URL, "admin", "admin")

	// Create approved users + demo + unapproved pending user
	for _, body := range []string{
		`{"username":"luca.rossi","password":"pass123","full_name":"Luca Rossi","organization":"MXP Line"}`,
		`{"username":"marco.verdi","password":"pass123","full_name":"Marco Verdi","organization":"FCO Base"}`,
		`{"username":"demo","password":"pass123","full_name":"Demo User"}`,
	} {
		r := reqJSON(t, srv.URL, adminCk, "POST", "/api/admin/users", body)
		if r.StatusCode != http.StatusCreated {
			t.Fatalf("create user failed: %d", r.StatusCode)
		}
		r.Body.Close()
	}
	// Set profile organization on marco.verdi and insert a pending unapproved user directly
	if _, err := conn.Exec(`UPDATE users SET organization = 'FCO Base' WHERE username = 'marco.verdi'`); err != nil {
		t.Fatalf("update user org: %v", err)
	}
	_, err = conn.Exec(`INSERT INTO users (username, password, is_approved, full_name) VALUES ('pending.eng', 'x', 0, 'Pending Engineer')`)
	if err != nil {
		t.Fatalf("insert pending user: %v", err)
	}

	// Admin creates an org (admin is auto-added as LEAD)
	r := reqJSON(t, srv.URL, adminCk, "POST", "/api/orgs", `{"name":"MXP Team","code":"MXP"}`)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("create org failed: %d", r.StatusCode)
	}
	var created struct {
		Org orgs.Organization `json:"org"`
	}
	_ = json.NewDecoder(r.Body).Decode(&created)
	r.Body.Close()

	// 1. All candidates for this org -> should include luca.rossi & marco.verdi, exclude admin (already member), demo, and pending.eng
	r = reqJSON(t, srv.URL, adminCk, "GET", fmt.Sprintf("/api/orgs/candidates?org_id=%d", created.Org.ID), "")
	if r.StatusCode != http.StatusOK {
		t.Fatalf("candidates failed: %d", r.StatusCode)
	}
	var res struct {
		Users []orgs.UserCandidate `json:"users"`
	}
	_ = json.NewDecoder(r.Body).Decode(&res)
	r.Body.Close()
	if len(res.Users) != 2 {
		t.Fatalf("expected 2 available candidates, got %d: %+v", len(res.Users), res.Users)
	}

	// 2. Dynamic search by full_name ("Verdi") -> returns only marco.verdi with organization metadata
	r = reqJSON(t, srv.URL, adminCk, "GET", fmt.Sprintf("/api/orgs/candidates?org_id=%d&q=Verdi", created.Org.ID), "")
	var resQ struct {
		Users []orgs.UserCandidate `json:"users"`
	}
	_ = json.NewDecoder(r.Body).Decode(&resQ)
	r.Body.Close()
	if len(resQ.Users) != 1 || resQ.Users[0].Username != "marco.verdi" || resQ.Users[0].Organization != "FCO Base" {
		t.Fatalf("unexpected filtered candidates for Verdi: %+v", resQ.Users)
	}
}
