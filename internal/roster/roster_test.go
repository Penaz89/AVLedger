package roster

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"avledger/internal/auth"
	"avledger/internal/db"
)

func TestRosterPatternStatsAndICS(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "roster_test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin")
	svc := NewService(conn, authSvc)

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	svc.RegisterRoutes(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()

	resp, err := http.Post(srv.URL+"/api/auth/login", "application/json", strings.NewReader(`{"username":"admin","password":"admin"}`))
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("login failed: %v", err)
	}
	cookie := resp.Cookies()[0]
	resp.Body.Close()

	doReq := func(method, path, body string) *http.Response {
		req, _ := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
		req.AddCookie(cookie)
		req.Header.Set("Content-Type", "application/json")
		r, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("%s %s: %v", method, path, err)
		}
		return r
	}

	// 1. Seed default types and set a leave day on 2026-12-03
	r := doReq("GET", "/api/roster/types", "")
	r.Body.Close()

	r = doReq("PUT", "/api/roster/days/2026-12-03", `{"shift_code":"FER","notes":"Giorno ferie confermato"}`)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("put leave day: %d", r.StatusCode)
	}
	r.Body.Close()

	// 2. Apply 4-on/4-off pattern for 16 days with preserve_custom=true
	r = doReq("POST", "/api/roster/apply-pattern", `{
		"start_date": "2026-12-01",
		"days_count": 16,
		"sequence": ["D", "D", "N12", "N12", "OFF", "OFF", "OFF", "OFF"],
		"preserve_custom": true
	}`)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("apply pattern: %d", r.StatusCode)
	}
	var patRes map[string]any
	_ = json.NewDecoder(r.Body).Decode(&patRes)
	r.Body.Close()
	if int(patRes["applied"].(float64)) != 15 || int(patRes["skipped"].(float64)) != 1 {
		t.Fatalf("expected 15 applied and 1 skipped (leave preserved), got: %+v", patRes)
	}

	// 3. Verify monthly stats
	r = doReq("GET", "/api/roster/days?year=2026&month=12", "")
	var listRes struct {
		MonthStats PeriodStats `json:"month_stats"`
	}
	_ = json.NewDecoder(r.Body).Decode(&listRes)
	r.Body.Close()
	if listRes.MonthStats.LeaveDays != 1 || listRes.MonthStats.NightShifts != 3 || listRes.MonthStats.TotalHours != 84 {
		t.Fatalf("unexpected month stats: %+v", listRes.MonthStats)
	}

	// 4. Verify ICS export handles overnight shift (N12: 19:00 -> 07:00 next day)
	r = doReq("GET", "/api/roster/export/ics?from=2026-12-01&to=2026-12-10&include_off=false", "")
	if r.StatusCode != http.StatusOK {
		t.Fatalf("export ics: %d", r.StatusCode)
	}
	var ics bytes.Buffer
	_, _ = ics.ReadFrom(r.Body)
	r.Body.Close()
	icsStr := ics.String()
	if !strings.Contains(icsStr, "BEGIN:VCALENDAR") || !strings.Contains(icsStr, "DTSTART:20261204T190000") || !strings.Contains(icsStr, "DTEND:20261205T070000") {
		t.Fatalf("expected overnight N12 shift in ICS, got:\n%s", icsStr)
	}

	// 5. Verify hourly rate propagation and daily/weekly/monthly earnings calculation
	r = doReq("POST", "/api/roster/types", `{"code":"AOG2","name":"AOG Special","category":"AOG","color":"#F97316","hours":10,"hourly_rate":35.5}`)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("create rated type: %d", r.StatusCode)
	}
	r.Body.Close()

	r = doReq("PUT", "/api/roster/days/2026-12-20", `{"shift_code":"AOG2","overtime_hours":2}`)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("put rated day: %d", r.StatusCode)
	}
	var dayOut struct {
		Day RosterDay `json:"day"`
	}
	_ = json.NewDecoder(r.Body).Decode(&dayOut)
	r.Body.Close()
	if dayOut.Day.DayPay != 426 { // (10 + 2) * 35.5 = 426.00
		t.Fatalf("expected day_pay 426, got %.2f", dayOut.Day.DayPay)
	}

	r = doReq("GET", "/api/roster/days?year=2026&month=12", "")
	var earnRes struct {
		MonthStats PeriodStats   `json:"month_stats"`
		MonthWeeks []WeekSummary `json:"month_weeks"`
	}
	_ = json.NewDecoder(r.Body).Decode(&earnRes)
	r.Body.Close()
	if earnRes.MonthStats.TotalPay != 426 || len(earnRes.MonthWeeks) < 4 {
		t.Fatalf("unexpected earnings response: pay=%.2f weeks=%d", earnRes.MonthStats.TotalPay, len(earnRes.MonthWeeks))
	}

	// 6. Verify OFF (Rest) days never count as base hours even if hours=8 is submitted
	r = doReq("POST", "/api/roster/types", `{"code":"RIP","name":"Riposo Custom","category":"OFF","color":"#475569","hours":8,"hourly_rate":25}`)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("create OFF type: %d", r.StatusCode)
	}
	var offTypeRes struct {
		Type ShiftType `json:"type"`
	}
	_ = json.NewDecoder(r.Body).Decode(&offTypeRes)
	r.Body.Close()
	if offTypeRes.Type.Hours != 0 || offTypeRes.Type.HourlyRate != 0 {
		t.Fatalf("expected OFF shift type hours & rate to be forced to 0, got %+v", offTypeRes.Type)
	}

	r = doReq("PUT", "/api/roster/days/2026-12-21", `{"shift_code":"RIP","hours":8,"hourly_rate":25}`)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("put OFF day: %d", r.StatusCode)
	}
	var offDayRes struct {
		Day RosterDay `json:"day"`
	}
	_ = json.NewDecoder(r.Body).Decode(&offDayRes)
	r.Body.Close()
	if offDayRes.Day.Hours != 0 || offDayRes.Day.DayPay != 0 {
		t.Fatalf("expected OFF day hours=0 and pay=0, got %+v", offDayRes.Day)
	}

	// 7. Verify Multiple Shifts on the same day: Day 11h (€25/h) + Overtime 3h (€40/h) = 14h (11 base + 3 OT), €395!
	r = doReq("POST", "/api/roster/types", `{"code":"D11","name":"Day 11h","category":"WORK","color":"#38D94A","hours":11,"hourly_rate":25}`)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("create D11 type: %d", r.StatusCode)
	}
	r.Body.Close()

	r = doReq("POST", "/api/roster/types", `{"code":"OT3","name":"Overtime","category":"OVERTIME","color":"#F59E0B","hours":3,"hourly_rate":40}`)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("create OT3 type: %d", r.StatusCode)
	}
	r.Body.Close()

	r = doReq("PUT", "/api/roster/days/2026-11-10", `{"shift_code":"D11"}`)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("put D11 day: %d", r.StatusCode)
	}
	r.Body.Close()

	r = doReq("POST", "/api/roster/days/2026-11-10", `{"shift_code":"OT3","hours":3,"notes":"Late departure recovery"}`)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("add OT3 same day: %d", r.StatusCode)
	}
	var otAdded struct {
		Day RosterDay `json:"day"`
	}
	_ = json.NewDecoder(r.Body).Decode(&otAdded)
	r.Body.Close()
	if otAdded.Day.ID <= 0 || otAdded.Day.DayPay != 120 {
		t.Fatalf("expected OT3 entry pay 120, got %+v", otAdded.Day)
	}

	r = doReq("GET", "/api/roster/days?year=2026&month=11", "")
	var novRes struct {
		Days       []RosterDay   `json:"days"`
		MonthStats PeriodStats   `json:"month_stats"`
		MonthWeeks []WeekSummary `json:"month_weeks"`
	}
	_ = json.NewDecoder(r.Body).Decode(&novRes)
	r.Body.Close()
	if len(novRes.Days) != 2 || novRes.MonthStats.TotalDays != 1 || novRes.MonthStats.WorkShifts != 1 ||
		novRes.MonthStats.BaseHours != 11 || novRes.MonthStats.OvertimeHours != 3 ||
		novRes.MonthStats.TotalHours != 14 || novRes.MonthStats.TotalPay != 395 {
		t.Fatalf("unexpected multi-shift Nov stats: days=%d stats=%+v", len(novRes.Days), novRes.MonthStats)
	}

	// Update the OT entry to 4h -> €160, total month 15h (11 base + 4 OT), €435
	r = doReq("PUT", "/api/roster/entries/"+strconv.FormatInt(otAdded.Day.ID, 10), `{"shift_code":"OT3","hours":4,"notes":"Extended AOG"}`)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("update OT entry: %d", r.StatusCode)
	}
	r.Body.Close()

	r = doReq("GET", "/api/roster/days?year=2026&month=11", "")
	var novUpdated struct {
		MonthStats PeriodStats `json:"month_stats"`
	}
	_ = json.NewDecoder(r.Body).Decode(&novUpdated)
	r.Body.Close()
	if novUpdated.MonthStats.OvertimeHours != 4 || novUpdated.MonthStats.TotalHours != 15 || novUpdated.MonthStats.TotalPay != 435 {
		t.Fatalf("unexpected updated multi-shift Nov stats: %+v", novUpdated.MonthStats)
	}

	// Verify monthly Roster PDF export contains valid PDF and multi-shift D11 + OT3 entry
	r = doReq("GET", "/api/roster/export/pdf?year=2026&month=11&lang=it&include_pay=1&all_days=1", "")
	if r.StatusCode != http.StatusOK || r.Header.Get("Content-Type") != "application/pdf" {
		t.Fatalf("export roster PDF failed: status=%d ct=%s", r.StatusCode, r.Header.Get("Content-Type"))
	}
	var pdfBuf bytes.Buffer
	_, _ = pdfBuf.ReadFrom(r.Body)
	r.Body.Close()
	if !bytes.HasPrefix(pdfBuf.Bytes(), []byte("%PDF-1.4")) || !bytes.Contains(pdfBuf.Bytes(), []byte("D11 + OT3")) || !bytes.Contains(pdfBuf.Bytes(), []byte("4h")) {
		t.Fatalf("expected valid PDF containing D11 + OT3 and 4h OT, got len=%d", pdfBuf.Len())
	}

	// Verify Spanish Roster PDF export (lang=es)
	r = doReq("GET", "/api/roster/export/pdf?year=2026&month=11&lang=es&include_pay=1&all_days=1", "")
	if r.StatusCode != http.StatusOK || r.Header.Get("Content-Type") != "application/pdf" {
		t.Fatalf("export Spanish roster PDF failed: status=%d ct=%s", r.StatusCode, r.Header.Get("Content-Type"))
	}
	pdfBuf.Reset()
	_, _ = pdfBuf.ReadFrom(r.Body)
	r.Body.Close()
	if !bytes.HasPrefix(pdfBuf.Bytes(), []byte("%PDF-1.4")) || !bytes.Contains(pdfBuf.Bytes(), []byte("PARTE DE HORAS MENSUAL")) || !bytes.Contains(pdfBuf.Bytes(), []byte("NOVIEMBRE 2026")) {
		t.Fatalf("expected valid Spanish PDF containing PARTE DE HORAS MENSUAL and NOVIEMBRE 2026")
	}

	// Verify an OT/Overtime shift whose category was left as WORK still counts as OvertimeHours!
	r = doReq("POST", "/api/roster/types", `{"code":"STR","name":"Overtime Legacy","category":"WORK","color":"#F59E0B","hours":2,"hourly_rate":30}`)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("create legacy WORK OT type: %d", r.StatusCode)
	}
	r.Body.Close()
	r = doReq("POST", "/api/roster/days/2026-11-11", `{"shift_code":"STR","hours":2}`)
	if r.StatusCode != http.StatusCreated {
		t.Fatalf("add legacy OT shift: %d", r.StatusCode)
	}
	r.Body.Close()
	r = doReq("GET", "/api/roster/days?year=2026&month=11", "")
	var novLegacyOT struct {
		MonthStats PeriodStats `json:"month_stats"`
	}
	_ = json.NewDecoder(r.Body).Decode(&novLegacyOT)
	r.Body.Close()
	if novLegacyOT.MonthStats.BaseHours != 11 || novLegacyOT.MonthStats.OvertimeHours != 6 {
		t.Fatalf("expected legacy WORK OT shift to count in OvertimeHours (base=11, ot=6), got %+v", novLegacyOT.MonthStats)
	}
	r = doReq("DELETE", "/api/roster/days/2026-11-11", "")
	r.Body.Close()

	// Delete only the OT entry -> D11 should remain untouched!
	r = doReq("DELETE", "/api/roster/entries/"+strconv.FormatInt(otAdded.Day.ID, 10), "")
	if r.StatusCode != http.StatusOK {
		t.Fatalf("delete OT entry: %d", r.StatusCode)
	}
	r.Body.Close()

	r = doReq("GET", "/api/roster/days?year=2026&month=11", "")
	var novAfter struct {
		Days []RosterDay `json:"days"`
	}
	_ = json.NewDecoder(r.Body).Decode(&novAfter)
	r.Body.Close()
	if len(novAfter.Days) != 1 || novAfter.Days[0].ShiftCode != "D11" {
		t.Fatalf("expected only D11 remaining, got %+v", novAfter.Days)
	}
}

func TestLegacyUniqueRosterMigration(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "legacy_roster.db")
	raw, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("open raw sqlite: %v", err)
	}
	_, err = raw.Exec(`
		CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL);
		INSERT INTO users (id, username) VALUES (1, 'admin');
		CREATE TABLE user_roster_days (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL,
			shift_date TEXT NOT NULL,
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
			UNIQUE(user_id, shift_date)
		);
		INSERT INTO user_roster_days (user_id, shift_date, shift_code, shift_name, category, color, hours, hourly_rate, notes)
		VALUES (1, '2026-12-01', 'D', 'Day Shift', 'WORK', '#38D94A', 11, 25, 'Legacy row');
	`)
	raw.Close()
	if err != nil {
		t.Fatalf("seed legacy table: %v", err)
	}

	conn, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("db.Open migration failed: %v", err)
	}
	defer conn.Close()

	// Should now allow a second shift on 2026-12-01 while preserving the legacy row!
	_, err = conn.Exec(`INSERT INTO user_roster_days (user_id, shift_date, slot, shift_code, hours, hourly_rate, notes) VALUES (1, '2026-12-01', 1, 'OT', 3, 40, 'Extra')`)
	if err != nil {
		t.Fatalf("insert second shift after migration failed: %v", err)
	}
	var count int
	if err := conn.QueryRow(`SELECT COUNT(*) FROM user_roster_days WHERE user_id = 1 AND shift_date = '2026-12-01'`).Scan(&count); err != nil || count != 2 {
		t.Fatalf("expected 2 shifts on migrated day, got count=%d err=%v", count, err)
	}
}
