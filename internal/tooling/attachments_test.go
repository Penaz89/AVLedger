package tooling_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"avledger/internal/auth"
	"avledger/internal/db"
	"avledger/internal/orgs"
	"avledger/internal/tooling"
)

func TestToolingAttachmentsSharedOrgPermissionsAndSearch(t *testing.T) {
	tmp := t.TempDir()
	conn, err := db.Open(filepath.Join(tmp, "tool_att.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	attDir := filepath.Join(tmp, "attachments")
	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin")

	orgsSvc := orgs.NewService(conn, authSvc)
	toolSvc := tooling.NewService(conn, authSvc)
	toolSvc.AttachmentsDir = attDir
	toolSvc.MaxAttachmentBytes = 2 << 20

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	orgsSvc.RegisterRoutes(mux)
	toolSvc.RegisterRoutes(mux)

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

	doJSON := func(ck *http.Cookie, method, path, body string) *http.Response {
		req, _ := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
		req.AddCookie(ck)
		req.Header.Set("Content-Type", "application/json")
		r, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("%s %s: %v", method, path, err)
		}
		return r
	}

	upload := func(ck *http.Cookie, toolID int64, filename string, data []byte) *http.Response {
		var buf bytes.Buffer
		mw := multipart.NewWriter(&buf)
		fw, _ := mw.CreateFormFile("file", filename)
		_, _ = fw.Write(data)
		_ = mw.Close()

		req, _ := http.NewRequest("POST", fmt.Sprintf("%s/api/tooling/%d/attachments", srv.URL, toolID), &buf)
		req.AddCookie(ck)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		r, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("upload: %v", err)
		}
		return r
	}

	adminCk := login("admin", "admin")
	for _, u := range [][2]string{{"author", "pass123"}, {"teammate", "pass123"}, {"outsider", "pass123"}} {
		r := doJSON(adminCk, "POST", "/api/admin/users", fmt.Sprintf(`{"username":%q,"password":%q}`, u[0], u[1]))
		r.Body.Close()
	}
	authorCk := login("author", "pass123")
	teammateCk := login("teammate", "pass123")
	outsiderCk := login("outsider", "pass123")

	// Admin creates Org and adds author + teammate (outsider is NOT a member)
	r := doJSON(adminCk, "POST", "/api/orgs", `{"name":"Line FCO","code":"FCO"}`)
	var orgOut struct {
		Org orgs.Organization `json:"org"`
	}
	_ = json.NewDecoder(r.Body).Decode(&orgOut)
	r.Body.Close()
	for _, uname := range []string{"author", "teammate"} {
		r = doJSON(adminCk, "POST", fmt.Sprintf("/api/orgs/%d/members", orgOut.Org.ID), fmt.Sprintf(`{"username":%q}`, uname))
		r.Body.Close()
	}

	due := time.Now().AddDate(0, 6, 0).Format("2006-01-02")
	// Author creates a shared org torque wrench
	r = doJSON(authorCk, "POST", "/api/tooling", fmt.Sprintf(`{
		"org_id": %d, "category": "TORQUE", "name": "Stahlwille 730N", "serial_number": "SN-5510", "cal_due": %q
	}`, orgOut.Org.ID, due))
	var tOut struct {
		Tool tooling.Tool `json:"tool"`
	}
	_ = json.NewDecoder(r.Body).Decode(&tOut)
	r.Body.Close()
	toolID := tOut.Tool.ID

	pdfBytes := []byte("%PDF-1.4\n%ISO17025\n%%EOF\n")

	// Author uploads calibration PDF
	r = upload(authorCk, toolID, "CalCert_ISO17025_SN5510.pdf", pdfBytes)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for author upload, got %d", r.StatusCode)
	}
	var upOut struct {
		Attachment tooling.Attachment `json:"attachment"`
	}
	_ = json.NewDecoder(r.Body).Decode(&upOut)
	r.Body.Close()
	attID := upOut.Attachment.ID

	// Teammate in same org CAN view/download calibration PDF, but CANNOT upload or delete
	r = doJSON(teammateCk, "GET", fmt.Sprintf("/api/tooling/attachments/%d", attID), "")
	r.Body.Close()
	if r.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for org teammate viewing shared tool cert, got %d", r.StatusCode)
	}
	r = upload(teammateCk, toolID, "extra.pdf", pdfBytes)
	r.Body.Close()
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for non-lead teammate uploading to author's shared tool, got %d", r.StatusCode)
	}
	r = doJSON(teammateCk, "DELETE", fmt.Sprintf("/api/tooling/attachments/%d", attID), "")
	r.Body.Close()
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for non-lead teammate deleting shared tool cert, got %d", r.StatusCode)
	}

	// Outsider CANNOT view shared tool PDF (403)
	r = doJSON(outsiderCk, "GET", fmt.Sprintf("/api/tooling/attachments/%d", attID), "")
	r.Body.Close()
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for outsider viewing shared tool cert, got %d", r.StatusCode)
	}

	// Tooling search matches attachment filename ("ISO17025")
	r = doJSON(teammateCk, "GET", "/api/tooling?q=ISO17025", "")
	var listRes struct {
		Tools []tooling.Tool `json:"tools"`
	}
	_ = json.NewDecoder(r.Body).Decode(&listRes)
	r.Body.Close()
	if len(listRes.Tools) != 1 || listRes.Tools[0].ID != toolID || len(listRes.Tools[0].Attachments) != 1 {
		t.Fatalf("expected /api/tooling?q=ISO17025 to match tool via attachment filename, got %+v", listRes.Tools)
	}

	// Delete attachment removes disk file cleanly
	r = doJSON(authorCk, "DELETE", fmt.Sprintf("/api/tooling/attachments/%d", attID), "")
	r.Body.Close()
	if r.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 deleting attachment, got %d", r.StatusCode)
	}
	files, _ := os.ReadDir(attDir)
	if len(files) != 0 {
		t.Fatalf("expected 0 disk files after deleting attachment, got %d", len(files))
	}
}
