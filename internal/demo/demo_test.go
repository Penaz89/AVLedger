package demo

import (
	"path/filepath"
	"testing"

	"avledger/internal/auth"
	"avledger/internal/db"
)

func TestDemoSeedAndResetPreservesOtherUsers(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "demo_test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin")

	// Admin creates a real entry that must NEVER be touched by demo reset
	if _, err := conn.Exec(`
		INSERT INTO logbook_entries (user_id, entry_date, aircraft_type, reg_marks, task_detail, category, job_type, ata)
		VALUES (1, '2026-12-05', 'Airbus A320-200 (CFM56-5B)', 'I-REAL', 'ADMIN REAL TASK', 'B1.1', 'Line', '32')`); err != nil {
		t.Fatalf("insert admin entry: %v", err)
	}

	svc := NewService(conn, authSvc, Options{Enabled: true, ResetHours: 24})
	if err := svc.EnsureSeeded(); err != nil {
		t.Fatalf("EnsureSeeded: %v", err)
	}

	var demoID int64
	if err := conn.QueryRow("SELECT id FROM users WHERE username = 'demo'").Scan(&demoID); err != nil {
		t.Fatalf("demo user missing: %v", err)
	}

	var demoEntries, demoCerts, demoTools, demoNotes, demoRoster int
	var demoPay float64
	_ = conn.QueryRow("SELECT COUNT(*) FROM logbook_entries WHERE user_id = ?", demoID).Scan(&demoEntries)
	_ = conn.QueryRow("SELECT COUNT(*) FROM user_certs WHERE user_id = ?", demoID).Scan(&demoCerts)
	_ = conn.QueryRow("SELECT COUNT(*) FROM user_tools WHERE user_id = ?", demoID).Scan(&demoTools)
	_ = conn.QueryRow("SELECT COUNT(*) FROM user_notes WHERE user_id = ?", demoID).Scan(&demoNotes)
	_ = conn.QueryRow("SELECT COUNT(*), COALESCE(SUM((hours + overtime_hours) * hourly_rate), 0) FROM user_roster_days WHERE user_id = ?", demoID).Scan(&demoRoster, &demoPay)
	if demoEntries != 6 || demoCerts != 4 || demoTools != 3 || demoNotes != 3 || demoRoster != 62 || demoPay <= 0 {
		t.Fatalf("unexpected demo seed counts: entries=%d certs=%d tools=%d notes=%d roster=%d pay=%.2f", demoEntries, demoCerts, demoTools, demoNotes, demoRoster, demoPay)
	}

	// Simulate visitor deleting demo entries and adding junk, then Reset()
	_, _ = conn.Exec("DELETE FROM logbook_entries WHERE user_id = ?", demoID)
	if err := svc.Reset(); err != nil {
		t.Fatalf("Reset: %v", err)
	}

	_ = conn.QueryRow("SELECT COUNT(*) FROM logbook_entries WHERE user_id = ?", demoID).Scan(&demoEntries)
	if demoEntries != 6 {
		t.Fatalf("expected 6 demo entries after reset, got %d", demoEntries)
	}

	// Verify admin's real entry is completely untouched
	var adminEntries int
	_ = conn.QueryRow("SELECT COUNT(*) FROM logbook_entries WHERE user_id = 1 AND task_detail = 'ADMIN REAL TASK'").Scan(&adminEntries)
	if adminEntries != 1 {
		t.Fatalf("admin entry was affected by demo reset!")
	}
}
