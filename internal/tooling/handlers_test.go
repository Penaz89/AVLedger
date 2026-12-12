package tooling_test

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
	"avledger/internal/db"
	"avledger/internal/tooling"
)

func TestToolingCRUDAndCalibrate(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "tooling.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin")
	toolSvc := tooling.NewService(conn, authSvc)

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	toolSvc.RegisterRoutes(mux)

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

	now := time.Now()
	dueWarn := now.AddDate(0, 0, 15).Format("2006-01-02")
	dueExpired := now.AddDate(0, 0, -3).Format("2006-01-02")
	dueNextYear := now.AddDate(1, 0, 0).Format("2006-01-02")

	// Create torque wrench in WARN window
	resp := doReq("POST", "/api/tooling", `{
		"category": "TORQUE",
		"name": "Torque Wrench 1/4\"",
		"part_number": "STAHLWILLE-730N",
		"serial_number": "SN-99881",
		"measure_range": "5-25 N·m",
		"cal_due": "`+dueWarn+`",
		"warn_days": 30
	}`)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create expected 201, got %d", resp.StatusCode)
	}
	var t1 struct {
		Tool tooling.Tool `json:"tool"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&t1)
	resp.Body.Close()
	if t1.Tool.Status != "WARN" {
		t.Fatalf("expected WARN, got %s", t1.Tool.Status)
	}

	// Create expired pressure gauge
	resp = doReq("POST", "/api/tooling", `{"category":"PRESSURE","name":"Tire Pressure Gauge","serial_number":"TPG-04","cal_due":"`+dueExpired+`"}`)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create expired expected 201, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// List with search
	resp = doReq("GET", "/api/tooling?q=SN-99881", "")
	var listRes struct {
		Tools   []tooling.Tool  `json:"tools"`
		Summary tooling.Summary `json:"summary"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&listRes)
	resp.Body.Close()
	if len(listRes.Tools) != 1 || listRes.Summary.Total != 2 || listRes.Summary.Expired != 1 || listRes.Summary.Warn != 1 {
		t.Fatalf("unexpected list/summary: %+v", listRes)
	}

	// Calibrate tool -> OK
	resp = doReq("POST", "/api/tooling/"+strconv.FormatInt(t1.Tool.ID, 10)+"/calibrate", `{"cal_date":"`+now.Format("2006-01-02")+`","cal_due":"`+dueNextYear+`"}`)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("calibrate expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// Delete
	resp = doReq("DELETE", "/api/tooling/"+strconv.FormatInt(t1.Tool.ID, 10), "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("delete expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()
}
