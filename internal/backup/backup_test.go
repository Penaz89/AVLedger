package backup

import (
	"archive/zip"
	"bytes"
	"database/sql"
	"encoding/json"
	"io"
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
)

func TestSnapshotAndPrune(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "avledger.db")
	backupDir := filepath.Join(tmp, "backups")

	conn, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin")

	svc := NewService(conn, authSvc, Options{
		DBPath:        dbPath,
		BackupDir:     backupDir,
		IntervalHours: 24,
		RetentionDays: 7,
	})

	// 1. Create a manual snapshot and verify it is a valid SQLite DB with our admin user
	info, err := svc.CreateSnapshot("manual")
	if err != nil {
		t.Fatalf("CreateSnapshot manual: %v", err)
	}
	if info.Kind != "manual" || info.SizeBytes <= 0 {
		t.Fatalf("unexpected backup info: %+v", info)
	}

	snapPath := filepath.Join(backupDir, info.Name)
	snapDB, err := sql.Open("sqlite", snapPath)
	if err != nil {
		t.Fatalf("open snapshot db: %v", err)
	}
	defer snapDB.Close()

	var userCount int
	if err := snapDB.QueryRow("SELECT COUNT(*) FROM users WHERE username = 'admin'").Scan(&userCount); err != nil {
		t.Fatalf("query snapshot users: %v", err)
	}
	if userCount != 1 {
		t.Fatalf("expected 1 admin user in snapshot, got %d", userCount)
	}

	// 2. Create 2 fake old auto backups and 1 fresh auto backup -> prune should remove only old ones
	old1 := filepath.Join(backupDir, "avledger_auto_2025-01-01_030000.db")
	old2 := filepath.Join(backupDir, "avledger_auto_2025-01-02_030000.db")
	if err := os.WriteFile(old1, []byte("old1"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(old2, []byte("old2"), 0o644); err != nil {
		t.Fatal(err)
	}
	oldTime := time.Now().AddDate(0, 0, -20)
	_ = os.Chtimes(old1, oldTime, oldTime)
	_ = os.Chtimes(old2, oldTime, oldTime)

	if _, err := svc.CreateSnapshot("auto"); err != nil {
		t.Fatalf("CreateSnapshot auto: %v", err)
	}

	pruned := svc.PruneOldAutoBackups()
	if pruned != 2 {
		t.Fatalf("expected 2 old auto backups pruned, got %d", pruned)
	}

	list, err := svc.ListBackups()
	if err != nil {
		t.Fatalf("ListBackups: %v", err)
	}
	if len(list) != 2 {
		t.Fatalf("expected 2 backups remaining (1 manual + 1 auto), got %d", len(list))
	}
}

func TestRestoreFromFileAndRejectCorrupt(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "avledger.db")
	backupDir := filepath.Join(tmp, "backups")

	conn, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin")

	// Insert a logbook entry and take a snapshot
	if _, err := conn.Exec(`
		INSERT INTO logbook_entries (user_id, entry_date, aircraft_type, reg_marks, task_detail, category, job_type, ata)
		VALUES (1, '2026-12-05', 'Airbus A320-200 (CFM56-5B)', 'I-TEST', 'ORIGINAL TASK BEFORE DELETE', 'B1.1', 'Line', '32')`); err != nil {
		t.Fatalf("insert entry: %v", err)
	}

	svc := NewService(conn, authSvc, Options{
		DBPath:        dbPath,
		BackupDir:     backupDir,
		IntervalHours: 24,
		RetentionDays: 7,
	})

	snap, err := svc.CreateSnapshot("manual")
	if err != nil {
		t.Fatalf("CreateSnapshot: %v", err)
	}

	// Delete the logbook entry to simulate accidental data loss
	if _, err := conn.Exec("DELETE FROM logbook_entries"); err != nil {
		t.Fatalf("delete entries: %v", err)
	}
	var cnt int
	_ = conn.QueryRow("SELECT COUNT(*) FROM logbook_entries").Scan(&cnt)
	if cnt != 0 {
		t.Fatalf("expected 0 entries after delete, got %d", cnt)
	}

	// Reject a corrupt / non-SQLite file cleanly
	badFile := filepath.Join(tmp, "corrupt.db")
	_ = os.WriteFile(badFile, []byte("not a sqlite file at all!"), 0o644)
	if _, _, err := svc.RestoreFromFile(t.Context(), badFile, ""); err == nil {
		t.Fatalf("expected error restoring corrupt file, got nil")
	}

	// Restore from valid snapshot
	snapPath := filepath.Join(backupDir, snap.Name)
	safety, tables, err := svc.RestoreFromFile(t.Context(), snapPath, "")
	if err != nil {
		t.Fatalf("RestoreFromFile failed: %v", err)
	}
	if safety.Kind != "pre_restore" || tables < 2 {
		t.Fatalf("unexpected restore result: safety=%+v tables=%d", safety, tables)
	}

	// Verify original entry is back!
	var detail string
	if err := conn.QueryRow("SELECT task_detail FROM logbook_entries LIMIT 1").Scan(&detail); err != nil {
		t.Fatalf("query restored entry: %v", err)
	}
	if detail != "ORIGINAL TASK BEFORE DELETE" {
		t.Fatalf("unexpected restored task_detail: %q", detail)
	}
}

func TestRestorePreservesAdminSessionAndReloadsModules(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "avledger.db")
	backupDir := filepath.Join(tmp, "backups")

	conn, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin")

	// Disable "roster" module in app_settings before taking snapshot
	if _, err := conn.Exec(`
		INSERT INTO app_settings (key, value) VALUES ('disabled_modules', '["roster"]')
		ON CONFLICT(key) DO UPDATE SET value = excluded.value`); err != nil {
		t.Fatalf("set disabled_modules: %v", err)
	}
	if authSvc.IsModuleAllowed("roster") {
		t.Fatalf("expected roster to be disabled before snapshot")
	}

	svc := NewService(conn, authSvc, Options{
		DBPath:        dbPath,
		BackupDir:     backupDir,
		IntervalHours: 24,
		RetentionDays: 7,
	})

	snap, err := svc.CreateSnapshot("manual")
	if err != nil {
		t.Fatalf("CreateSnapshot: %v", err)
	}

	// After snapshot: re-enable all modules and reload auth cache, plus create a brand new admin session
	if _, err := conn.Exec(`UPDATE app_settings SET value = '[]' WHERE key = 'disabled_modules'`); err != nil {
		t.Fatalf("clear disabled_modules: %v", err)
	}
	authSvc.ReloadInstanceModules()
	if !authSvc.IsModuleAllowed("roster") {
		t.Fatalf("expected roster to be allowed after clearing disabled_modules")
	}

	const keepToken = "admin-live-session-token-post-snapshot"
	nowUnix := time.Now().Unix()
	expUnix := time.Now().Add(24 * time.Hour).Unix()
	if _, err := conn.Exec(`
		INSERT INTO sessions (token, id, user_id, user_agent, ip_address, last_seen_at, expires_at, created_at)
		VALUES (?, 'sesspub1', 1, 'Mozilla/5.0 TestBrowser', '10.0.0.5', ?, ?, ?)`,
		keepToken, nowUnix, expUnix, nowUnix,
	); err != nil {
		t.Fatalf("insert admin session: %v", err)
	}

	// Restore snapshot while keeping the new admin session
	snapPath := filepath.Join(backupDir, snap.Name)
	if _, _, err := svc.RestoreFromFile(t.Context(), snapPath, keepToken); err != nil {
		t.Fatalf("RestoreFromFile: %v", err)
	}

	// 1. Admin session MUST still exist with full metadata preserved
	var gotID, gotUA, gotIP string
	var gotUserID, gotCreated int64
	if err := conn.QueryRow(`
		SELECT id, user_id, user_agent, ip_address, created_at
		FROM sessions WHERE token = ?`, keepToken,
	).Scan(&gotID, &gotUserID, &gotUA, &gotIP, &gotCreated); err != nil {
		t.Fatalf("kept admin session lost after restore: %v", err)
	}
	if gotID != "sesspub1" || gotUserID != 1 || gotUA != "Mozilla/5.0 TestBrowser" || gotIP != "10.0.0.5" || gotCreated != nowUnix {
		t.Fatalf("unexpected kept session metadata: id=%q uid=%d ua=%q ip=%q created=%d", gotID, gotUserID, gotUA, gotIP, gotCreated)
	}

	// 2. Auth in-memory module policy cache MUST be reloaded immediately from restored DB
	if authSvc.IsModuleAllowed("roster") {
		t.Fatalf("expected roster to be disabled immediately after restore without server restart")
	}
}

func TestFullBackupZipRoundTripAndSecurity(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "avledger.db")
	backupDir := filepath.Join(tmp, "backups")
	attDir := filepath.Join(tmp, "attachments")
	if err := os.MkdirAll(attDir, 0o750); err != nil {
		t.Fatalf("mkdir attDir: %v", err)
	}

	conn, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin123")

	svc := NewService(conn, authSvc, Options{
		DBPath:         dbPath,
		BackupDir:      backupDir,
		AttachmentsDir: attDir,
		AppVersion:     "4.5.1",
		IntervalHours:  24,
		RetentionDays:  7,
	})

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	svc.RegisterRoutes(mux)

	// Login as admin
	loginReq := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{"username":"admin","password":"admin123"}`))
	loginRec := httptest.NewRecorder()
	mux.ServeHTTP(loginRec, loginReq)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login failed: %d %s", loginRec.Code, loginRec.Body.String())
	}
	var adminCk *http.Cookie
	for _, c := range loginRec.Result().Cookies() {
		if c.Name == auth.SessionCookieName {
			adminCk = c
		}
	}
	if adminCk == nil {
		t.Fatalf("missing admin session cookie")
	}

	// Seed a note, cert, tool + 3 physical attachments + 1 unreferenced orphan file
	pdfBytes := []byte("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n")
	pngBytes := []byte{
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
	calPdfBytes := []byte("%PDF-1.4\n% calibration cert\n%%EOF\n")

	if _, err := conn.Exec(`INSERT INTO user_notes (id, user_id, kind, title, body) VALUES (10, 1, 'NOTE', 'Test Note', 'body')`); err != nil {
		t.Fatalf("insert note: %v", err)
	}
	if _, err := conn.Exec(`INSERT INTO note_attachments (note_id, user_id, orig_name, stored_name, mime_type, size_bytes) VALUES (10, 1, 'amm.pdf', 'n10_aaa.pdf', 'application/pdf', ?)`, len(pdfBytes)); err != nil {
		t.Fatalf("insert note_att: %v", err)
	}
	if _, err := conn.Exec(`INSERT INTO user_certs (id, user_id, category, name, expiry_date) VALUES (20, 1, 'AML', 'Part-66', '2029-01-01')`); err != nil {
		t.Fatalf("insert cert: %v", err)
	}
	if _, err := conn.Exec(`INSERT INTO cert_attachments (cert_id, user_id, orig_name, stored_name, mime_type, size_bytes) VALUES (20, 1, 'badge.png', 'c20_bbb.png', 'image/png', ?)`, len(pngBytes)); err != nil {
		t.Fatalf("insert cert_att: %v", err)
	}
	if _, err := conn.Exec(`INSERT INTO user_tools (id, user_id, category, name, cal_due) VALUES (30, 1, 'TORQUE', 'Wrench', '2028-06-01')`); err != nil {
		t.Fatalf("insert tool: %v", err)
	}
	if _, err := conn.Exec(`INSERT INTO tool_attachments (tool_id, user_id, orig_name, stored_name, mime_type, size_bytes) VALUES (30, 1, 'cal.pdf', 't30_ccc.pdf', 'application/pdf', ?)`, len(calPdfBytes)); err != nil {
		t.Fatalf("insert tool_att: %v", err)
	}

	_ = os.WriteFile(filepath.Join(attDir, "n10_aaa.pdf"), pdfBytes, 0o640)
	_ = os.WriteFile(filepath.Join(attDir, "c20_bbb.png"), pngBytes, 0o640)
	_ = os.WriteFile(filepath.Join(attDir, "t30_ccc.pdf"), calPdfBytes, 0o640)
	_ = os.WriteFile(filepath.Join(attDir, "orphan_should_skip.pdf"), pdfBytes, 0o640)

	// 1. Download full backup ZIP over HTTP
	dlReq := httptest.NewRequest(http.MethodGet, "/api/admin/backups/full", nil)
	dlReq.AddCookie(adminCk)
	dlRec := httptest.NewRecorder()
	mux.ServeHTTP(dlRec, dlReq)
	if dlRec.Code != http.StatusOK || dlRec.Header().Get("Content-Type") != "application/zip" {
		t.Fatalf("full backup download failed: status=%d ct=%q body=%s", dlRec.Code, dlRec.Header().Get("Content-Type"), dlRec.Body.String())
	}
	zipBytes := dlRec.Body.Bytes()

	// Inspect ZIP structure: manifest.json + avledger.db + exactly 3 referenced attachments (no orphan!)
	zr, err := zip.NewReader(bytes.NewReader(zipBytes), int64(len(zipBytes)))
	if err != nil {
		t.Fatalf("open downloaded zip: %v", err)
	}
	names := map[string]bool{}
	var manifest FullBackupManifest
	for _, zf := range zr.File {
		names[zf.Name] = true
		if zf.Name == "manifest.json" {
			rc, _ := zf.Open()
			raw, _ := io.ReadAll(rc)
			_ = rc.Close()
			if err := json.Unmarshal(raw, &manifest); err != nil {
				t.Fatalf("decode manifest: %v", err)
			}
		}
	}
	if manifest.Schema != fullBackupSchema || manifest.AttachmentsCount != 3 {
		t.Fatalf("unexpected manifest: %+v", manifest)
	}
	for _, want := range []string{"manifest.json", "avledger.db", "attachments/n10_aaa.pdf", "attachments/c20_bbb.png", "attachments/t30_ccc.pdf"} {
		if !names[want] {
			t.Fatalf("missing expected entry %q in full backup zip (got %v)", want, names)
		}
	}
	if names["attachments/orphan_should_skip.pdf"] {
		t.Fatalf("orphan file should NOT have been bundled into full backup zip")
	}

	// 2. Simulate total data & attachment loss + leave a stale file on disk
	_, _ = conn.Exec("DELETE FROM user_notes")
	_, _ = conn.Exec("DELETE FROM user_certs")
	_, _ = conn.Exec("DELETE FROM user_tools")
	_ = os.Remove(filepath.Join(attDir, "n10_aaa.pdf"))
	_ = os.Remove(filepath.Join(attDir, "c20_bbb.png"))
	_ = os.Remove(filepath.Join(attDir, "t30_ccc.pdf"))
	_ = os.Remove(filepath.Join(attDir, "orphan_should_skip.pdf"))
	_ = os.WriteFile(filepath.Join(attDir, "stale_pre_restore.pdf"), pdfBytes, 0o640)

	// 3. Upload the full backup ZIP to /api/admin/backups/restore-upload
	uploadZip := func(filename string, data []byte) *httptest.ResponseRecorder {
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		fw, _ := mw.CreateFormFile("file", filename)
		_, _ = fw.Write(data)
		_ = mw.Close()
		req := httptest.NewRequest(http.MethodPost, "/api/admin/backups/restore-upload", &body)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		req.AddCookie(adminCk)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	restRec := uploadZip("avledger_full_backup.zip", zipBytes)
	if restRec.Code != http.StatusOK {
		t.Fatalf("restore full zip failed: %d %s", restRec.Code, restRec.Body.String())
	}
	var restPayload struct {
		Status              string `json:"status"`
		Format              string `json:"format"`
		AttachmentsRestored int    `json:"attachments_restored"`
	}
	if err := json.Unmarshal(restRec.Body.Bytes(), &restPayload); err != nil {
		t.Fatalf("decode restore response: %v", err)
	}
	if restPayload.Status != "restored" || restPayload.Format != "zip" || restPayload.AttachmentsRestored != 3 {
		t.Fatalf("unexpected restore response: %+v", restPayload)
	}

	// Verify DB rows + exact bytes of all 3 attachments restored + stale file pruned + admin still logged in
	var noteCount, certCount, toolCount int
	_ = conn.QueryRow("SELECT COUNT(*) FROM user_notes WHERE id = 10").Scan(&noteCount)
	_ = conn.QueryRow("SELECT COUNT(*) FROM user_certs WHERE id = 20").Scan(&certCount)
	_ = conn.QueryRow("SELECT COUNT(*) FROM user_tools WHERE id = 30").Scan(&toolCount)
	if noteCount != 1 || certCount != 1 || toolCount != 1 {
		t.Fatalf("expected restored records (1,1,1), got (%d,%d,%d)", noteCount, certCount, toolCount)
	}
	if got, err := os.ReadFile(filepath.Join(attDir, "n10_aaa.pdf")); err != nil || !bytes.Equal(got, pdfBytes) {
		t.Fatalf("note pdf not restored accurately: err=%v", err)
	}
	if got, err := os.ReadFile(filepath.Join(attDir, "c20_bbb.png")); err != nil || !bytes.Equal(got, pngBytes) {
		t.Fatalf("cert png not restored accurately: err=%v", err)
	}
	if got, err := os.ReadFile(filepath.Join(attDir, "t30_ccc.pdf")); err != nil || !bytes.Equal(got, calPdfBytes) {
		t.Fatalf("tool pdf not restored accurately: err=%v", err)
	}
	if _, err := os.Stat(filepath.Join(attDir, "stale_pre_restore.pdf")); !os.IsNotExist(err) {
		t.Fatalf("expected stale file to be pruned after full zip restore")
	}

	meReq := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil)
	meReq.AddCookie(adminCk)
	meRec := httptest.NewRecorder()
	mux.ServeHTTP(meRec, meReq)
	if meRec.Code != http.StatusOK {
		t.Fatalf("admin session lost after full zip restore: %d", meRec.Code)
	}

	// 4. Security check: reject personal-export ZIP missing avledger.db
	var wrongZip bytes.Buffer
	zw := zip.NewWriter(&wrongZip)
	wEntry, _ := zw.Create("avledger_export.json")
	_, _ = wEntry.Write([]byte(`{"app":"AVLedger"}`))
	_ = zw.Close()
	badRec := uploadZip("personal_export.zip", wrongZip.Bytes())
	if badRec.Code != http.StatusBadRequest || !strings.Contains(badRec.Body.String(), "avledger.db") {
		t.Fatalf("expected 400 missing avledger.db, got %d %s", badRec.Code, badRec.Body.String())
	}

	// 5. Security check: reject ZIP with malicious SVG disguised as referenced PDF (BEFORE modifying DB)
	var evilZip bytes.Buffer
	ezw := zip.NewWriter(&evilZip)
	for _, zf := range zr.File {
		rc, _ := zf.Open()
		raw, _ := io.ReadAll(rc)
		_ = rc.Close()
		w, _ := ezw.Create(zf.Name)
		if zf.Name == "attachments/n10_aaa.pdf" {
			_, _ = w.Write([]byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`))
		} else {
			_, _ = w.Write(raw)
		}
	}
	_ = ezw.Close()
	evilRec := uploadZip("evil.zip", evilZip.Bytes())
	if evilRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for disguised SVG attachment in backup zip, got %d %s", evilRec.Code, evilRec.Body.String())
	}
}
