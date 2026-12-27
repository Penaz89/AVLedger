package db

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	_ "modernc.org/sqlite"
)

func Open(dbPath string) (*sql.DB, error) {
	if dir := filepath.Dir(dbPath); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, fmt.Errorf("create db dir: %w", err)
		}
	}

	conn, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}

	// Single writer connection prevents SQLITE_BUSY contention under concurrent HTTP requests.
	conn.SetMaxOpenConns(1)
	conn.SetMaxIdleConns(1)

	pragmas := []string{
		"PRAGMA journal_mode = WAL;",
		"PRAGMA foreign_keys = ON;",
		"PRAGMA busy_timeout = 5000;",
		"PRAGMA synchronous = NORMAL;",
	}
	for _, p := range pragmas {
		if _, err := conn.Exec(p); err != nil {
			conn.Close()
			return nil, fmt.Errorf("pragma %q: %w", p, err)
		}
	}

	if err := migrate(conn); err != nil {
		conn.Close()
		return nil, fmt.Errorf("migrate: %w", err)
	}

	return conn, nil
}

func migrate(conn *sql.DB) error {
	schema := `
	CREATE TABLE IF NOT EXISTS users (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		username TEXT UNIQUE NOT NULL,
		password TEXT NOT NULL,
		is_admin INTEGER NOT NULL DEFAULT 0,
		is_moderator INTEGER NOT NULL DEFAULT 0,
		is_approved INTEGER NOT NULL DEFAULT 1,
		must_change_pw INTEGER NOT NULL DEFAULT 0,
		full_name TEXT NOT NULL DEFAULT '',
		licence_number TEXT NOT NULL DEFAULT '',
		default_category TEXT NOT NULL DEFAULT 'B1.1',
		default_aircraft TEXT NOT NULL DEFAULT '',
		default_job_type TEXT NOT NULL DEFAULT 'Line',
		organization TEXT NOT NULL DEFAULT '',
		privacy_accepted_at TEXT NOT NULL DEFAULT '',
		totp_secret TEXT NOT NULL DEFAULT '',
		totp_enabled INTEGER NOT NULL DEFAULT 0,
		totp_last_step INTEGER NOT NULL DEFAULT 0,
		disabled_modules TEXT NOT NULL DEFAULT '[]',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	);

	CREATE TABLE IF NOT EXISTS app_settings (
		key TEXT PRIMARY KEY,
		value TEXT NOT NULL DEFAULT '',
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	);

	CREATE TABLE IF NOT EXISTS user_recovery_codes (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		user_id INTEGER NOT NULL,
		code_hash TEXT NOT NULL,
		used_at TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_recovery_codes_user ON user_recovery_codes(user_id);

	CREATE TABLE IF NOT EXISTS registration_invites (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		code TEXT UNIQUE NOT NULL,
		label TEXT NOT NULL DEFAULT '',
		max_uses INTEGER NOT NULL DEFAULT 1,
		used_count INTEGER NOT NULL DEFAULT 0,
		expires_at TEXT NOT NULL DEFAULT '',
		created_by INTEGER,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
	);

	CREATE TABLE IF NOT EXISTS sessions (
		token TEXT PRIMARY KEY,
		id TEXT NOT NULL DEFAULT '',
		user_id INTEGER NOT NULL,
		user_agent TEXT NOT NULL DEFAULT '',
		ip_address TEXT NOT NULL DEFAULT '',
		last_seen_at INTEGER NOT NULL DEFAULT 0,
		expires_at INTEGER NOT NULL,
		created_at INTEGER NOT NULL,
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
	CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires_at);

	CREATE TABLE IF NOT EXISTS logbook_entries (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		user_id INTEGER NOT NULL,
		entry_date TEXT NOT NULL,
		aircraft_type TEXT NOT NULL DEFAULT '',
		reg_marks TEXT NOT NULL DEFAULT '',
		task_detail TEXT NOT NULL,
		category TEXT NOT NULL DEFAULT '',
		job_type TEXT NOT NULL DEFAULT 'Line',
		ata TEXT NOT NULL DEFAULT '',
		work_order TEXT NOT NULL DEFAULT '',
		duration REAL NOT NULL DEFAULT 0,
		verified_by TEXT NOT NULL DEFAULT '',
		task_type TEXT NOT NULL DEFAULT '',
		privilege TEXT NOT NULL DEFAULT '',
		station TEXT NOT NULL DEFAULT '',
		notes TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_logbook_user_date ON logbook_entries(user_id, entry_date DESC, id DESC);
	CREATE INDEX IF NOT EXISTS idx_logbook_user_ata ON logbook_entries(user_id, ata);

	CREATE TABLE IF NOT EXISTS user_aircraft (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		user_id INTEGER NOT NULL,
		label TEXT NOT NULL,
		aircraft_model TEXT NOT NULL DEFAULT '',
		engine_type TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE(user_id, label),
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_user_aircraft_user ON user_aircraft(user_id, label ASC);

	CREATE TABLE IF NOT EXISTS user_assessors (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		user_id INTEGER NOT NULL,
		label TEXT NOT NULL,
		full_name TEXT NOT NULL DEFAULT '',
		auth_number TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE(user_id, label),
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_user_assessors_user ON user_assessors(user_id, label ASC);

	CREATE TABLE IF NOT EXISTS user_notes (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		user_id INTEGER NOT NULL,
		org_id INTEGER,
		kind TEXT NOT NULL DEFAULT 'NOTE',
		title TEXT NOT NULL,
		body TEXT NOT NULL DEFAULT '',
		aircraft_type TEXT NOT NULL DEFAULT '',
		reg_marks TEXT NOT NULL DEFAULT '',
		ata TEXT NOT NULL DEFAULT '',
		reference_code TEXT NOT NULL DEFAULT '',
		pinned INTEGER NOT NULL DEFAULT 0,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_user_notes_user ON user_notes(user_id, pinned DESC, updated_at DESC);

	CREATE TABLE IF NOT EXISTS note_attachments (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		note_id INTEGER NOT NULL,
		user_id INTEGER NOT NULL,
		orig_name TEXT NOT NULL,
		stored_name TEXT UNIQUE NOT NULL,
		mime_type TEXT NOT NULL,
		size_bytes INTEGER NOT NULL DEFAULT 0,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		FOREIGN KEY (note_id) REFERENCES user_notes(id) ON DELETE CASCADE,
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_note_attachments_note ON note_attachments(note_id, id ASC);

	CREATE TABLE IF NOT EXISTS organizations (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL,
		code TEXT NOT NULL DEFAULT '',
		description TEXT NOT NULL DEFAULT '',
		invite_code TEXT UNIQUE NOT NULL,
		created_by INTEGER,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
	);

	CREATE TABLE IF NOT EXISTS organization_members (
		org_id INTEGER NOT NULL,
		user_id INTEGER NOT NULL,
		role TEXT NOT NULL DEFAULT 'MEMBER',
		joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		PRIMARY KEY (org_id, user_id),
		FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_org_members_user ON organization_members(user_id, org_id);

	CREATE TABLE IF NOT EXISTS user_certs (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		user_id INTEGER NOT NULL,
		category TEXT NOT NULL DEFAULT 'TRAINING',
		name TEXT NOT NULL,
		cert_number TEXT NOT NULL DEFAULT '',
		issuer TEXT NOT NULL DEFAULT '',
		issue_date TEXT NOT NULL DEFAULT '',
		expiry_date TEXT NOT NULL,
		warn_days INTEGER NOT NULL DEFAULT 60,
		notes TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_user_certs_user ON user_certs(user_id, expiry_date ASC);

	CREATE TABLE IF NOT EXISTS cert_attachments (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		cert_id INTEGER NOT NULL,
		user_id INTEGER NOT NULL,
		orig_name TEXT NOT NULL,
		stored_name TEXT UNIQUE NOT NULL,
		mime_type TEXT NOT NULL,
		size_bytes INTEGER NOT NULL DEFAULT 0,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		FOREIGN KEY (cert_id) REFERENCES user_certs(id) ON DELETE CASCADE,
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_cert_attachments_cert ON cert_attachments(cert_id, id ASC);

	CREATE TABLE IF NOT EXISTS user_tools (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		user_id INTEGER NOT NULL,
		org_id INTEGER,
		category TEXT NOT NULL DEFAULT 'TORQUE',
		name TEXT NOT NULL,
		part_number TEXT NOT NULL DEFAULT '',
		serial_number TEXT NOT NULL DEFAULT '',
		tool_id TEXT NOT NULL DEFAULT '',
		measure_range TEXT NOT NULL DEFAULT '',
		cal_date TEXT NOT NULL DEFAULT '',
		cal_due TEXT NOT NULL,
		warn_days INTEGER NOT NULL DEFAULT 30,
		location TEXT NOT NULL DEFAULT '',
		notes TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_user_tools_user ON user_tools(user_id, cal_due ASC);

	CREATE TABLE IF NOT EXISTS tool_attachments (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		tool_id INTEGER NOT NULL,
		user_id INTEGER NOT NULL,
		orig_name TEXT NOT NULL,
		stored_name TEXT UNIQUE NOT NULL,
		mime_type TEXT NOT NULL,
		size_bytes INTEGER NOT NULL DEFAULT 0,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		FOREIGN KEY (tool_id) REFERENCES user_tools(id) ON DELETE CASCADE,
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_tool_attachments_tool ON tool_attachments(tool_id, id ASC);

	CREATE TABLE IF NOT EXISTS user_shift_types (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		user_id INTEGER NOT NULL,
		code TEXT NOT NULL,
		name TEXT NOT NULL,
		category TEXT NOT NULL DEFAULT 'WORK',
		color TEXT NOT NULL DEFAULT '#38C5DC',
		start_time TEXT NOT NULL DEFAULT '',
		end_time TEXT NOT NULL DEFAULT '',
		hours REAL NOT NULL DEFAULT 8,
		hourly_rate REAL NOT NULL DEFAULT 0,
		sort_order INTEGER NOT NULL DEFAULT 0,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE(user_id, code),
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_user_shift_types_user ON user_shift_types(user_id, sort_order ASC, id ASC);

	CREATE TABLE IF NOT EXISTS user_roster_days (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		user_id INTEGER NOT NULL,
		shift_date TEXT NOT NULL,
		slot INTEGER NOT NULL DEFAULT 0,
		shift_type_id INTEGER,
		shift_code TEXT NOT NULL DEFAULT '',
		shift_name TEXT NOT NULL DEFAULT '',
		category TEXT NOT NULL DEFAULT 'WORK',
		color TEXT NOT NULL DEFAULT '#38C5DC',
		start_time TEXT NOT NULL DEFAULT '',
		end_time TEXT NOT NULL DEFAULT '',
		hours REAL NOT NULL DEFAULT 0,
		overtime_hours REAL NOT NULL DEFAULT 0,
		hourly_rate REAL NOT NULL DEFAULT 0,
		notes TEXT NOT NULL DEFAULT '',
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
		FOREIGN KEY (shift_type_id) REFERENCES user_shift_types(id) ON DELETE SET NULL
	);

	CREATE INDEX IF NOT EXISTS idx_user_roster_user_date ON user_roster_days(user_id, shift_date ASC, id ASC);

	CREATE TABLE IF NOT EXISTS user_roster_feeds (
		user_id INTEGER PRIMARY KEY,
		token TEXT UNIQUE NOT NULL,
		include_off INTEGER NOT NULL DEFAULT 0,
		include_notes INTEGER NOT NULL DEFAULT 1,
		cal_name TEXT NOT NULL DEFAULT 'AVLedger Roster',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		last_accessed_at TEXT NOT NULL DEFAULT '',
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_user_roster_feeds_token ON user_roster_feeds(token);

	CREATE TABLE IF NOT EXISTS audit_logs (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		created_at TEXT NOT NULL,
		severity TEXT NOT NULL DEFAULT 'INFO',
		category TEXT NOT NULL DEFAULT 'SYSTEM',
		action TEXT NOT NULL,
		actor TEXT NOT NULL DEFAULT '',
		target TEXT NOT NULL DEFAULT '',
		ip_address TEXT NOT NULL DEFAULT '',
		detail TEXT NOT NULL DEFAULT ''
	);

	CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC, id DESC);
	CREATE INDEX IF NOT EXISTS idx_audit_logs_cat_sev ON audit_logs(category, severity, id DESC);

	CREATE TABLE IF NOT EXISTS user_notify_configs (
		user_id INTEGER PRIMARY KEY,
		enabled INTEGER NOT NULL DEFAULT 0,
		provider TEXT NOT NULL DEFAULT 'ntfy',
		endpoint TEXT NOT NULL DEFAULT '',
		target TEXT NOT NULL DEFAULT '',
		secret TEXT NOT NULL DEFAULT '',
		notify_certs INTEGER NOT NULL DEFAULT 1,
		notify_tooling INTEGER NOT NULL DEFAULT 1,
		notify_recency INTEGER NOT NULL DEFAULT 1,
		last_sent_at TEXT NOT NULL DEFAULT '',
		last_error TEXT NOT NULL DEFAULT '',
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
	);

	CREATE TABLE IF NOT EXISTS notify_sent_log (
		dedup_key TEXT PRIMARY KEY,
		sent_at TEXT NOT NULL
	);

	CREATE INDEX IF NOT EXISTS idx_notify_sent_log_at ON notify_sent_log(sent_at);
	`
	if _, err := conn.Exec(schema); err != nil {
		return err
	}

	// Idempotent column & table migrations for existing databases
	if err := ensureColumn(conn, "user_shift_types", "hourly_rate", "REAL NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := ensureColumn(conn, "user_roster_days", "hourly_rate", "REAL NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := migrateRosterMultiShift(conn); err != nil {
		return err
	}
	if err := ensureColumn(conn, "user_roster_days", "slot", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := ensureColumn(conn, "users", "is_moderator", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := ensureColumn(conn, "users", "is_approved", "INTEGER NOT NULL DEFAULT 1"); err != nil {
		return err
	}
	if err := ensureColumn(conn, "users", "last_seen_at", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	if err := ensureColumn(conn, "users", "privacy_accepted_at", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	if err := ensureColumn(conn, "users", "totp_secret", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	if err := ensureColumn(conn, "users", "totp_enabled", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := ensureColumn(conn, "users", "totp_last_step", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := ensureColumn(conn, "users", "disabled_modules", "TEXT NOT NULL DEFAULT '[]'"); err != nil {
		return err
	}
	if err := ensureColumn(conn, "user_notes", "org_id", "INTEGER"); err != nil {
		return err
	}
	if _, err := conn.Exec(`CREATE INDEX IF NOT EXISTS idx_user_notes_org ON user_notes(org_id, pinned DESC, updated_at DESC)`); err != nil {
		return err
	}
	if err := ensureColumn(conn, "user_tools", "org_id", "INTEGER"); err != nil {
		return err
	}
	if _, err := conn.Exec(`CREATE INDEX IF NOT EXISTS idx_user_tools_org ON user_tools(org_id, cal_due ASC)`); err != nil {
		return err
	}
	if err := ensureColumn(conn, "sessions", "id", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	if err := ensureColumn(conn, "sessions", "user_agent", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	if err := ensureColumn(conn, "sessions", "ip_address", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	if err := ensureColumn(conn, "sessions", "last_seen_at", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	return nil
}

// migrateRosterMultiShift removes the legacy UNIQUE(user_id, shift_date) constraint on user_roster_days
// so multiple shifts (e.g. Day + Overtime) can coexist on the same date without losing existing rows.
func migrateRosterMultiShift(conn *sql.DB) error {
	var createSQL string
	if err := conn.QueryRow(
		"SELECT COALESCE(sql, '') FROM sqlite_master WHERE type='table' AND name='user_roster_days'",
	).Scan(&createSQL); err != nil {
		return nil
	}
	if !strings.Contains(strings.ToUpper(createSQL), "UNIQUE(USER_ID, SHIFT_DATE)") {
		return nil
	}

	tx, err := conn.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`
		CREATE TABLE user_roster_days_v2 (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL,
			shift_date TEXT NOT NULL,
			slot INTEGER NOT NULL DEFAULT 0,
			shift_type_id INTEGER,
			shift_code TEXT NOT NULL DEFAULT '',
			shift_name TEXT NOT NULL DEFAULT '',
			category TEXT NOT NULL DEFAULT 'WORK',
			color TEXT NOT NULL DEFAULT '#38C5DC',
			start_time TEXT NOT NULL DEFAULT '',
			end_time TEXT NOT NULL DEFAULT '',
			hours REAL NOT NULL DEFAULT 0,
			overtime_hours REAL NOT NULL DEFAULT 0,
			hourly_rate REAL NOT NULL DEFAULT 0,
			notes TEXT NOT NULL DEFAULT '',
			updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
			FOREIGN KEY (shift_type_id) REFERENCES user_shift_types(id) ON DELETE SET NULL
		);
		INSERT INTO user_roster_days_v2 (
			id, user_id, shift_date, slot, shift_type_id, shift_code, shift_name,
			category, color, start_time, end_time, hours, overtime_hours, hourly_rate, notes, updated_at
		)
		SELECT
			id, user_id, shift_date, 0, shift_type_id, shift_code, shift_name,
			category, color, start_time, end_time, hours, overtime_hours, hourly_rate, notes, updated_at
		FROM user_roster_days;
		DROP TABLE user_roster_days;
		ALTER TABLE user_roster_days_v2 RENAME TO user_roster_days;
		CREATE INDEX IF NOT EXISTS idx_user_roster_user_date ON user_roster_days(user_id, shift_date ASC, slot ASC, id ASC);
	`); err != nil {
		return fmt.Errorf("migrate user_roster_days multi-shift: %w", err)
	}
	return tx.Commit()
}

func ensureColumn(conn *sql.DB, table, column, colDef string) error {
	rows, err := conn.Query(fmt.Sprintf("PRAGMA table_info(%s)", table))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull, pk int
		var dflt sql.NullString
		if rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk) == nil && name == column {
			return nil
		}
	}
	_, err = conn.Exec(fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s %s", table, column, colDef))
	return err
}
