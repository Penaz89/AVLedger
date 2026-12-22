package certs_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"avledger/internal/attach"
	"avledger/internal/auth"
	"avledger/internal/certs"
	"avledger/internal/db"
)

func TestCertAttachmentsCRUDIsolationAndCleanup(t *testing.T) {
	tmp := t.TempDir()
	conn, err := db.Open(filepath.Join(tmp, "cert_att.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	attDir := filepath.Join(tmp, "attachments")
	authSvc := auth.NewService(conn, false)
	authSvc.DemoEnabled = true
	authSvc.SeedAdmin("admin", "admin")

	certsSvc := certs.NewService(conn, authSvc)
	certsSvc.AttachmentsDir = attDir
	certsSvc.MaxAttachmentBytes = 1024 * 1024 // 1 MB cap for test

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	certsSvc.RegisterRoutes(mux)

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

	upload := func(ck *http.Cookie, certID int64, filename string, data []byte) *http.Response {
		var buf bytes.Buffer
		mw := multipart.NewWriter(&buf)
		fw, _ := mw.CreateFormFile("file", filename)
		_, _ = fw.Write(data)
		_ = mw.Close()

		req, _ := http.NewRequest("POST", fmt.Sprintf("%s/api/certs/%d/attachments", srv.URL, certID), &buf)
		req.AddCookie(ck)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		r, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("upload: %v", err)
		}
		return r
	}

	adminCk := login("admin", "admin")
	for _, u := range [][2]string{{"eng1", "pass123"}, {"eng2", "pass123"}, {"demo", "demo"}} {
		r := doJSON(adminCk, "POST", "/api/admin/users", fmt.Sprintf(`{"username":%q,"password":%q}`, u[0], u[1]))
		r.Body.Close()
	}
	eng1Ck := login("eng1", "pass123")
	eng2Ck := login("eng2", "pass123")
	demoCk := login("demo", "demo")

	exp := time.Now().AddDate(1, 0, 0).Format("2006-01-02")

	// eng1 creates a cert
	r := doJSON(eng1Ck, "POST", "/api/certs", `{"category":"LICENCE","name":"Part-66 AML B1.1","cert_number":"IT.66.12345","expiry_date":"`+exp+`"}`)
	var created struct {
		Cert certs.Cert `json:"cert"`
	}
	_ = json.NewDecoder(r.Body).Decode(&created)
	r.Body.Close()
	certID := created.Cert.ID

	// 1. Valid PDF upload succeeds
	pdfBytes := []byte("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n")
	r = upload(eng1Ck, certID, "AML_Licence_Scan.pdf", pdfBytes)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for valid PDF upload, got %d", r.StatusCode)
	}
	var upOut struct {
		Attachment certs.Attachment `json:"attachment"`
	}
	_ = json.NewDecoder(r.Body).Decode(&upOut)
	r.Body.Close()
	attID := upOut.Attachment.ID
	if upOut.Attachment.MimeType != "application/pdf" || upOut.Attachment.IsImage {
		t.Fatalf("unexpected attachment metadata: %+v", upOut.Attachment)
	}

	// 2. Reject unsupported MIME (SVG/HTML)
	r = upload(eng1Ck, certID, "bad.svg", []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`))
	r.Body.Close()
	if r.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for SVG, got %d", r.StatusCode)
	}

	// 3. Reject oversize file (> 1 MB test cap)
	bigPDF := append([]byte("%PDF-1.4\n"), bytes.Repeat([]byte("A"), 1100*1024)...)
	r = upload(eng1Ck, certID, "huge.pdf", bigPDF)
	r.Body.Close()
	if r.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 for oversize PDF, got %d", r.StatusCode)
	}

	// 4. GET /api/certs returns attachments array
	r = doJSON(eng1Ck, "GET", "/api/certs", "")
	var listRes struct {
		Certs []certs.Cert `json:"certs"`
	}
	_ = json.NewDecoder(r.Body).Decode(&listRes)
	r.Body.Close()
	if len(listRes.Certs) != 1 || len(listRes.Certs[0].Attachments) != 1 || listRes.Certs[0].Attachments[0].OrigName != "AML_Licence_Scan.pdf" {
		t.Fatalf("expected cert list to include uploaded attachment, got %+v", listRes.Certs)
	}

	// 5. Serve inline vs download (including Firefox Android PWA PDF workaround)
	req, _ := http.NewRequest("GET", fmt.Sprintf("%s/api/certs/attachments/%d", srv.URL, attID), nil)
	req.AddCookie(eng1Ck)
	r, _ = http.DefaultClient.Do(req)
	gotBody, _ := io.ReadAll(r.Body)
	r.Body.Close()
	if r.StatusCode != http.StatusOK || !bytes.Equal(gotBody, pdfBytes) || !strings.HasPrefix(r.Header.Get("Content-Disposition"), "inline;") {
		t.Fatalf("inline serve failed: status=%d cd=%q", r.StatusCode, r.Header.Get("Content-Disposition"))
	}

	reqDL, _ := http.NewRequest("GET", fmt.Sprintf("%s/api/certs/attachments/%d?download=1", srv.URL, attID), nil)
	reqDL.AddCookie(eng1Ck)
	reqDL.Header.Set("User-Agent", "Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0")
	r, _ = http.DefaultClient.Do(reqDL)
	r.Body.Close()
	if r.StatusCode != http.StatusOK || r.Header.Get("Content-Type") != "application/octet-stream" || !strings.HasPrefix(r.Header.Get("Content-Disposition"), "attachment;") {
		t.Fatalf("gecko android pdf download headers unexpected: status=%d ct=%q cd=%q", r.StatusCode, r.Header.Get("Content-Type"), r.Header.Get("Content-Disposition"))
	}

	// 6. Strict cross-user isolation (eng2 cannot view, upload, or delete eng1's cert attachment)
	r = doJSON(eng2Ck, "GET", fmt.Sprintf("/api/certs/attachments/%d", attID), "")
	r.Body.Close()
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for eng2 viewing eng1 cert attachment, got %d", r.StatusCode)
	}
	r = upload(eng2Ck, certID, "intruder.pdf", pdfBytes)
	r.Body.Close()
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for eng2 uploading to eng1 cert, got %d", r.StatusCode)
	}
	r = doJSON(eng2Ck, "DELETE", fmt.Sprintf("/api/certs/attachments/%d", attID), "")
	r.Body.Close()
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for eng2 deleting eng1 cert attachment, got %d", r.StatusCode)
	}

	// 7. Demo user cannot upload attachments (403)
	r = doJSON(demoCk, "POST", "/api/certs", `{"category":"TRAINING","name":"Demo HF","expiry_date":"`+exp+`"}`)
	var demoCert struct {
		Cert certs.Cert `json:"cert"`
	}
	_ = json.NewDecoder(r.Body).Decode(&demoCert)
	r.Body.Close()
	r = upload(demoCk, demoCert.Cert.ID, "demo.pdf", pdfBytes)
	r.Body.Close()
	if r.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for demo uploading cert attachment, got %d", r.StatusCode)
	}

	// 8. PruneOrphanFiles preserves valid cert attachment while deleting true orphan
	orphanPath := filepath.Join(attDir, "stale_orphan.pdf")
	_ = os.WriteFile(orphanPath, pdfBytes, 0o640)
	attach.PruneOrphanFiles(conn, attDir)
	if _, err := os.Stat(orphanPath); !os.IsNotExist(err) {
		t.Fatalf("expected stale orphan to be pruned")
	}
	diskNow, _ := os.ReadDir(attDir)
	if len(diskNow) != 1 {
		t.Fatalf("expected valid cert attachment to survive PruneOrphanFiles, got %d files", len(diskNow))
	}

	// 9. Deleting parent cert removes both DB row and physical file from disk
	r = doJSON(eng1Ck, "DELETE", fmt.Sprintf("/api/certs/%d", certID), "")
	r.Body.Close()
	if r.StatusCode != http.StatusOK {
		t.Fatalf("delete cert status=%d", r.StatusCode)
	}
	diskAfter, _ := os.ReadDir(attDir)
	if len(diskAfter) != 0 {
		t.Fatalf("expected 0 files on disk after deleting parent cert, got %d", len(diskAfter))
	}
}
