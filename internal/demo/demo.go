package demo

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"sync"
	"time"

	"golang.org/x/crypto/bcrypt"

	"avledger/internal/auth"
)

type Options struct {
	Enabled    bool
	ResetHours int
}

type Service struct {
	DB   *sql.DB
	Auth *auth.Service
	Opts Options
	mu   sync.Mutex
}

func NewService(db *sql.DB, authSvc *auth.Service, opts Options) *Service {
	return &Service{
		DB:   db,
		Auth: authSvc,
		Opts: opts,
	}
}

func (s *Service) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/admin/demo/reset", s.Auth.RequireAdmin(s.handleAdminReset))
}

// Start ensures the demo account exists with realistic sample data and runs a periodic reset timer.
func (s *Service) Start(ctx context.Context) {
	if !s.Opts.Enabled {
		log.Println("demo: managed demo account disabled (DEMO_ENABLED=false)")
		return
	}

	if err := s.EnsureSeeded(); err != nil {
		log.Printf("demo: initial seed failed: %v", err)
	}

	if s.Opts.ResetHours <= 0 {
		log.Println("demo: automatic periodic reset disabled (DEMO_RESET_HOURS=0)")
		return
	}

	interval := time.Duration(s.Opts.ResetHours) * time.Hour
	log.Printf("demo: auto-reset scheduler active (every %dh)", s.Opts.ResetHours)

	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				if err := s.Reset(); err != nil {
					log.Printf("demo: scheduled reset failed: %v", err)
				} else {
					log.Println("demo: account and sample data reset cleanly")
				}
			case <-ctx.Done():
				return
			}
		}
	}()
}

// EnsureSeeded creates the demo user if missing and populates sample data if demo has no logbook entries.
func (s *Service) EnsureSeeded() error {
	var demoID int64
	err := s.DB.QueryRow("SELECT id FROM users WHERE LOWER(username) = 'demo'").Scan(&demoID)
	if err == sql.ErrNoRows {
		return s.Reset()
	}
	if err != nil {
		return err
	}

	var entryCount int
	if err := s.DB.QueryRow("SELECT COUNT(*) FROM logbook_entries WHERE user_id = ?", demoID).Scan(&entryCount); err == nil && entryCount == 0 {
		return s.Reset()
	}
	return nil
}

// Reset restores the demo user credentials, profile defaults, and full sample dataset
// without affecting any other user's data.
func (s *Service) Reset() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	hash, err := bcrypt.GenerateFromPassword([]byte("demo"), bcrypt.DefaultCost)
	if err != nil {
		return fmt.Errorf("hash demo password: %w", err)
	}

	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer func() {
		_ = tx.Rollback()
	}()

	var demoID int64
	err = tx.QueryRow("SELECT id FROM users WHERE LOWER(username) = 'demo'").Scan(&demoID)
	if err == sql.ErrNoRows {
		res, err := tx.Exec(`
			INSERT INTO users (
				username, password, is_admin, must_change_pw,
				full_name, licence_number, default_category,
				default_aircraft, default_job_type, organization
			) VALUES ('demo', ?, 0, 0, 'Mario Rossi', 'IT.66.DEMO', 'B1.1', 'Airbus A320-200 (CFM56-5B)', 'Line', 'IT.145.XXX.XX')`,
			string(hash),
		)
		if err != nil {
			return fmt.Errorf("insert demo user: %w", err)
		}
		demoID, _ = res.LastInsertId()
	} else if err != nil {
		return err
	} else {
		_, err = tx.Exec(`
			UPDATE users SET
				password = ?, is_admin = 0, is_moderator = 0, must_change_pw = 0,
				full_name = 'Mario Rossi', licence_number = 'IT.66.DEMO',
				default_category = 'B1.1', default_aircraft = 'Airbus A320-200 (CFM56-5B)',
				default_job_type = 'Line', organization = 'IT.145.XXX.XX'
			WHERE id = ?`,
			string(hash), demoID,
		)
		if err != nil {
			return fmt.Errorf("reset demo user: %w", err)
		}
	}

	// Clean only demo-owned rows (never touch other users!)
	for _, tbl := range []string{
		"logbook_entries",
		"user_aircraft",
		"user_assessors",
		"user_notes",
		"user_certs",
		"user_tools",
		"user_roster_days",
		"user_shift_types",
		"organization_members",
	} {
		if _, err := tx.Exec(fmt.Sprintf("DELETE FROM %s WHERE user_id = ?", tbl), demoID); err != nil {
			return fmt.Errorf("clear demo %s: %w", tbl, err)
		}
	}

	// 1. Sample Aircraft Fleet
	fleet := [][3]string{
		{"Airbus A320-200 (CFM56-5B)", "Airbus A320-200", "CFM56-5B"},
		{"Boeing 737-800 (CFM56-7B)", "Boeing 737-800", "CFM56-7B"},
	}
	for _, a := range fleet {
		if _, err := tx.Exec(
			`INSERT INTO user_aircraft (user_id, label, aircraft_model, engine_type) VALUES (?, ?, ?, ?)`,
			demoID, a[0], a[1], a[2],
		); err != nil {
			return err
		}
	}

	// 2. Sample Assessors
	assessors := [][3]string{
		{"Marco Bianchi - IT.145.XXX.01", "Marco Bianchi", "IT.145.XXX.01"},
		{"Luca Verdi - IT.145.XXX.02", "Luca Verdi", "IT.145.XXX.02"},
	}
	for _, as := range assessors {
		if _, err := tx.Exec(
			`INSERT INTO user_assessors (user_id, label, full_name, auth_number) VALUES (?, ?, ?, ?)`,
			demoID, as[0], as[1], as[2],
		); err != nil {
			return err
		}
	}

	now := time.Now().UTC()
	dMonthsAgo := func(m, day int) string {
		t := now.AddDate(0, -m, -day)
		return t.Format("2006-01-02")
	}
	dDaysFromNow := func(days int) string {
		return now.AddDate(0, 0, days).Format("2006-01-02")
	}

	// 3. Sample Logbook Entries (spanning 6 months -> green EASA 6/24M recency!)
	entries := []struct {
		date, ac, reg, detail, cat, job, ata, wo string
		dur                                      float64
		ver, ttype, priv, stn                    string
	}{
		{
			dMonthsAgo(0, 2), "Airbus A320-200 (CFM56-5B)", "I-DEMO",
			"REPLACEMENT OF MLG WHEEL & BRAKE ASSY #2, HYDRAULIC LEAK CHECK AND OPS TEST IAW AMM 32-42-27",
			"B1.1", "Line", "32", "WO-2026-0412", 3.5, "Marco Bianchi - IT.145.XXX.01", "R&I", "Performed", "FCO",
		},
		{
			dMonthsAgo(1, 5), "Airbus A320-200 (CFM56-5B)", "I-DEMO",
			"VHF #1 ANTENNA REPLACEMENT, BONDING RESISTANCE CHECK & COMMS OPS TEST IAW AMM 23-12-41",
			"B1.1", "Line", "23", "WO-2026-0388", 2.0, "Marco Bianchi - IT.145.XXX.01", "R&I", "Performed", "FCO",
		},
		{
			dMonthsAgo(2, 4), "Airbus A320-200 (CFM56-5B)", "I-AVLG",
			"GREEN HYDRAULIC SYSTEM RESERVOIR SERVICING & PTU OPERATIONAL CHECK IAW AMM 12-12-29",
			"B1.1", "Line", "29", "WO-2026-0341", 1.5, "Luca Verdi - IT.145.XXX.02", "Servicing", "Performed", "MXP",
		},
		{
			dMonthsAgo(3, 6), "Boeing 737-800 (CFM56-7B)", "EI-AVL",
			"ENG #1 MAIN OIL FILTER & MAGNETIC CHIP DETECTOR INSPECTION + IDLE LEAK CHECK IAW AMM 79-21-01",
			"B1.1", "Base", "79", "WO-2026-0295", 2.5, "Luca Verdi - IT.145.XXX.02", "Inspection", "Performed", "FCO",
		},
		{
			dMonthsAgo(4, 3), "Airbus A320-200 (CFM56-5B)", "I-DEMO",
			"PACK 2 FLOW CONTROL VALVE TROUBLESHOOTING & ECS BITE TEST IAW TSM 21-51-00",
			"B1.1", "Line", "21", "WO-2026-0210", 3.0, "Marco Bianchi - IT.145.XXX.01", "Troubleshooting", "Performed", "FCO",
		},
		{
			dMonthsAgo(5, 8), "Boeing 737-800 (CFM56-7B)", "EI-AVL",
			"DAILY CHECK, TIRE PRESSURE & ENGINE OIL SERVICING IAW AMM 05-20-00",
			"B1.1", "Line", "05", "WO-2026-0174", 1.5, "Marco Bianchi - IT.145.XXX.01", "Inspection", "Performed", "FCO",
		},
	}

	for _, e := range entries {
		if _, err := tx.Exec(`
			INSERT INTO logbook_entries (
				user_id, entry_date, aircraft_type, reg_marks, task_detail,
				category, job_type, ata, work_order, duration, verified_by,
				task_type, privilege, station, notes
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')`,
			demoID, e.date, e.ac, e.reg, e.detail,
			e.cat, e.job, e.ata, e.wo, e.dur, e.ver,
			e.ttype, e.priv, e.stn,
		); err != nil {
			return err
		}
	}

	// 4. Sample Notes & Ref
	notes := []struct {
		kind, title, body, ac, reg, ata, ref string
		pinned                               int
	}{
		{
			"REF", "A320 MLG Tire Pressure & Torque",
			"MLG Tire cold pressure: 206 PSI (check AMM 12-14-32 for exact weight variant). Axle nut torque: 320 N·m initial, back off, final 150 N·m.",
			"Airbus A320-200 (CFM56-5B)", "", "32", "AMM 32-41-11", 1,
		},
		{
			"PN", "O-Ring Packing — CFM56 Oil Filter",
			"Preformed packing for main oil filter housing replacement (keep 2 spares in line van kit).",
			"Airbus A320-200 (CFM56-5B)", "", "79", "P/N MS29513-138", 1,
		},
		{
			"DRAFT", "Shift Handover — I-DEMO Cabin Reading Light 14A",
			"Replaced reading light LED module seat 14A during turnaround, ops test OK. Ready to log in Logbook.",
			"Airbus A320-200 (CFM56-5B)", "I-DEMO", "33", "AMM 33-21-15", 0,
		},
	}
	for _, n := range notes {
		if _, err := tx.Exec(`
			INSERT INTO user_notes (user_id, kind, title, body, aircraft_type, reg_marks, ata, reference_code, pinned)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			demoID, n.kind, n.title, n.body, n.ac, n.reg, n.ata, n.ref, n.pinned,
		); err != nil {
			return err
		}
	}

	// 5. Sample Certs & Currency (1 warning so Hub alert banner is visible!)
	certs := []struct {
		cat, name, num, issuer, issue, exp string
		warn                               int
	}{
		{"LICENCE", "EASA Part-66 AML (B1.1)", "IT.66.DEMO", "ENAC", dDaysFromNow(-700), dDaysFromNow(1125), 90},
		{"TRAINING", "Human Factors Recurrent", "HF-2025-118", "Part-145 Training", dDaysFromNow(-300), dDaysFromNow(430), 60},
		{"TRAINING", "EWIS Group 1 & 2 Recurrent", "EWIS-2024-091", "Part-145 Training", dDaysFromNow(-705), dDaysFromNow(25), 60},
		{"BADGE", "Airport Airside Badge", "FCO-AIR-0821", "ADR Security", dDaysFromNow(-180), dDaysFromNow(185), 45},
	}
	for _, c := range certs {
		if _, err := tx.Exec(`
			INSERT INTO user_certs (user_id, category, name, cert_number, issuer, issue_date, expiry_date, warn_days, notes)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, '')`,
			demoID, c.cat, c.name, c.num, c.issuer, c.issue, c.exp, c.warn,
		); err != nil {
			return err
		}
	}

	// 6. Sample Calibrated Tooling (1 due soon -> visible WARN badge!)
	tools := []struct {
		cat, name, pn, sn, tid, rng, cdate, cdue string
		warn                                     int
		loc                                      string
	}{
		{"TORQUE", "Stahlwille Manoskop 730N/20", "50181020", "SN-88412", "TW-014", "40–200 N·m", dDaysFromNow(-120), dDaysFromNow(245), 30, "Line Van #2"},
		{"ELECTRICAL", "Fluke 87V Industrial Multimeter", "FLUKE-87V", "SN-44901", "DMM-007", "0–1000V / 10A", dDaysFromNow(-90), dDaysFromNow(275), 30, "Avionics Box"},
		{"PRESSURE", "Digital Tire Pressure Gauge", "TPG-300D", "SN-19204", "PG-021", "0–300 PSI", dDaysFromNow(-347), dDaysFromNow(18), 30, "Line Van #2"},
	}
	for _, tl := range tools {
		if _, err := tx.Exec(`
			INSERT INTO user_tools (user_id, category, name, part_number, serial_number, tool_id, measure_range, cal_date, cal_due, warn_days, location, notes)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')`,
			demoID, tl.cat, tl.name, tl.pn, tl.sn, tl.tid, tl.rng, tl.cdate, tl.cdue, tl.warn, tl.loc,
		); err != nil {
			return err
		}
	}

	// 7. Sample Roster Shift Types & 62-day Continental Rotation with realistic hourly rates, AOG, TRV, OT & FER
	type shiftDef struct {
		code, name, cat, color, start, end string
		hours, rate                        float64
		order                              int
	}
	demoShifts := []shiftDef{
		{"M", "Mattina / Early", "WORK", "#38C5DC", "06:00", "14:00", 8, 24, 1},
		{"P", "Pomeriggio / Late", "WORK", "#FFA51F", "14:00", "22:00", 8, 26, 2},
		{"N", "Notte / Night", "NIGHT", "#A855F7", "22:00", "06:00", 8, 32, 3},
		{"D", "Day 12h", "WORK", "#38D94A", "07:00", "19:00", 12, 25, 4},
		{"N12", "Night 12h", "NIGHT", "#818CF8", "19:00", "07:00", 12, 32, 5},
		{"OFF", "Riposo / Off", "OFF", "#475569", "", "", 0, 0, 6},
		{"FER", "Ferie / Leave", "LEAVE", "#10B981", "", "", 0, 0, 7},
		{"MAL", "Malattia / Sick", "SICK", "#FF4D3D", "", "", 0, 0, 8},
		{"TRN", "Corso / Training", "TRAINING", "#06B6D4", "08:30", "17:00", 8, 22, 9},
		{"STB", "Reperibilità / Standby", "STANDBY", "#EAB308", "", "", 0, 0, 10},
		{"AOG", "AOG Mission", "AOG", "#F97316", "", "", 12, 45, 11},
		{"TRV", "Travelling / Trasferta", "TRAVELLING", "#3B82F6", "", "", 8, 20, 12},
		{"OT", "Straordinario / Overtime", "OVERTIME", "#F59E0B", "", "", 8, 38, 13},
	}
	shiftIDs := map[string]int64{}
	shiftMap := map[string]shiftDef{}
	for _, sd := range demoShifts {
		res, err := tx.Exec(`
			INSERT INTO user_shift_types (user_id, code, name, category, color, start_time, end_time, hours, hourly_rate, sort_order)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			demoID, sd.code, sd.name, sd.cat, sd.color, sd.start, sd.end, sd.hours, sd.rate, sd.order,
		)
		if err != nil {
			return err
		}
		sid, _ := res.LastInsertId()
		shiftIDs[sd.code] = sid
		shiftMap[sd.code] = sd
	}

	rotSeq := []string{"M", "M", "P", "P", "N", "N", "OFF", "OFF", "OFF", "OFF"}
	monthStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	for i := 0; i < 62; i++ {
		d := monthStart.AddDate(0, 0, i)
		code := rotSeq[i%len(rotSeq)]
		ot := 0.0
		note := ""
		switch i {
		case 4:
			ot = 2.0
			note = "Turnaround delay +2h OT"
		case 11:
			code = "FER"
			note = "Giorno ferie"
		case 17:
			code = "TRV"
			note = "Posizionamento trasferta MXP"
		case 18:
			code = "AOG"
			note = "AOG recovery A320 — cambio ruota/freno"
		}
		sd := shiftMap[code]
		if _, err := tx.Exec(`
			INSERT INTO user_roster_days (
				user_id, shift_date, shift_type_id, shift_code, shift_name,
				category, color, start_time, end_time, hours, overtime_hours, hourly_rate, notes
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			demoID, d.Format("2006-01-02"), shiftIDs[code], sd.code, sd.name,
			sd.cat, sd.color, sd.start, sd.end, sd.hours, ot, sd.rate, note,
		); err != nil {
			return err
		}
	}

	return tx.Commit()
}

func (s *Service) handleAdminReset(w http.ResponseWriter, r *http.Request) {
	if !s.Opts.Enabled {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": "Account demo disabilitato (DEMO_ENABLED=false)"})
		return
	}
	if err := s.Reset(); err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusInternalServerError)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": "Errore reset account demo: " + err.Error()})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]string{"status": "reset", "message": "Account demo ripristinato con dati di esempio"})
}
