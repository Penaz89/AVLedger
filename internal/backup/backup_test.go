package backup

import (
	"database/sql"
	"os"
	"path/filepath"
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
