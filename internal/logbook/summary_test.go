package logbook_test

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
	"avledger/internal/logbook"
)

func TestLogbookPart66SummaryAndCoverSheetPDF(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "summary.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin123")
	lbSvc := logbook.NewService(conn, authSvc)

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	lbSvc.RegisterRoutes(mux)

	// Login as admin
	loginBody := bytes.NewBufferString(`{"username":"admin","password":"admin123"}`)
	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", loginBody)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("login failed: %d %s", rec.Code, rec.Body.String())
	}
	var sessionCookie *http.Cookie
	for _, c := range rec.Result().Cookies() {
		if c.Name == auth.SessionCookieName {
			sessionCookie = c
		}
	}
	if sessionCookie == nil {
		t.Fatalf("missing session cookie")
	}

	// Insert sample tasks spanning 2 aircraft types & dates
	samples := []string{
		`{"date":"2026-01-15","aircraft_type":"Airbus A320-200 (CFM56-5B)","reg_marks":"I-DEMO","task_detail":"MLG wheel change","category":"B1.1","job_type":"Line","ata":"32-41","duration":2.5,"task_type":"R/I","privilege":"Performed","verified_by":"Marco Bianchi - IT.145.001"}`,
		`{"date":"2026-03-10","aircraft_type":"Airbus A320-200 (CFM56-5B)","reg_marks":"I-DEMO","task_detail":"Green HYD leak check","category":"B1.1","job_type":"Base","ata":"29-10","duration":4.0,"task_type":"FOT","privilege":"CRS","verified_by":"Marco Bianchi - IT.145.001"}`,
		`{"date":"2026-05-20","aircraft_type":"Boeing 737-800 (CFM56-7B)","reg_marks":"EI-TST","task_detail":"APU oil servicing","category":"B1.1","job_type":"Line","ata":"49-90","duration":1.5,"task_type":"SGH","privilege":"Performed","verified_by":"Luca Verdi - IT.145.002"}`,
	}
	for _, body := range samples {
		r := httptest.NewRequest(http.MethodPost, "/api/logbook/entries", strings.NewReader(body))
		r.AddCookie(sessionCookie)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != http.StatusCreated {
			t.Fatalf("create entry failed: %d %s", w.Code, w.Body.String())
		}
	}

	// 1. Summary filtered by Airbus A320-200
	sumReq := httptest.NewRequest(http.MethodGet, "/api/logbook/summary?aircraft=Airbus+A320-200+%28CFM56-5B%29&from=2026-01-01&to=2026-12-31", nil)
	sumReq.AddCookie(sessionCookie)
	sumRec := httptest.NewRecorder()
	mux.ServeHTTP(sumRec, sumReq)
	if sumRec.Code != http.StatusOK {
		t.Fatalf("summary failed: %d %s", sumRec.Code, sumRec.Body.String())
	}

	var rep logbook.SummaryReport
	if err := json.Unmarshal(sumRec.Body.Bytes(), &rep); err != nil {
		t.Fatalf("decode summary: %v", err)
	}
	if rep.TotalTasks != 2 || rep.TotalHours != 6.5 || rep.DistinctATAs != 2 || len(rep.AvailableAircraft) != 2 {
		t.Fatalf("unexpected filtered summary: tasks=%d hours=%.2f atas=%d availAc=%v", rep.TotalTasks, rep.TotalHours, rep.DistinctATAs, rep.AvailableAircraft)
	}

	// 2. Standalone 1-page Cover Sheet PDF
	pdfReq := httptest.NewRequest(http.MethodGet, "/api/logbook/export/summary-pdf?aircraft=Airbus+A320-200+%28CFM56-5B%29&purpose=Aircraft+Type+%26+ATA+Breakdown&lang=it", nil)
	pdfReq.AddCookie(sessionCookie)
	pdfRec := httptest.NewRecorder()
	mux.ServeHTTP(pdfRec, pdfReq)
	if pdfRec.Code != http.StatusOK || pdfRec.Header().Get("Content-Type") != "application/pdf" {
		t.Fatalf("summary pdf failed: %d %s", pdfRec.Code, pdfRec.Header().Get("Content-Type"))
	}
	if !bytes.HasPrefix(pdfRec.Body.Bytes(), []byte("%PDF-1.4")) || !strings.Contains(pdfRec.Body.String(), "/Count 1") {
		t.Fatalf("expected valid 1-page Cover Sheet PDF")
	}

	// 3. Combined Cover Sheet + Logbook Package PDF
	pkgReq := httptest.NewRequest(http.MethodGet, "/api/logbook/export/summary-pdf?include_logbook=1&lang=en", nil)
	pkgReq.AddCookie(sessionCookie)
	pkgRec := httptest.NewRecorder()
	mux.ServeHTTP(pkgRec, pkgReq)
	if pkgRec.Code != http.StatusOK || !strings.Contains(pkgRec.Body.String(), "/Count 2") {
		t.Fatalf("expected valid 2-page Cover+Logbook package PDF, got status=%d", pkgRec.Code)
	}

	// 4. Standard Logbook PDF endpoint with include_cover=1
	lbCoverReq := httptest.NewRequest(http.MethodGet, "/api/logbook/export/pdf?include_cover=1", nil)
	lbCoverReq.AddCookie(sessionCookie)
	lbCoverRec := httptest.NewRecorder()
	mux.ServeHTTP(lbCoverRec, lbCoverReq)
	if lbCoverRec.Code != http.StatusOK || !strings.Contains(lbCoverRec.Body.String(), "/Count 2") {
		t.Fatalf("expected valid 2-page PDF from /api/logbook/export/pdf?include_cover=1, got status=%d", lbCoverRec.Code)
	}
}
