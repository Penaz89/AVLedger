package certs_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"avledger/internal/auth"
	"avledger/internal/certs"
	"avledger/internal/db"
)

func TestCertsCRUDRenewAndRecency(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "certs.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin")
	certsSvc := certs.NewService(conn, authSvc)

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	certsSvc.RegisterRoutes(mux)

	srv := httptest.NewServer(mux)
	defer srv.Close()

	loginResp, err := http.Post(srv.URL+"/api/auth/login", "application/json", strings.NewReader(`{"username":"admin","password":"admin"}`))
	if err != nil || loginResp.StatusCode != http.StatusOK {
		t.Fatalf("login failed")
	}
	cookie := loginResp.Cookies()[0]
	loginResp.Body.Close()

	// Seed 6 months of logbook tasks to test EASA 6/24 recency
	now := time.Now()
	for i := 0; i < 6; i++ {
		d := now.AddDate(0, -i, 0).Format("2006-01-02")
		_, err := conn.Exec(`
			INSERT INTO logbook_entries (user_id, entry_date, aircraft_type, task_detail, duration)
			VALUES (1, ?, 'Airbus A320-200 (CFM56-5B)', 'TEST TASK', 2.0)`, d)
		if err != nil {
			t.Fatalf("seed logbook: %v", err)
		}
	}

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

	expWarn := now.AddDate(0, 0, 20).Format("2006-01-02")
	expPast := now.AddDate(0, 0, -5).Format("2006-01-02")
	expOK := now.AddDate(1, 0, 0).Format("2006-01-02")

	// Create WARN cert
	resp := doReq("POST", "/api/certs", `{"category":"TRAINING","name":"Human Factors","expiry_date":"`+expWarn+`","warn_days":60}`)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create expected 201, got %d", resp.StatusCode)
	}
	var c1 struct {
		Cert certs.Cert `json:"cert"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&c1)
	resp.Body.Close()
	if c1.Cert.Status != "WARN" {
		t.Fatalf("expected WARN status, got %s", c1.Cert.Status)
	}

	// Create EXPIRED cert
	resp = doReq("POST", "/api/certs", `{"category":"AIRSIDE","name":"Airport Badge","expiry_date":"`+expPast+`","warn_days":45}`)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create expired expected 201, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// List & verify summary + recency
	resp = doReq("GET", "/api/certs", "")
	var listRes struct {
		Certs   []certs.Cert  `json:"certs"`
		Summary certs.Summary `json:"summary"`
		Recency certs.Recency `json:"recency"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&listRes)
	resp.Body.Close()

	if listRes.Summary.Total != 2 || listRes.Summary.Warn != 1 || listRes.Summary.Expired != 1 {
		t.Fatalf("unexpected summary: %+v", listRes.Summary)
	}
	if !listRes.Recency.Current || listRes.Recency.ActiveMonths < 6 || len(listRes.Recency.Timeline) != 24 {
		t.Fatalf("unexpected recency: %+v", listRes.Recency)
	}

	// Renew WARN cert -> becomes OK
	resp = doReq("POST", "/api/certs/"+strconv.FormatInt(c1.Cert.ID, 10)+"/renew", `{"issue_date":"`+now.Format("2006-01-02")+`","expiry_date":"`+expOK+`"}`)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("renew expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// Delete
	resp = doReq("DELETE", "/api/certs/"+strconv.FormatInt(c1.Cert.ID, 10), "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("delete expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()
}
