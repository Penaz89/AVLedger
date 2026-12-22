package demo

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"avledger/internal/auth"
	"avledger/internal/db"
)

func TestDemoSeedAndResetPreservesOtherUsers(t *testing.T) {
	tmp := t.TempDir()
	conn, err := db.Open(filepath.Join(tmp, "demo_test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	attDir := filepath.Join(tmp, "attachments")
	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin")

	// Admin creates a real entry & attachment file that must NEVER be touched by demo reset
	if _, err := conn.Exec(`
		INSERT INTO logbook_entries (user_id, entry_date, aircraft_type, reg_marks, task_detail, category, job_type, ata)
		VALUES (1, '2026-12-05', 'Airbus A320-200 (CFM56-5B)', 'I-REAL', 'ADMIN REAL TASK', 'B1.1', 'Line', '32')`); err != nil {
		t.Fatalf("insert admin entry: %v", err)
	}
	_ = os.MkdirAll(attDir, 0o750)
	adminAttPath := filepath.Join(attDir, "admin_real_keep.png")
	_ = os.WriteFile(adminAttPath, []byte("keep-me"), 0o640)

	svc := NewService(conn, authSvc, Options{
		Enabled:        true,
		ResetHours:     24,
		AttachmentsDir: attDir,
	})
	if err := svc.EnsureSeeded(); err != nil {
		t.Fatalf("EnsureSeeded: %v", err)
	}

	var demoID int64
	if err := conn.QueryRow("SELECT id FROM users WHERE username = 'demo'").Scan(&demoID); err != nil {
		t.Fatalf("demo user missing: %v", err)
	}

	var demoEntries, demoCerts, demoTools, demoNotes, demoAtts, demoCertAtts, demoToolAtts, demoRoster int
	var demoPay float64
	_ = conn.QueryRow("SELECT COUNT(*) FROM logbook_entries WHERE user_id = ?", demoID).Scan(&demoEntries)
	_ = conn.QueryRow("SELECT COUNT(*) FROM user_certs WHERE user_id = ?", demoID).Scan(&demoCerts)
	_ = conn.QueryRow("SELECT COUNT(*) FROM user_tools WHERE user_id = ?", demoID).Scan(&demoTools)
	_ = conn.QueryRow("SELECT COUNT(*) FROM user_notes WHERE user_id = ?", demoID).Scan(&demoNotes)
	_ = conn.QueryRow("SELECT COUNT(*) FROM note_attachments WHERE user_id = ?", demoID).Scan(&demoAtts)
	_ = conn.QueryRow("SELECT COUNT(*) FROM cert_attachments WHERE user_id = ?", demoID).Scan(&demoCertAtts)
	_ = conn.QueryRow("SELECT COUNT(*) FROM tool_attachments WHERE user_id = ?", demoID).Scan(&demoToolAtts)
	_ = conn.QueryRow("SELECT COUNT(*), COALESCE(SUM((hours + overtime_hours) * hourly_rate), 0) FROM user_roster_days WHERE user_id = ?", demoID).Scan(&demoRoster, &demoPay)
	if demoEntries != 6 || demoCerts != 4 || demoTools != 3 || demoNotes != 4 || demoAtts != 3 || demoCertAtts != 1 || demoToolAtts != 1 || demoRoster != 62 || demoPay <= 0 {
		t.Fatalf("unexpected demo seed counts: entries=%d certs=%d tools=%d notes=%d atts=%d certAtts=%d toolAtts=%d roster=%d pay=%.2f", demoEntries, demoCerts, demoTools, demoNotes, demoAtts, demoCertAtts, demoToolAtts, demoRoster, demoPay)
	}

	// Verify inter-note hyperlinks exist across seeded demo notes
	var linkedNotes int
	_ = conn.QueryRow("SELECT COUNT(*) FROM user_notes WHERE user_id = ? AND body LIKE '%(note:%'", demoID).Scan(&linkedNotes)
	if linkedNotes != 4 {
		t.Fatalf("expected all 4 demo notes to contain inter-note links, got %d", linkedNotes)
	}

	// Verify physical PNG + PDF demo attachments exist and carry valid magic bytes
	rows, err := conn.Query("SELECT orig_name, stored_name, mime_type FROM note_attachments WHERE user_id = ?", demoID)
	if err != nil {
		t.Fatalf("query demo attachments: %v", err)
	}
	var pdfChecked, pngChecked int
	for rows.Next() {
		var orig, stored, mime string
		_ = rows.Scan(&orig, &stored, &mime)
		raw, err := os.ReadFile(filepath.Join(attDir, stored))
		if err != nil || len(raw) < 100 {
			t.Fatalf("missing or empty demo attachment %s (%s): err=%v len=%d", orig, stored, err, len(raw))
		}
		if mime == "application/pdf" {
			if !bytes.HasPrefix(raw, []byte("%PDF-1.4\n")) || !strings.Contains(string(raw), "Page 2 of 2") {
				t.Fatalf("unexpected demo PDF content in %s", orig)
			}
			pdfChecked++
		} else if mime == "image/png" {
			if !bytes.HasPrefix(raw, []byte{0x89, 0x50, 0x4E, 0x47}) {
				t.Fatalf("unexpected demo PNG header in %s", orig)
			}
			pngChecked++
		}
	}
	rows.Close()
	if pdfChecked != 1 || pngChecked != 2 {
		t.Fatalf("expected 1 PDF and 2 PNG demo attachments, got pdf=%d png=%d", pdfChecked, pngChecked)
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

	// Old demo attachment files must have been pruned cleanly (5 new demo files: 3 note + 1 cert + 1 tool + 1 admin file = 6 total)
	diskEntries, _ := os.ReadDir(attDir)
	if len(diskEntries) != 6 {
		t.Fatalf("expected 6 files in attDir after reset (5 demo + 1 admin), got %d", len(diskEntries))
	}
	if _, err := os.Stat(adminAttPath); err != nil {
		t.Fatalf("admin attachment file was touched by demo reset: %v", err)
	}

	// Verify admin's real entry is completely untouched
	var adminEntries int
	_ = conn.QueryRow("SELECT COUNT(*) FROM logbook_entries WHERE user_id = 1 AND task_detail = 'ADMIN REAL TASK'").Scan(&adminEntries)
	if adminEntries != 1 {
		t.Fatalf("admin entry was affected by demo reset!")
	}
}
