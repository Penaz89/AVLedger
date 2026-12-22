package attach_test

import (
	"bytes"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"avledger/internal/attach"
	"avledger/internal/db"
)

func TestDetectAllowedMime(t *testing.T) {
	tests := []struct {
		name     string
		data     []byte
		wantMime string
		wantExt  string
		wantOK   bool
	}{
		{"pdf", []byte("%PDF-1.4\n%%EOF"), "application/pdf", ".pdf", true},
		{"png", []byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0}, "image/png", ".png", true},
		{"jpeg", []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 'J', 'F', 'I', 'F', 0x00}, "image/jpeg", ".jpg", true},
		{"webp", []byte("RIFF\x24\x00\x00\x00WEBPVP8 "), "image/webp", ".webp", true},
		{"svg_blocked", []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`), "", "", false},
		{"html_blocked", []byte(`<!doctype html><script>alert(1)</script>`), "", "", false},
		{"plain_blocked", []byte("plain text"), "", "", false},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			mime, ext, ok := attach.DetectAllowedMime(tc.data)
			if ok != tc.wantOK || mime != tc.wantMime || ext != tc.wantExt {
				t.Fatalf("DetectAllowedMime(%s) = (%q, %q, %v), want (%q, %q, %v)",
					tc.name, mime, ext, ok, tc.wantMime, tc.wantExt, tc.wantOK)
			}
		})
	}
}

func TestSanitizeAndContentDisposition(t *testing.T) {
	if got := attach.SanitizeOrigFilename(`..\..\evil"name;1.pdf`, ".pdf"); got != "evilname1.pdf" {
		t.Fatalf("unexpected sanitized name: %q", got)
	}
	if got := attach.SanitizeOrigFilename("...", ".png"); got != "..." {
		t.Fatalf("unexpected dot name: %q", got)
	}
	if got := attach.SanitizeOrigFilename("../..", ".pdf"); got != "attachment.pdf" {
		t.Fatalf("expected fallback name for traversal, got %q", got)
	}

	cd := attach.FormatContentDisposition("attachment", "AMM 32-41 è.pdf", ".pdf")
	if !strings.HasPrefix(cd, `attachment; filename="AMM 32-41 _.pdf"; filename*=UTF-8''AMM%2032-41%20%C3%A8.pdf`) {
		t.Fatalf("unexpected Content-Disposition: %q", cd)
	}
}

func TestSaveServeAndPruneAttachments(t *testing.T) {
	tmp := t.TempDir()
	attDir := filepath.Join(tmp, "attachments")
	conn, err := db.Open(filepath.Join(tmp, "test.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	defer conn.Close()

	// Build multipart request with PDF payload
	pdfBytes := []byte("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n")
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, _ := mw.CreateFormFile("file", "cal_cert_01.pdf")
	_, _ = fw.Write(pdfBytes)
	_ = mw.Close()

	req := httptest.NewRequest(http.MethodPost, "/upload", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()

	up, status, errMsg := attach.SaveUploadedFile(rec, req, attDir, "t7", 1024*1024)
	if errMsg != "" || status != 0 {
		t.Fatalf("SaveUploadedFile failed: status=%d err=%s", status, errMsg)
	}
	if !strings.HasPrefix(up.StoredName, "t7_") || !strings.HasSuffix(up.StoredName, ".pdf") || up.MimeType != "application/pdf" {
		t.Fatalf("unexpected UploadedFile: %+v", up)
	}

	// Serve inline
	reqInline := httptest.NewRequest(http.MethodGet, "/att/1", nil)
	recInline := httptest.NewRecorder()
	if st, msg := attach.ServeStoredFile(recInline, reqInline, attDir, up.StoredName, up.OrigName, up.MimeType); msg != "" || st != 0 {
		t.Fatalf("ServeStoredFile inline failed: %d %s", st, msg)
	}
	if recInline.Header().Get("Content-Type") != "application/pdf" || !strings.HasPrefix(recInline.Header().Get("Content-Disposition"), "inline;") {
		t.Fatalf("unexpected inline headers: ct=%q cd=%q", recInline.Header().Get("Content-Type"), recInline.Header().Get("Content-Disposition"))
	}

	// Serve download on Firefox Android -> application/octet-stream workaround
	reqFF := httptest.NewRequest(http.MethodGet, "/att/1?download=1", nil)
	reqFF.Header.Set("User-Agent", "Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0")
	recFF := httptest.NewRecorder()
	if st, msg := attach.ServeStoredFile(recFF, reqFF, attDir, up.StoredName, up.OrigName, up.MimeType); msg != "" || st != 0 {
		t.Fatalf("ServeStoredFile download failed: %d %s", st, msg)
	}
	if recFF.Header().Get("Content-Type") != "application/octet-stream" || !strings.HasPrefix(recFF.Header().Get("Content-Disposition"), "attachment;") {
		t.Fatalf("unexpected Firefox Android download headers: ct=%q cd=%q", recFF.Header().Get("Content-Type"), recFF.Header().Get("Content-Disposition"))
	}

	// Traversal rejection
	recTrav := httptest.NewRecorder()
	if st, _ := attach.ServeStoredFile(recTrav, reqInline, attDir, "../secret.db", "secret.db", "application/pdf"); st != http.StatusBadRequest {
		t.Fatalf("expected 400 for path traversal storedName, got %d", st)
	}

	// PruneOrphanFiles removes unreferenced file + stale .tmp, preserves fresh .tmp
	freshTmp := filepath.Join(attDir, "fresh.tmp")
	staleTmp := filepath.Join(attDir, "stale.tmp")
	_ = os.WriteFile(freshTmp, []byte("wip"), 0o640)
	_ = os.WriteFile(staleTmp, []byte("old"), 0o640)
	oldTime := time.Now().Add(-15 * time.Minute)
	_ = os.Chtimes(staleTmp, oldTime, oldTime)

	attach.PruneOrphanFiles(conn, attDir)

	if _, err := os.Stat(up.FinalPath); !os.IsNotExist(err) {
		t.Fatalf("expected unreferenced file %s to be pruned", up.FinalPath)
	}
	if _, err := os.Stat(staleTmp); !os.IsNotExist(err) {
		t.Fatalf("expected stale .tmp file to be pruned")
	}
	if _, err := os.Stat(freshTmp); err != nil {
		t.Fatalf("expected fresh .tmp file to be preserved: %v", err)
	}
}
