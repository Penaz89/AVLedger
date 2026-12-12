package notes_test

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
	"avledger/internal/notes"
)

func TestNotesCRUDAndPin(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "notes.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin")
	notesSvc := notes.NewService(conn, authSvc)

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	notesSvc.RegisterRoutes(mux)

	srv := httptest.NewServer(mux)
	defer srv.Close()

	loginResp, err := http.Post(srv.URL+"/api/auth/login", "application/json", strings.NewReader(`{"username":"admin","password":"admin"}`))
	if err != nil || loginResp.StatusCode != http.StatusOK {
		t.Fatalf("login failed")
	}
	cookie := loginResp.Cookies()[0]
	loginResp.Body.Close()

	doReq := func(method, path, body string) *http.Response {
		req, _ := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
		req.AddCookie(cookie)
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("%s %s: %v", method, path, err)
		}
		return resp
	}

	// Create REF note
	resp := doReq("POST", "/api/notes", `{
		"kind": "REF",
		"title": "MLG Wheel Torque & Retorque",
		"reference_code": "AMM 32-41-11-400-001",
		"ata": "32",
		"aircraft_type": "Airbus A320-200 (CFM56-5B)",
		"body": "Initial torque 450 lbf.ft then final 200 lbf.ft after rotation"
	}`)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201, got %d", resp.StatusCode)
	}
	var created struct {
		Note notes.Note `json:"note"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&created)
	resp.Body.Close()
	if created.Note.ID <= 0 || created.Note.Kind != "REF" {
		t.Fatalf("unexpected note: %+v", created.Note)
	}

	// Pin toggle
	resp = doReq("POST", "/api/notes/"+strconv.FormatInt(created.Note.ID, 10)+"/pin", "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("pin expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// Filter pinned & search
	resp = doReq("GET", "/api/notes?pinned=1&q=32-41-11", "")
	var listRes struct {
		Notes []notes.Note `json:"notes"`
		Stats notes.Stats  `json:"stats"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&listRes)
	resp.Body.Close()
	if len(listRes.Notes) != 1 || !listRes.Notes[0].Pinned || listRes.Stats.Pinned != 1 {
		t.Fatalf("unexpected pinned list: %+v", listRes)
	}

	// Update
	resp = doReq("PUT", "/api/notes/"+strconv.FormatInt(created.Note.ID, 10), `{
		"kind": "PN",
		"title": "O-Ring MLG Axle",
		"reference_code": "MS28775-214",
		"ata": "32",
		"pinned": true
	}`)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("update expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// Delete
	resp = doReq("DELETE", "/api/notes/"+strconv.FormatInt(created.Note.ID, 10), "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("delete expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()
}
