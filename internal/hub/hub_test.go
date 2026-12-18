package hub_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"

	"avledger/internal/auth"
	"avledger/internal/certs"
	"avledger/internal/db"
	"avledger/internal/hub"
	"avledger/internal/logbook"
	"avledger/internal/notes"
	"avledger/internal/orgs"
	"avledger/internal/roster"
	"avledger/internal/tooling"
)

func TestGlobalSearchAcrossModulesAndIsolation(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "hub_search_test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin")
	lbSvc := logbook.NewService(conn, authSvc)
	notesSvc := notes.NewService(conn, authSvc)
	certsSvc := certs.NewService(conn, authSvc)
	toolSvc := tooling.NewService(conn, authSvc)
	rosterSvc := roster.NewService(conn, authSvc)
	orgsSvc := orgs.NewService(conn, authSvc)
	hubSvc := hub.NewService(conn, authSvc, lbSvc, notesSvc, certsSvc, toolSvc, rosterSvc, orgsSvc)

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	lbSvc.RegisterRoutes(mux)
	notesSvc.RegisterRoutes(mux)
	certsSvc.RegisterRoutes(mux)
	toolSvc.RegisterRoutes(mux)
	rosterSvc.RegisterRoutes(mux)
	orgsSvc.RegisterRoutes(mux)
	hubSvc.RegisterRoutes(mux)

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
		req.AddCookie(ck)
		req.Header.Set("Content-Type", "application/json")
		r, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("%s %s: %v", method, path, err)
		}
		return r
	}

	adminCk := login("admin", "admin")

	// Create second user tech2
	r := do(adminCk, "POST", "/api/admin/users", `{"username":"tech2","password":"pass123"}`)
	r.Body.Close()
	tech2Ck := login("tech2", "pass123")

	// Admin creates an org and adds tech2
	r = do(adminCk, "POST", "/api/orgs", `{"name":"Line MXP","code":"MXP"}`)
	var orgOut struct {
		Org orgs.Organization `json:"org"`
	}
	_ = json.NewDecoder(r.Body).Decode(&orgOut)
	r.Body.Close()
	r = do(adminCk, "POST", fmt.Sprintf("/api/orgs/%d/members", orgOut.Org.ID), `{"username":"tech2"}`)
	r.Body.Close()

	// Admin seeds matching records with keyword "EC-MTD" across Logbook, Personal Note, Shared Note, Shared Tool, Cert, Roster
	r = do(adminCk, "POST", "/api/logbook/entries", `{"date":"2026-12-08","reg_marks":"EC-MTD","aircraft_type":"A320","ata":"32","task_detail":"MLG wheel change"}`)
	r.Body.Close()
	r = do(adminCk, "POST", "/api/notes", `{"kind":"NOTE","title":"Private EC-MTD note"}`)
	r.Body.Close()
	r = do(adminCk, "POST", "/api/notes", fmt.Sprintf(`{"kind":"REF","title":"Shared EC-MTD AMM","org_id":%d,"reference_code":"AMM 32-41"}`, orgOut.Org.ID))
	r.Body.Close()
	r = do(adminCk, "POST", "/api/tooling", fmt.Sprintf(`{"category":"TORQUE","name":"EC-MTD Axle Wrench","org_id":%d,"cal_due":"2027-06-01"}`, orgOut.Org.ID))
	r.Body.Close()
	r = do(adminCk, "POST", "/api/certs", `{"category":"TRAINING","name":"EC-MTD Ramp Auth","expiry_date":"2027-06-01"}`)
	r.Body.Close()
	r = do(adminCk, "PUT", "/api/roster/days/2026-12-08", `{"shift_code":"D","notes":"AOG on EC-MTD"}`)
	r.Body.Close()

	// Admin search finds all 6 hits across all 5 modules
	r = do(adminCk, "GET", "/api/hub/search?q=EC-MTD", "")
	if r.StatusCode != http.StatusOK {
		t.Fatalf("admin search status: %d", r.StatusCode)
	}
	var res struct {
		Total   int `json:"total"`
		Logbook []struct{ ID int64 }
		Notes   []struct{ ID int64 }
		Tooling []struct{ ID int64 }
		Certs   []struct{ ID int64 }
		Roster  []struct{ ID int64 }
	}
	_ = json.NewDecoder(r.Body).Decode(&res)
	r.Body.Close()
	if len(res.Logbook) != 1 || len(res.Notes) != 2 || len(res.Tooling) != 1 || len(res.Certs) != 1 || len(res.Roster) != 1 || res.Total != 6 {
		t.Fatalf("expected 6 hits across all modules for admin, got %+v", res)
	}

	// tech2 search must see ONLY the 1 shared org note + 1 shared org tool (ZERO private admin records!)
	r = do(tech2Ck, "GET", "/api/hub/search?q=EC-MTD", "")
	var res2 struct {
		Total   int `json:"total"`
		Logbook []struct{ ID int64 }
		Notes   []struct{ ID int64 }
		Tooling []struct{ ID int64 }
		Certs   []struct{ ID int64 }
		Roster  []struct{ ID int64 }
	}
	_ = json.NewDecoder(r.Body).Decode(&res2)
	r.Body.Close()
	if len(res2.Logbook) != 0 || len(res2.Notes) != 1 || len(res2.Tooling) != 1 || len(res2.Certs) != 0 || len(res2.Roster) != 0 || res2.Total != 2 {
		t.Fatalf("expected strict isolation (only 1 shared note + 1 shared tool) for tech2, got %+v", res2)
	}

	// Global search also matches notes by attachment filename & returns matched_attachment (with strict isolation)
	var privNoteID, sharedNoteID, adminID int64
	_ = conn.QueryRow(`SELECT id FROM users WHERE username = 'admin'`).Scan(&adminID)
	_ = conn.QueryRow(`SELECT id FROM user_notes WHERE title = 'Private EC-MTD note'`).Scan(&privNoteID)
	_ = conn.QueryRow(`SELECT id FROM user_notes WHERE title = 'Shared EC-MTD AMM'`).Scan(&sharedNoteID)
	_, _ = conn.Exec(`INSERT INTO note_attachments (note_id, user_id, orig_name, stored_name, mime_type, size_bytes) VALUES (?, ?, 'WDM_29_11_Private.pdf', 'p1.pdf', 'application/pdf', 120)`, privNoteID, adminID)
	_, _ = conn.Exec(`INSERT INTO note_attachments (note_id, user_id, orig_name, stored_name, mime_type, size_bytes) VALUES (?, ?, 'WDM_29_11_Shared.pdf', 's1.pdf', 'application/pdf', 120)`, sharedNoteID, adminID)

	r = do(adminCk, "GET", "/api/hub/search?q=WDM_29_11", "")
	var attRes struct {
		Notes []struct {
			ID                int64  `json:"id"`
			MatchedAttachment string `json:"matched_attachment"`
		} `json:"notes"`
	}
	_ = json.NewDecoder(r.Body).Decode(&attRes)
	r.Body.Close()
	if len(attRes.Notes) != 2 || !strings.Contains(attRes.Notes[0].MatchedAttachment, "WDM_29_11") {
		t.Fatalf("expected 2 attachment-matched notes for admin, got %+v", attRes.Notes)
	}

	r = do(tech2Ck, "GET", "/api/hub/search?q=WDM_29_11", "")
	var attRes2 struct {
		Notes []struct {
			ID                int64  `json:"id"`
			MatchedAttachment string `json:"matched_attachment"`
		} `json:"notes"`
	}
	_ = json.NewDecoder(r.Body).Decode(&attRes2)
	r.Body.Close()
	if len(attRes2.Notes) != 1 || attRes2.Notes[0].ID != sharedNoteID || attRes2.Notes[0].MatchedAttachment != "WDM_29_11_Shared.pdf" {
		t.Fatalf("expected only shared attachment match for tech2, got %+v", attRes2.Notes)
	}

	// Add a decoy ATA 27 logbook entry containing "320 psi" to ensure smart "ATA 32" does not false-match it
	r = do(adminCk, "POST", "/api/logbook/entries", `{"date":"2026-12-09","reg_marks":"EC-MTD","aircraft_type":"A320","ata":"27","task_detail":"Flight control pressure 320 psi check"}`)
	r.Body.Close()

	// 1. Multi-word AND search across different fields ("A320 wheel" -> aircraft_type + task_detail)
	r = do(adminCk, "GET", "/api/hub/search?q="+url.QueryEscape("A320 wheel"), "")
	var multiRes struct {
		Logbook []struct {
			ID         int64  `json:"id"`
			TaskDetail string `json:"task_detail"`
		} `json:"logbook"`
		Notes []struct {
			ID                int64  `json:"id"`
			MatchedAttachment string `json:"matched_attachment"`
		} `json:"notes"`
	}
	_ = json.NewDecoder(r.Body).Decode(&multiRes)
	r.Body.Close()
	if len(multiRes.Logbook) != 1 || multiRes.Logbook[0].TaskDetail != "MLG wheel change" {
		t.Fatalf("expected 1 logbook hit for 'A320 wheel', got %+v", multiRes.Logbook)
	}

	// 2. Smart "ATA 32" matches ata='32' logbook entry and excludes ata='27' entry with "320 psi"
	r = do(adminCk, "GET", "/api/hub/search?q="+url.QueryEscape("ATA 32"), "")
	multiRes.Logbook = nil
	_ = json.NewDecoder(r.Body).Decode(&multiRes)
	r.Body.Close()
	if len(multiRes.Logbook) != 1 || multiRes.Logbook[0].TaskDetail != "MLG wheel change" {
		t.Fatalf("expected smart 'ATA 32' to match only ATA 32 entry, got %+v", multiRes.Logbook)
	}

	// 3. Cross-field Note + attachment multi-word search ("MXP WDM_29_11") surfaces matched_attachment
	r = do(adminCk, "GET", "/api/hub/search?q="+url.QueryEscape("MXP WDM_29_11"), "")
	multiRes.Notes = nil
	_ = json.NewDecoder(r.Body).Decode(&multiRes)
	r.Body.Close()
	if len(multiRes.Notes) != 1 || multiRes.Notes[0].ID != sharedNoteID || multiRes.Notes[0].MatchedAttachment != "WDM_29_11_Shared.pdf" {
		t.Fatalf("expected cross-field note+attachment match for 'MXP WDM_29_11', got %+v", multiRes.Notes)
	}

	// 4. Quoted exact phrase search: "MLG wheel" A320 matches, "wheel MLG" A320 does not
	r = do(adminCk, "GET", "/api/hub/search?q="+url.QueryEscape(`"MLG wheel" A320`), "")
	multiRes.Logbook = nil
	_ = json.NewDecoder(r.Body).Decode(&multiRes)
	r.Body.Close()
	if len(multiRes.Logbook) != 1 {
		t.Fatalf("expected quoted '\"MLG wheel\" A320' to match, got %+v", multiRes.Logbook)
	}

	r = do(adminCk, "GET", "/api/hub/search?q="+url.QueryEscape(`"wheel MLG" A320`), "")
	multiRes.Logbook = nil
	_ = json.NewDecoder(r.Body).Decode(&multiRes)
	r.Body.Close()
	if len(multiRes.Logbook) != 0 {
		t.Fatalf("expected reversed quoted '\"wheel MLG\" A320' to return 0 hits, got %+v", multiRes.Logbook)
	}

	// 5. Consistency across module search endpoints: Notes, Logbook, Tooling
	r = do(adminCk, "GET", "/api/notes?q="+url.QueryEscape("MXP WDM_29_11"), "")
	var notesList struct {
		Notes []struct{ ID int64 } `json:"notes"`
	}
	_ = json.NewDecoder(r.Body).Decode(&notesList)
	r.Body.Close()
	if len(notesList.Notes) != 1 || notesList.Notes[0].ID != sharedNoteID {
		t.Fatalf("expected /api/notes multi-word search to match shared note, got %+v", notesList.Notes)
	}

	r = do(adminCk, "GET", "/api/logbook/entries?q="+url.QueryEscape("ATA 32 wheel"), "")
	var lbList struct {
		Entries []struct{ TaskDetail string `json:"task_detail"` } `json:"entries"`
	}
	_ = json.NewDecoder(r.Body).Decode(&lbList)
	r.Body.Close()
	if len(lbList.Entries) != 1 || lbList.Entries[0].TaskDetail != "MLG wheel change" {
		t.Fatalf("expected /api/logbook/entries multi-word ATA search to match, got %+v", lbList.Entries)
	}

	r = do(adminCk, "GET", "/api/tooling?q="+url.QueryEscape("MXP Wrench"), "")
	var toolList struct {
		Tools []struct{ Name string `json:"name"` } `json:"tools"`
	}
	_ = json.NewDecoder(r.Body).Decode(&toolList)
	r.Body.Close()
	if len(toolList.Tools) != 1 || toolList.Tools[0].Name != "EC-MTD Axle Wrench" {
		t.Fatalf("expected /api/tooling multi-word search to match shared tool, got %+v", toolList.Tools)
	}
}
