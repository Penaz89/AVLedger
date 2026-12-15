package auth_test

import (
	"archive/zip"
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
)

var migSamplePNG = []byte{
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

var migSamplePDF = []byte("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n")

func migLoginCookie(t *testing.T, srvURL, username, password string) *http.Cookie {
	t.Helper()
	body := fmt.Sprintf(`{"username":%q,"password":%q}`, username, password)
	resp, err := http.Post(srvURL+"/api/auth/login", "application/json", strings.NewReader(body))
	if err != nil {
		t.Fatalf("login %s: %v", username, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(resp.Body)
		t.Fatalf("login %s status=%d body=%s", username, resp.StatusCode, string(raw))
	}
	for _, c := range resp.Cookies() {
		if c.Name == auth.SessionCookieName {
			return c
		}
	}
	t.Fatalf("missing session cookie for %s", username)
	return nil
}

func postMultipartMigration(t *testing.T, url string, ck *http.Cookie, filename string, data []byte, fields map[string]string) *http.Response {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	for k, v := range fields {
		_ = mw.WriteField(k, v)
	}
	fw, err := mw.CreateFormFile("file", filename)
	if err != nil {
		t.Fatalf("CreateFormFile: %v", err)
	}
	_, _ = fw.Write(data)
	_ = mw.Close()

	req, _ := http.NewRequest(http.MethodPost, url, &buf)
	req.AddCookie(ck)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST %s: %v", url, err)
	}
	return resp
}

func TestPersonalMigrationRoundTripZipAndDedupe(t *testing.T) {
	// ── SERVER A (Source instance) ──
	tmpA := t.TempDir()
	connA, err := db.Open(filepath.Join(tmpA, "server_a.db"))
	if err != nil {
		t.Fatalf("open dbA: %v", err)
	}
	defer connA.Close()

	attDirA := filepath.Join(tmpA, "attachments")
	_ = os.MkdirAll(attDirA, 0o750)

	svcA := auth.NewService(connA, false)
	svcA.AppVersion = "3.5.0-src"
	svcA.AttachmentsDir = attDirA
	svcA.SeedAdmin("admin", "admin1234")

	muxA := http.NewServeMux()
	svcA.RegisterRoutes(muxA)
	srvA := httptest.NewServer(muxA)
	defer srvA.Close()

	// Create source engineer with rich dataset across all modules + linked notes + attachments
	adminA := migLoginCookie(t, srvA.URL, "admin", "admin1234")
	var uidA int64
	{
		req, _ := http.NewRequest(http.MethodPost, srvA.URL+"/api/admin/users",
			strings.NewReader(`{"username":"eng_src","password":"password123","full_name":"Mario Rossi","licence_number":"IT.66.99999"}`))
		req.AddCookie(adminA)
		req.Header.Set("Content-Type", "application/json")
		resp, _ := http.DefaultClient.Do(req)
		var out struct {
			ID int64 `json:"id"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&out)
		resp.Body.Close()
		uidA = out.ID
	}
	_, _ = connA.Exec(`UPDATE users SET organization = 'IT.145.SRC', default_aircraft = 'A320 (CFM56)', default_category = 'B1.1', default_job_type = 'Line' WHERE id = ?`, uidA)
	_, _ = connA.Exec(`INSERT INTO user_aircraft (user_id, label, aircraft_model, engine_type) VALUES (?, 'A320 (CFM56)', 'A320', 'CFM56')`, uidA)
	_, _ = connA.Exec(`INSERT INTO user_assessors (user_id, label, full_name, auth_number) VALUES (?, 'Luca Bianchi - AUTH-1', 'Luca Bianchi', 'AUTH-1')`, uidA)
	_, _ = connA.Exec(`INSERT INTO logbook_entries (user_id, entry_date, aircraft_type, reg_marks, task_detail, category, job_type, ata, work_order, duration) VALUES (?, '2026-12-01', 'A320 (CFM56)', 'I-DEMO', 'MLG WHEEL CHANGE', 'B1.1', 'Line', '32', 'WO-42', 2.5)`, uidA)

	// Two linked notes: Note 1 (with PNG + PDF) and Note 2 linking to (note:note1ID)
	resN1, _ := connA.Exec(`INSERT INTO user_notes (user_id, kind, title, body, reference_code, ata) VALUES (?, 'REF', 'MLG Torque Ref', 'Torque values here', 'AMM 32-41-11', '32')`, uidA)
	note1ID, _ := resN1.LastInsertId()
	_, _ = connA.Exec(`INSERT INTO user_notes (user_id, kind, title, body, ata) VALUES (?, 'NOTE', 'Wheel Checklist', ?, '32')`, uidA, fmt.Sprintf("Check [MLG Ref](note:%d) before tightening.", note1ID))

	_ = os.WriteFile(filepath.Join(attDirA, "n1_aabb.png"), migSamplePNG, 0o640)
	_ = os.WriteFile(filepath.Join(attDirA, "n1_ccdd.pdf"), migSamplePDF, 0o640)
	_, _ = connA.Exec(`INSERT INTO note_attachments (note_id, user_id, orig_name, stored_name, mime_type, size_bytes) VALUES (?, ?, 'pinout.png', 'n1_aabb.png', 'image/png', ?)`, note1ID, uidA, len(migSamplePNG))
	_, _ = connA.Exec(`INSERT INTO note_attachments (note_id, user_id, orig_name, stored_name, mime_type, size_bytes) VALUES (?, ?, 'AMM32.pdf', 'n1_ccdd.pdf', 'application/pdf', ?)`, note1ID, uidA, len(migSamplePDF))

	_, _ = connA.Exec(`INSERT INTO user_certs (user_id, category, name, cert_number, expiry_date) VALUES (?, 'LICENCE', 'Part-66 AML', 'IT.66.99999', '2030-05-01')`, uidA)
	_, _ = connA.Exec(`INSERT INTO user_tools (user_id, category, name, serial_number, cal_due) VALUES (?, 'TORQUE', 'Stahlwille 730', 'SN-777', '2027-06-01')`, uidA)
	_, _ = connA.Exec(`INSERT INTO user_shift_types (user_id, code, name, category, hours) VALUES (?, 'D', 'Day Shift', 'WORK', 11)`, uidA)
	_, _ = connA.Exec(`INSERT INTO user_roster_days (user_id, shift_date, slot, shift_code, shift_name, category, hours) VALUES (?, '2026-12-10', 0, 'D', 'Day Shift', 'WORK', 11)`, uidA)

	// Export ZIP migration bundle from Server A
	engACk := migLoginCookie(t, srvA.URL, "eng_src", "password123")
	reqExp, _ := http.NewRequest(http.MethodGet, srvA.URL+"/api/auth/export/bundle", nil)
	reqExp.AddCookie(engACk)
	respExp, err := http.DefaultClient.Do(reqExp)
	if err != nil || respExp.StatusCode != http.StatusOK {
		t.Fatalf("export bundle failed: err=%v resp=%v", err, respExp)
	}
	zipBytes, _ := io.ReadAll(respExp.Body)
	respExp.Body.Close()

	// Verify ZIP structure directly
	zr, err := zip.NewReader(bytes.NewReader(zipBytes), int64(len(zipBytes)))
	if err != nil {
		t.Fatalf("invalid exported zip: %v", err)
	}
	if len(zr.File) != 3 { // avledger_export.json + 2 attachments
		t.Fatalf("expected 3 files in migration zip, got %d", len(zr.File))
	}

	// ── SERVER B (Brand-new target homelab instance) ──
	tmpB := t.TempDir()
	connB, err := db.Open(filepath.Join(tmpB, "server_b.db"))
	if err != nil {
		t.Fatalf("open dbB: %v", err)
	}
	defer connB.Close()

	attDirB := filepath.Join(tmpB, "attachments")
	svcB := auth.NewService(connB, false)
	svcB.AppVersion = "3.5.0-dst"
	svcB.AttachmentsDir = attDirB
	svcB.SeedAdmin("admin", "admin1234")

	muxB := http.NewServeMux()
	svcB.RegisterRoutes(muxB)
	srvB := httptest.NewServer(muxB)
	defer srvB.Close()

	adminB := migLoginCookie(t, srvB.URL, "admin", "admin1234")
	var uidB int64
	for _, body := range []string{
		`{"username":"eng_dst","password":"password123"}`,
		`{"username":"demo","password":"password123"}`,
	} {
		req, _ := http.NewRequest(http.MethodPost, srvB.URL+"/api/admin/users", strings.NewReader(body))
		req.AddCookie(adminB)
		req.Header.Set("Content-Type", "application/json")
		resp, _ := http.DefaultClient.Do(req)
		var out struct {
			ID int64 `json:"id"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&out)
		resp.Body.Close()
		if strings.Contains(body, "eng_dst") {
			uidB = out.ID
		}
	}
	// Insert a dummy note first on Server B so auto-increment IDs intentionally differ from Server A!
	_, _ = connB.Exec(`INSERT INTO user_notes (user_id, kind, title, body) VALUES (?, 'NOTE', 'Pre-existing note', 'Already here')`, uidB)

	engBCk := migLoginCookie(t, srvB.URL, "eng_dst", "password123")
	demoBCk := migLoginCookie(t, srvB.URL, "demo", "password123")

	// 1. Demo user MUST be blocked (403)
	rDemo := postMultipartMigration(t, srvB.URL+"/api/auth/import", demoBCk, "mig.zip", zipBytes, map[string]string{"mode": "merge"})
	rDemo.Body.Close()
	if rDemo.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for demo import, got %d", rDemo.StatusCode)
	}

	// 2. Dry-run preview on Server B
	rPrev := postMultipartMigration(t, srvB.URL+"/api/auth/import/preview", engBCk, "mig.zip", zipBytes, nil)
	if rPrev.StatusCode != http.StatusOK {
		t.Fatalf("preview failed: %d", rPrev.StatusCode)
	}
	var prevOut struct {
		Format             string         `json:"format"`
		BundledAttachments int            `json:"bundled_attachments"`
		Counts             map[string]int `json:"counts"`
	}
	_ = json.NewDecoder(rPrev.Body).Decode(&prevOut)
	rPrev.Body.Close()
	if prevOut.Format != "zip" || prevOut.BundledAttachments != 2 || prevOut.Counts["logbook_entries"] != 1 {
		t.Fatalf("unexpected preview: %+v", prevOut)
	}

	// 3. Import ZIP in merge mode on Server B
	rImp := postMultipartMigration(t, srvB.URL+"/api/auth/import", engBCk, "mig.zip", zipBytes, map[string]string{
		"mode":            "merge",
		"restore_profile": "1",
	})
	if rImp.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(rImp.Body)
		rImp.Body.Close()
		t.Fatalf("import failed: %d %s", rImp.StatusCode, string(raw))
	}
	var impOut struct {
		Imported map[string]int `json:"imported"`
		Skipped  map[string]int `json:"skipped"`
		User     *auth.User     `json:"user"`
	}
	_ = json.NewDecoder(rImp.Body).Decode(&impOut)
	rImp.Body.Close()

	if impOut.Imported["logbook_entries"] != 1 || impOut.Imported["notes"] != 2 || impOut.Skipped["notes"] != 1 || impOut.Imported["note_attachments"] != 2 ||
		impOut.Imported["certs"] != 1 || impOut.Imported["tooling"] != 1 || impOut.Imported["roster_days"] != 1 {
		t.Fatalf("unexpected imported counts: %+v (skipped=%+v)", impOut.Imported, impOut.Skipped)
	}
	if impOut.User == nil || impOut.User.FullName != "Mario Rossi" || impOut.User.LicenceNumber != "IT.66.99999" {
		t.Fatalf("expected profile restored, got %+v", impOut.User)
	}

	// Verify physical attachments restored on Server B disk
	diskEntries, _ := os.ReadDir(attDirB)
	if len(diskEntries) != 2 {
		t.Fatalf("expected 2 restored attachment files on Server B disk, got %d", len(diskEntries))
	}

	// Verify inter-note hyperlink remapped from old note1ID to Server B's new MLG Torque Ref ID!
	var newRefID int64
	var checklistBody string
	_ = connB.QueryRow(`SELECT id FROM user_notes WHERE user_id = ? AND title = 'MLG Torque Ref'`, uidB).Scan(&newRefID)
	_ = connB.QueryRow(`SELECT body FROM user_notes WHERE user_id = ? AND title = 'Wheel Checklist'`, uidB).Scan(&checklistBody)
	expectedLink := fmt.Sprintf("(note:%d)", newRefID)
	if newRefID == note1ID || !strings.Contains(checklistBody, expectedLink) {
		t.Fatalf("expected remapped note link %s (old=%d), got body=%q", expectedLink, note1ID, checklistBody)
	}

	// 4. Re-importing same ZIP in merge mode skips ALL duplicates (idempotent!)
	rImp2 := postMultipartMigration(t, srvB.URL+"/api/auth/import", engBCk, "mig.zip", zipBytes, map[string]string{
		"mode":            "merge",
		"restore_profile": "0",
	})
	var impOut2 struct {
		Imported map[string]int `json:"imported"`
		Skipped  map[string]int `json:"skipped"`
	}
	_ = json.NewDecoder(rImp2.Body).Decode(&impOut2)
	rImp2.Body.Close()
	if impOut2.Imported["logbook_entries"] != 0 || impOut2.Imported["notes"] != 0 || impOut2.Imported["note_attachments"] != 0 ||
		impOut2.Imported["certs"] != 0 || impOut2.Imported["tooling"] != 0 || impOut2.Imported["roster_days"] != 0 {
		t.Fatalf("expected 0 duplicates imported on second merge, got %+v", impOut2.Imported)
	}

	// 5. Replace mode wipes personal pre-existing records and re-imports cleanly from ZIP
	rRep := postMultipartMigration(t, srvB.URL+"/api/auth/import", engBCk, "mig.zip", zipBytes, map[string]string{
		"mode":            "replace",
		"restore_profile": "0",
	})
	if rRep.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(rRep.Body)
		rRep.Body.Close()
		t.Fatalf("replace import failed: %d %s", rRep.StatusCode, string(raw))
	}
	var repOut struct {
		Imported map[string]int `json:"imported"`
	}
	_ = json.NewDecoder(rRep.Body).Decode(&repOut)
	rRep.Body.Close()
	if repOut.Imported["notes"] != 3 || repOut.Imported["note_attachments"] != 2 || repOut.Imported["logbook_entries"] != 1 {
		t.Fatalf("unexpected replace counts: %+v", repOut.Imported)
	}
	var totalNotesAfterReplace int
	_ = connB.QueryRow(`SELECT COUNT(*) FROM user_notes WHERE user_id = ? AND org_id IS NULL`, uidB).Scan(&totalNotesAfterReplace)
	if totalNotesAfterReplace != 3 {
		t.Fatalf("expected pre-existing note wiped in replace mode (total=3 from archive), got %d", totalNotesAfterReplace)
	}
	var preExistLeft int
	_ = connB.QueryRow(`SELECT COUNT(*) FROM user_notes WHERE user_id = ? AND title = 'Pre-existing note'`, uidB).Scan(&preExistLeft)
	if preExistLeft != 0 {
		t.Fatalf("expected pre-existing note deleted in replace mode, still found %d", preExistLeft)
	}

	// 6. Plain .json export preview + import also works seamlessly
	reqJSON, _ := http.NewRequest(http.MethodGet, srvA.URL+"/api/auth/export/json", nil)
	reqJSON.AddCookie(engACk)
	respJSON, err := http.DefaultClient.Do(reqJSON)
	if err != nil || respJSON.StatusCode != http.StatusOK {
		t.Fatalf("export json failed: err=%v resp=%v", err, respJSON)
	}
	jsonBytes, _ := io.ReadAll(respJSON.Body)
	respJSON.Body.Close()

	rPrevJSON := postMultipartMigration(t, srvB.URL+"/api/auth/import/preview", engBCk, "backup.json", jsonBytes, nil)
	if rPrevJSON.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(rPrevJSON.Body)
		rPrevJSON.Body.Close()
		t.Fatalf("json preview failed: %d %s", rPrevJSON.StatusCode, string(raw))
	}
	var prevJSON struct {
		Format             string `json:"format"`
		BundledAttachments int    `json:"bundled_attachments"`
	}
	_ = json.NewDecoder(rPrevJSON.Body).Decode(&prevJSON)
	rPrevJSON.Body.Close()
	if prevJSON.Format != "json" || prevJSON.BundledAttachments != 0 {
		t.Fatalf("unexpected json preview: %+v", prevJSON)
	}
}
