package hub_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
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
}
