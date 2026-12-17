package notes_test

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

	"avledger/internal/auth"
	"avledger/internal/db"
	"avledger/internal/notes"
)

// Minimal valid 1x1 PNG file bytes
var samplePNG = []byte{
	0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
	0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
	0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
	0xDE, 0x00, 0x00, 0x00, 0x0C, 0x49, 0x44, 0x41,
	0x54, 0x08, 0xD7, 0x63, 0xF8, 0xCF, 0xC0, 0x00,
	0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xDD, 0x8D,
	0xB0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E,
	0x44, 0xAE, 0x42, 0x60, 0x82,
}

var samplePDF = []byte("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n")

func loginAs(t *testing.T, srvURL, username, password string) *http.Cookie {
	t.Helper()
	resp, err := http.Post(srvURL+"/api/auth/login", "application/json",
		strings.NewReader(fmt.Sprintf(`{"username":%q,"password":%q}`, username, password)))
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("login %s failed: err=%v resp=%v", username, err, resp)
	}
	defer resp.Body.Close()
	for _, c := range resp.Cookies() {
		if c.Name == auth.SessionCookieName {
			return c
		}
	}
	t.Fatalf("missing session cookie for %s", username)
	return nil
}

func uploadMultipart(t *testing.T, srvURL, path string, ck *http.Cookie, filename string, data []byte) *http.Response {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, err := mw.CreateFormFile("file", filename)
	if err != nil {
		t.Fatalf("CreateFormFile: %v", err)
	}
	_, _ = fw.Write(data)
	_ = mw.Close()

	req, err := http.NewRequest(http.MethodPost, srvURL+path, &buf)
	if err != nil {
		t.Fatalf("NewRequest: %v", err)
	}
	req.AddCookie(ck)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("Do upload: %v", err)
	}
	return resp
}

func TestNoteAttachmentsUploadSecurityAndCleanup(t *testing.T) {
	tmp := t.TempDir()
	conn, err := db.Open(filepath.Join(tmp, "att_test.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	defer conn.Close()

	attDir := filepath.Join(tmp, "attachments")
	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin123")
	notesSvc := notes.NewService(conn, authSvc)
	notesSvc.AttachmentsDir = attDir
	notesSvc.MaxAttachmentBytes = 64 * 1024 // 64 KB cap for fast oversized test

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	notesSvc.RegisterRoutes(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()

	adminCk := loginAs(t, srv.URL, "admin", "admin123")

	// Create regular user + demo user
	for _, body := range []string{
		`{"username":"tech1","password":"pass123","full_name":"Tech One"}`,
		`{"username":"demo","password":"pass123","full_name":"Demo User"}`,
	} {
		req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/admin/users", strings.NewReader(body))
		req.AddCookie(adminCk)
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil || resp.StatusCode != http.StatusCreated {
			t.Fatalf("create user failed: err=%v resp=%v", err, resp)
		}
		resp.Body.Close()
	}

	tech1Ck := loginAs(t, srv.URL, "tech1", "pass123")
	demoCk := loginAs(t, srv.URL, "demo", "pass123")

	createNote := func(ck *http.Cookie, title string) int64 {
		req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/notes",
			strings.NewReader(fmt.Sprintf(`{"kind":"NOTE","title":%q,"body":"test"}`, title)))
		req.AddCookie(ck)
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil || resp.StatusCode != http.StatusCreated {
			t.Fatalf("create note failed: err=%v resp=%v", err, resp)
		}
		defer resp.Body.Close()
		var out struct {
			Note notes.Note `json:"note"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&out)
		return out.Note.ID
	}

	adminNoteID := createNote(adminCk, "Wheel Torque & Schematic")
	demoNoteID := createNote(demoCk, "Demo Note")

	// 1. Demo user MUST be blocked from uploading attachments (403)
	rDemo := uploadMultipart(t, srv.URL, fmt.Sprintf("/api/notes/%d/attachments", demoNoteID), demoCk, "photo.png", samplePNG)
	rDemo.Body.Close()
	if rDemo.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for demo upload, got %d", rDemo.StatusCode)
	}

	// 2. Reject SVG disguised as .png (415 Unsupported Media Type)
	svgPayload := []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`)
	rSVG := uploadMultipart(t, srv.URL, fmt.Sprintf("/api/notes/%d/attachments", adminNoteID), adminCk, "evil.png", svgPayload)
	rSVG.Body.Close()
	if rSVG.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for SVG payload, got %d", rSVG.StatusCode)
	}

	// 3. Reject oversized file (> 64 KB test limit) -> 413
	bigPDF := append(append([]byte{}, samplePDF...), bytes.Repeat([]byte("A"), 70*1024)...)
	rBig := uploadMultipart(t, srv.URL, fmt.Sprintf("/api/notes/%d/attachments", adminNoteID), adminCk, "huge.pdf", bigPDF)
	rBig.Body.Close()
	if rBig.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 for oversized upload, got %d", rBig.StatusCode)
	}

	// 4. Upload valid PNG + valid PDF to admin's note
	rPNG := uploadMultipart(t, srv.URL, fmt.Sprintf("/api/notes/%d/attachments", adminNoteID), adminCk, "pinout.png", samplePNG)
	if rPNG.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for PNG upload, got %d", rPNG.StatusCode)
	}
	var pngRes struct {
		Attachment notes.Attachment `json:"attachment"`
	}
	_ = json.NewDecoder(rPNG.Body).Decode(&pngRes)
	rPNG.Body.Close()
	if pngRes.Attachment.ID <= 0 || !pngRes.Attachment.IsImage || pngRes.Attachment.MimeType != "image/png" {
		t.Fatalf("unexpected PNG attachment: %+v", pngRes.Attachment)
	}

	rPDF := uploadMultipart(t, srv.URL, fmt.Sprintf("/api/notes/%d/attachments", adminNoteID), adminCk, "AMM 32-41 è.pdf", samplePDF)
	if rPDF.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for PDF upload, got %d", rPDF.StatusCode)
	}
	var pdfRes struct {
		Attachment notes.Attachment `json:"attachment"`
	}
	_ = json.NewDecoder(rPDF.Body).Decode(&pdfRes)
	rPDF.Body.Close()
	if pdfRes.Attachment.ID <= 0 || pdfRes.Attachment.IsImage || pdfRes.Attachment.MimeType != "application/pdf" {
		t.Fatalf("unexpected PDF attachment: %+v", pdfRes.Attachment)
	}

	// 5. Another user CANNOT read admin's personal attachment (403)
	reqOther, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("%s/api/notes/attachments/%d", srv.URL, pngRes.Attachment.ID), nil)
	reqOther.AddCookie(tech1Ck)
	respOther, err := http.DefaultClient.Do(reqOther)
	if err != nil {
		t.Fatalf("get other: %v", err)
	}
	respOther.Body.Close()
	if respOther.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for unauthorized user reading personal attachment, got %d", respOther.StatusCode)
	}

	// 6. Owner CAN read PDF inline with viewer-compatible CSP & security headers
	reqOwner, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("%s/api/notes/attachments/%d", srv.URL, pdfRes.Attachment.ID), nil)
	reqOwner.AddCookie(adminCk)
	respOwner, err := http.DefaultClient.Do(reqOwner)
	if err != nil {
		t.Fatalf("get owner pdf: %v", err)
	}
	respOwner.Body.Close()
	if respOwner.StatusCode != http.StatusOK || respOwner.Header.Get("Content-Type") != "application/pdf" || respOwner.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("unexpected owner pdf response: status=%d ct=%q nosniff=%q", respOwner.StatusCode, respOwner.Header.Get("Content-Type"), respOwner.Header.Get("X-Content-Type-Options"))
	}
	if !strings.HasPrefix(respOwner.Header.Get("Content-Disposition"), "inline;") || !strings.Contains(respOwner.Header.Get("Content-Security-Policy"), "object-src 'self'") {
		t.Fatalf("unexpected inline headers: cd=%q csp=%q", respOwner.Header.Get("Content-Disposition"), respOwner.Header.Get("Content-Security-Policy"))
	}

	// 6b. Owner CAN download PDF & photo with ?download=1 (RFC 5987 filename*, no-store, exact bytes)
	reqDl, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("%s/api/notes/attachments/%d?download=1", srv.URL, pdfRes.Attachment.ID), nil)
	reqDl.AddCookie(adminCk)
	respDl, err := http.DefaultClient.Do(reqDl)
	if err != nil {
		t.Fatalf("download owner pdf: %v", err)
	}
	dlBytes, _ := io.ReadAll(respDl.Body)
	respDl.Body.Close()
	cd := respDl.Header.Get("Content-Disposition")
	if respDl.StatusCode != http.StatusOK || !bytes.Equal(dlBytes, samplePDF) {
		t.Fatalf("download pdf failed: status=%d len=%d", respDl.StatusCode, len(dlBytes))
	}
	if !strings.HasPrefix(cd, "attachment;") || !strings.Contains(cd, "filename*=UTF-8''AMM%2032-41%20%C3%A8.pdf") {
		t.Fatalf("unexpected download Content-Disposition: %q", cd)
	}
	if !strings.Contains(respDl.Header.Get("Cache-Control"), "no-store") {
		t.Fatalf("expected no-store Cache-Control on download, got %q", respDl.Header.Get("Cache-Control"))
	}
	if respDl.Header.Get("Content-Type") != "application/pdf" {
		t.Fatalf("expected application/pdf for default UA download, got %q", respDl.Header.Get("Content-Type"))
	}

	// 6c. Firefox Android downloading a PDF receives application/octet-stream (bypasses broken GeckoView PWA PDF interception)
	const ffAndroidUA = "Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0"
	reqFFDl, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("%s/api/notes/attachments/%d?download=1", srv.URL, pdfRes.Attachment.ID), nil)
	reqFFDl.AddCookie(adminCk)
	reqFFDl.Header.Set("User-Agent", ffAndroidUA)
	respFFDl, err := http.DefaultClient.Do(reqFFDl)
	if err != nil {
		t.Fatalf("ff android download pdf: %v", err)
	}
	respFFDl.Body.Close()
	if respFFDl.StatusCode != http.StatusOK || respFFDl.Header.Get("Content-Type") != "application/octet-stream" || respFFDl.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("unexpected Firefox Android PDF download headers: status=%d ct=%q nosniff=%q", respFFDl.StatusCode, respFFDl.Header.Get("Content-Type"), respFFDl.Header.Get("X-Content-Type-Options"))
	}

	// 6d. Firefox Android inline preview & image downloads keep their exact MIME types
	reqFFInline, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("%s/api/notes/attachments/%d", srv.URL, pdfRes.Attachment.ID), nil)
	reqFFInline.AddCookie(adminCk)
	reqFFInline.Header.Set("User-Agent", ffAndroidUA)
	respFFInline, err := http.DefaultClient.Do(reqFFInline)
	if err != nil {
		t.Fatalf("ff android inline pdf: %v", err)
	}
	respFFInline.Body.Close()
	if respFFInline.Header.Get("Content-Type") != "application/pdf" {
		t.Fatalf("expected application/pdf for Firefox Android inline preview, got %q", respFFInline.Header.Get("Content-Type"))
	}
	reqFFPNG, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("%s/api/notes/attachments/%d?download=1", srv.URL, pngRes.Attachment.ID), nil)
	reqFFPNG.AddCookie(adminCk)
	reqFFPNG.Header.Set("User-Agent", ffAndroidUA)
	respFFPNG, err := http.DefaultClient.Do(reqFFPNG)
	if err != nil {
		t.Fatalf("ff android png download: %v", err)
	}
	respFFPNG.Body.Close()
	if respFFPNG.Header.Get("Content-Type") != "image/png" {
		t.Fatalf("expected image/png for Firefox Android PNG download, got %q", respFFPNG.Header.Get("Content-Type"))
	}

	// 7. GET /api/notes returns both attachments + capability flags
	reqList, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/notes", nil)
	reqList.AddCookie(adminCk)
	respList, err := http.DefaultClient.Do(reqList)
	if err != nil {
		t.Fatalf("list notes: %v", err)
	}
	var listOut struct {
		Notes                []notes.Note `json:"notes"`
		CanUploadAttachments bool         `json:"can_upload_attachments"`
	}
	_ = json.NewDecoder(respList.Body).Decode(&listOut)
	respList.Body.Close()
	if !listOut.CanUploadAttachments {
		t.Fatalf("expected can_upload_attachments=true for admin")
	}
	var foundNote *notes.Note
	for i := range listOut.Notes {
		if listOut.Notes[i].ID == adminNoteID {
			foundNote = &listOut.Notes[i]
		}
	}
	if foundNote == nil || len(foundNote.Attachments) != 2 {
		t.Fatalf("expected 2 attachments on note, got %+v", foundNote)
	}

	// 7b. GET /api/notes?q=<attachment_name> finds note by attachment filename (and enforces isolation)
	reqSearch, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/notes?q=pinout", nil)
	reqSearch.AddCookie(adminCk)
	respSearch, err := http.DefaultClient.Do(reqSearch)
	if err != nil {
		t.Fatalf("search notes by attachment: %v", err)
	}
	var searchOut struct {
		Notes []notes.Note `json:"notes"`
	}
	_ = json.NewDecoder(respSearch.Body).Decode(&searchOut)
	respSearch.Body.Close()
	if len(searchOut.Notes) != 1 || searchOut.Notes[0].ID != adminNoteID {
		t.Fatalf("expected note %d when searching by attachment 'pinout', got %+v", adminNoteID, searchOut.Notes)
	}

	reqSearchOther, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/notes?q=pinout", nil)
	reqSearchOther.AddCookie(tech1Ck)
	respSearchOther, _ := http.DefaultClient.Do(reqSearchOther)
	var searchOtherOut struct {
		Notes []notes.Note `json:"notes"`
	}
	_ = json.NewDecoder(respSearchOther.Body).Decode(&searchOtherOut)
	respSearchOther.Body.Close()
	if len(searchOtherOut.Notes) != 0 {
		t.Fatalf("expected 0 notes for unauthorized user searching 'pinout', got %+v", searchOtherOut.Notes)
	}

	// 8. Delete single attachment removes physical file (1 left on disk)
	reqDelAtt, _ := http.NewRequest(http.MethodDelete, fmt.Sprintf("%s/api/notes/attachments/%d", srv.URL, pngRes.Attachment.ID), nil)
	reqDelAtt.AddCookie(adminCk)
	respDelAtt, _ := http.DefaultClient.Do(reqDelAtt)
	respDelAtt.Body.Close()
	if respDelAtt.StatusCode != http.StatusOK {
		t.Fatalf("delete attachment failed: %d", respDelAtt.StatusCode)
	}
	entries, _ := os.ReadDir(attDir)
	if len(entries) != 1 {
		t.Fatalf("expected 1 file left on disk after deleting 1 attachment, got %d", len(entries))
	}

	// 9. PruneOrphanFiles cleans stale orphan while keeping valid PDF
	orphanPath := filepath.Join(attDir, "orphan_junk.jpg")
	_ = os.WriteFile(orphanPath, []byte("junk"), 0o640)
	notesSvc.PruneOrphanFiles()
	entries, _ = os.ReadDir(attDir)
	if len(entries) != 1 {
		t.Fatalf("expected PruneOrphanFiles to leave 1 valid file, got %d", len(entries))
	}

	// 10. Deleting note cleans up remaining physical attachment file (0 left on disk)
	reqDelNote, _ := http.NewRequest(http.MethodDelete, fmt.Sprintf("%s/api/notes/%d", srv.URL, adminNoteID), nil)
	reqDelNote.AddCookie(adminCk)
	respDelNote, _ := http.DefaultClient.Do(reqDelNote)
	respDelNote.Body.Close()
	if respDelNote.StatusCode != http.StatusOK {
		t.Fatalf("delete note failed: %d", respDelNote.StatusCode)
	}
	entries, _ = os.ReadDir(attDir)
	if len(entries) != 0 {
		t.Fatalf("expected 0 files left on disk after note delete, got %d", len(entries))
	}
}
