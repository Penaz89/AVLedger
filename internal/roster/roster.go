package roster

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"avledger/internal/auth"
	"avledger/internal/pdf"
)

var (
	validDateRe = regexp.MustCompile(`^[0-9]{4}-[0-9]{2}-[0-9]{2}$`)
	validHexRe  = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
)

type Service struct {
	DB   *sql.DB
	Auth *auth.Service
}

type ShiftType struct {
	ID         int64   `json:"id"`
	UserID     int64   `json:"user_id"`
	Code       string  `json:"code"`
	Name       string  `json:"name"`
	Category   string  `json:"category"` // WORK, NIGHT, OFF, LEAVE, SICK, TRAINING, STANDBY, AOG, TRAVELLING
	Color      string  `json:"color"`
	StartTime  string  `json:"start_time"`
	EndTime    string  `json:"end_time"`
	Hours      float64 `json:"hours"`
	HourlyRate float64 `json:"hourly_rate"`
	SortOrder  int     `json:"sort_order"`
}

type RosterDay struct {
	ID            int64   `json:"id"`
	UserID        int64   `json:"user_id"`
	ShiftDate     string  `json:"shift_date"` // YYYY-MM-DD
	Slot          int     `json:"slot"`
	ShiftTypeID   *int64  `json:"shift_type_id,omitempty"`
	ShiftCode     string  `json:"shift_code"`
	ShiftName     string  `json:"shift_name"`
	Category      string  `json:"category"`
	Color         string  `json:"color"`
	StartTime     string  `json:"start_time"`
	EndTime       string  `json:"end_time"`
	Hours         float64 `json:"hours"`
	OvertimeHours float64 `json:"overtime_hours"`
	HourlyRate    float64 `json:"hourly_rate"`
	DayPay        float64 `json:"day_pay"`
	Notes         string  `json:"notes"`
}

type ShiftBreakdown struct {
	Code  string  `json:"code"`
	Name  string  `json:"name"`
	Color string  `json:"color"`
	Count int     `json:"count"`
	Hours float64 `json:"hours"`
	Pay   float64 `json:"pay"`
}

type WeekSummary struct {
	From       string  `json:"from"`
	To         string  `json:"to"`
	WorkShifts int     `json:"work_shifts"`
	TotalHours float64 `json:"total_hours"`
	TotalPay   float64 `json:"total_pay"`
}

type PeriodStats struct {
	TotalDays      int              `json:"total_days"`
	WorkShifts     int              `json:"work_shifts"`
	NightShifts    int              `json:"night_shifts"`
	OffDays        int              `json:"off_days"`
	LeaveDays      int              `json:"leave_days"`
	SickDays       int              `json:"sick_days"`
	TrainingDays   int              `json:"training_days"`
	StandbyDays    int              `json:"standby_days"`
	AOGDays        int              `json:"aog_days"`
	TravellingDays int              `json:"travelling_days"`
	BaseHours      float64          `json:"base_hours"`
	OvertimeHours  float64          `json:"overtime_hours"`
	TotalHours     float64          `json:"total_hours"`
	TotalPay       float64          `json:"total_pay"`
	Breakdown      []ShiftBreakdown `json:"breakdown"`
}

type HubSummary struct {
	Today          *RosterDay  `json:"today,omitempty"`
	Tomorrow       *RosterDay  `json:"tomorrow,omitempty"`
	TodayShifts    []RosterDay `json:"today_shifts,omitempty"`
	TomorrowShifts []RosterDay `json:"tomorrow_shifts,omitempty"`
	MonthHours     float64     `json:"month_hours"`
	MonthShifts    int         `json:"month_shifts"`
	MonthNights    int         `json:"month_nights"`
	TotalSaved     int         `json:"total_saved"`
}

func NewService(db *sql.DB, authSvc *auth.Service) *Service {
	return &Service{DB: db, Auth: authSvc}
}

func (s *Service) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/roster/types", s.Auth.RequireAuthModule("roster", s.handleListTypes))
	mux.HandleFunc("POST /api/roster/types", s.Auth.RequireAuthModule("roster", s.handleCreateType))
	mux.HandleFunc("PUT /api/roster/types/{id}", s.Auth.RequireAuthModule("roster", s.handleUpdateType))
	mux.HandleFunc("DELETE /api/roster/types/{id}", s.Auth.RequireAuthModule("roster", s.handleDeleteType))

	mux.HandleFunc("GET /api/roster/days", s.Auth.RequireAuthModule("roster", s.handleListDays))
	mux.HandleFunc("POST /api/roster/days/{date}", s.Auth.RequireAuthModule("roster", s.handleAddDayEntry))
	mux.HandleFunc("PUT /api/roster/days/{date}", s.Auth.RequireAuthModule("roster", s.handleUpsertDay))
	mux.HandleFunc("DELETE /api/roster/days/{date}", s.Auth.RequireAuthModule("roster", s.handleDeleteDay))
	mux.HandleFunc("PUT /api/roster/entries/{id}", s.Auth.RequireAuthModule("roster", s.handleUpdateEntry))
	mux.HandleFunc("DELETE /api/roster/entries/{id}", s.Auth.RequireAuthModule("roster", s.handleDeleteEntry))
	mux.HandleFunc("POST /api/roster/apply-pattern", s.Auth.RequireAuthModule("roster", s.handleApplyPattern))
	mux.HandleFunc("POST /api/roster/clear-range", s.Auth.RequireAuthModule("roster", s.handleClearRange))
	mux.HandleFunc("GET /api/roster/export/ics", s.Auth.RequireAuthModule("roster", s.handleExportICS))
	mux.HandleFunc("GET /api/roster/export/pdf", s.Auth.RequireAuthModule("roster", s.handleExportPDF))
}

func normalizeCategory(cat string) string {
	switch strings.ToUpper(strings.TrimSpace(cat)) {
	case "WORK", "NIGHT", "OFF", "LEAVE", "SICK", "TRAINING", "STANDBY", "AOG", "TRAVELLING", "OVERTIME":
		return strings.ToUpper(strings.TrimSpace(cat))
	default:
		return "WORK"
	}
}

func normalizeColor(col string) string {
	c := strings.TrimSpace(col)
	if validHexRe.MatchString(c) {
		return strings.ToUpper(c)
	}
	return "#38C5DC"
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}

// EnsureDefaultShiftTypes seeds aviation-ready shift templates once for a user with no shift types.
func (s *Service) EnsureDefaultShiftTypes(userID int64) error {
	var count int
	if err := s.DB.QueryRow("SELECT COUNT(*) FROM user_shift_types WHERE user_id = ?", userID).Scan(&count); err != nil {
		return err
	}
	if count > 0 {
		return nil
	}

	defaults := []ShiftType{
		{Code: "M", Name: "Mattina / Early", Category: "WORK", Color: "#38C5DC", StartTime: "06:00", EndTime: "14:00", Hours: 8, SortOrder: 1},
		{Code: "P", Name: "Pomeriggio / Late", Category: "WORK", Color: "#FFA51F", StartTime: "14:00", EndTime: "22:00", Hours: 8, SortOrder: 2},
		{Code: "N", Name: "Notte / Night", Category: "NIGHT", Color: "#A855F7", StartTime: "22:00", EndTime: "06:00", Hours: 8, SortOrder: 3},
		{Code: "D", Name: "Day 12h", Category: "WORK", Color: "#38D94A", StartTime: "07:00", EndTime: "19:00", Hours: 12, SortOrder: 4},
		{Code: "N12", Name: "Night 12h", Category: "NIGHT", Color: "#818CF8", StartTime: "19:00", EndTime: "07:00", Hours: 12, SortOrder: 5},
		{Code: "OFF", Name: "Riposo / Off", Category: "OFF", Color: "#475569", StartTime: "", EndTime: "", Hours: 0, SortOrder: 6},
		{Code: "FER", Name: "Ferie / Leave", Category: "LEAVE", Color: "#10B981", StartTime: "", EndTime: "", Hours: 0, SortOrder: 7},
		{Code: "MAL", Name: "Malattia / Sick", Category: "SICK", Color: "#FF4D3D", StartTime: "", EndTime: "", Hours: 0, SortOrder: 8},
		{Code: "TRN", Name: "Corso / Training", Category: "TRAINING", Color: "#06B6D4", StartTime: "08:30", EndTime: "17:00", Hours: 8, SortOrder: 9},
		{Code: "STB", Name: "Reperibilità / Standby", Category: "STANDBY", Color: "#EAB308", StartTime: "", EndTime: "", Hours: 0, SortOrder: 10},
		{Code: "AOG", Name: "AOG Mission", Category: "AOG", Color: "#F97316", StartTime: "", EndTime: "", Hours: 12, SortOrder: 11},
		{Code: "TRV", Name: "Travelling / Trasferta", Category: "TRAVELLING", Color: "#3B82F6", StartTime: "", EndTime: "", Hours: 8, SortOrder: 12},
		{Code: "OT", Name: "Straordinario / Overtime", Category: "OVERTIME", Color: "#F59E0B", StartTime: "", EndTime: "", Hours: 8, SortOrder: 13},
	}

	for _, st := range defaults {
		_, _ = s.DB.Exec(`
			INSERT OR IGNORE INTO user_shift_types
				(user_id, code, name, category, color, start_time, end_time, hours, sort_order)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			userID, st.Code, st.Name, st.Category, st.Color, st.StartTime, st.EndTime, st.Hours, st.SortOrder,
		)
	}
	return nil
}

func (s *Service) listShiftTypes(userID int64) ([]ShiftType, error) {
	if err := s.EnsureDefaultShiftTypes(userID); err != nil {
		return nil, err
	}
	rows, err := s.DB.Query(`
		SELECT id, user_id, code, name, category, color, start_time, end_time, hours, hourly_rate, sort_order
		FROM user_shift_types
		WHERE user_id = ?
		ORDER BY sort_order ASC, id ASC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []ShiftType{}
	for rows.Next() {
		var st ShiftType
		if rows.Scan(&st.ID, &st.UserID, &st.Code, &st.Name, &st.Category, &st.Color, &st.StartTime, &st.EndTime, &st.Hours, &st.HourlyRate, &st.SortOrder) == nil {
			out = append(out, st)
		}
	}
	return out, nil
}

func (s *Service) handleListTypes(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	types, err := s.listShiftTypes(u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento tipi turno")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"types": types})
}

type shiftTypePayload struct {
	Code       string  `json:"code"`
	Name       string  `json:"name"`
	Category   string  `json:"category"`
	Color      string  `json:"color"`
	StartTime  string  `json:"start_time"`
	EndTime    string  `json:"end_time"`
	Hours      float64 `json:"hours"`
	HourlyRate float64 `json:"hourly_rate"`
}

func (s *Service) handleCreateType(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	var p shiftTypePayload
	if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	p.Code = strings.ToUpper(strings.TrimSpace(p.Code))
	p.Name = strings.TrimSpace(p.Name)
	if p.Code == "" || len(p.Code) > 8 || p.Name == "" {
		writeJSONError(w, http.StatusBadRequest, "Codice (max 8 caratteri) e nome sono obbligatori")
		return
	}
	p.Category = normalizeCategory(p.Category)
	p.Color = normalizeColor(p.Color)
	p.StartTime = strings.TrimSpace(p.StartTime)
	p.EndTime = strings.TrimSpace(p.EndTime)
	if p.Hours < 0 {
		p.Hours = 0
	}
	if p.HourlyRate < 0 {
		p.HourlyRate = 0
	}
	if p.Category == "OFF" {
		p.Hours = 0
		p.HourlyRate = 0
		p.StartTime = ""
		p.EndTime = ""
	}

	var maxOrder int
	_ = s.DB.QueryRow("SELECT COALESCE(MAX(sort_order), 0) FROM user_shift_types WHERE user_id = ?", u.ID).Scan(&maxOrder)

	res, err := s.DB.Exec(`
		INSERT INTO user_shift_types (user_id, code, name, category, color, start_time, end_time, hours, hourly_rate, sort_order)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		u.ID, p.Code, p.Name, p.Category, p.Color, p.StartTime, p.EndTime, round2(p.Hours), round2(p.HourlyRate), maxOrder+1,
	)
	if err != nil {
		writeJSONError(w, http.StatusConflict, "Codice turno già esistente")
		return
	}
	id, _ := res.LastInsertId()
	writeJSON(w, http.StatusCreated, map[string]any{
		"type": ShiftType{
			ID: id, UserID: u.ID, Code: p.Code, Name: p.Name, Category: p.Category,
			Color: p.Color, StartTime: p.StartTime, EndTime: p.EndTime,
			Hours: round2(p.Hours), HourlyRate: round2(p.HourlyRate), SortOrder: maxOrder + 1,
		},
	})
}

func (s *Service) handleUpdateType(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}
	var p shiftTypePayload
	if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	p.Code = strings.ToUpper(strings.TrimSpace(p.Code))
	p.Name = strings.TrimSpace(p.Name)
	if p.Code == "" || len(p.Code) > 8 || p.Name == "" {
		writeJSONError(w, http.StatusBadRequest, "Codice (max 8 caratteri) e nome sono obbligatori")
		return
	}
	p.Category = normalizeCategory(p.Category)
	p.Color = normalizeColor(p.Color)
	p.StartTime = strings.TrimSpace(p.StartTime)
	p.EndTime = strings.TrimSpace(p.EndTime)
	if p.Hours < 0 {
		p.Hours = 0
	}
	if p.HourlyRate < 0 {
		p.HourlyRate = 0
	}
	if p.Category == "OFF" {
		p.Hours = 0
		p.HourlyRate = 0
		p.StartTime = ""
		p.EndTime = ""
	}

	res, err := s.DB.Exec(`
		UPDATE user_shift_types
		SET code = ?, name = ?, category = ?, color = ?, start_time = ?, end_time = ?, hours = ?, hourly_rate = ?
		WHERE id = ? AND user_id = ?`,
		p.Code, p.Name, p.Category, p.Color, p.StartTime, p.EndTime, round2(p.Hours), round2(p.HourlyRate), id, u.ID,
	)
	if err != nil {
		writeJSONError(w, http.StatusConflict, "Codice turno già esistente")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Tipo turno non trovato")
		return
	}

	// Keep color, code & hourly rate consistent on roster days linked to this shift type
	if p.Category == "OFF" {
		_, _ = s.DB.Exec(`
			UPDATE user_roster_days
			SET shift_code = ?, shift_name = ?, category = ?, color = ?, hours = 0, hourly_rate = 0, start_time = '', end_time = ''
			WHERE user_id = ? AND shift_type_id = ?`,
			p.Code, p.Name, p.Category, p.Color, u.ID, id,
		)
	} else {
		_, _ = s.DB.Exec(`
			UPDATE user_roster_days
			SET shift_code = ?, shift_name = ?, category = ?, color = ?, hourly_rate = ?
			WHERE user_id = ? AND shift_type_id = ?`,
			p.Code, p.Name, p.Category, p.Color, round2(p.HourlyRate), u.ID, id,
		)
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "updated"})
}

func (s *Service) handleDeleteType(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}
	res, err := s.DB.Exec("DELETE FROM user_shift_types WHERE id = ? AND user_id = ?", id, u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore eliminazione tipo turno")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Tipo turno non trovato")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *Service) queryDaysRange(userID int64, from, to string) ([]RosterDay, error) {
	rows, err := s.DB.Query(`
		SELECT id, user_id, shift_date, slot, shift_type_id, shift_code, shift_name,
		       category, color, start_time, end_time, hours, overtime_hours, hourly_rate, notes
		FROM user_roster_days
		WHERE user_id = ? AND shift_date >= ? AND shift_date <= ?
		ORDER BY shift_date ASC, slot ASC, id ASC`, userID, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []RosterDay{}
	for rows.Next() {
		var d RosterDay
		var stID sql.NullInt64
		if rows.Scan(
			&d.ID, &d.UserID, &d.ShiftDate, &d.Slot, &stID, &d.ShiftCode, &d.ShiftName,
			&d.Category, &d.Color, &d.StartTime, &d.EndTime, &d.Hours, &d.OvertimeHours, &d.HourlyRate, &d.Notes,
		) == nil {
			if stID.Valid {
				v := stID.Int64
				d.ShiftTypeID = &v
			}
			if d.Category == "OFF" {
				d.Hours = 0
			}
			d.DayPay = round2((d.Hours + d.OvertimeHours) * d.HourlyRate)
			out = append(out, d)
		}
	}
	return out, nil
}

func isOvertimeEntry(d RosterDay) bool {
	if d.Category == "OFF" {
		return false
	}
	if strings.EqualFold(d.Category, "OVERTIME") {
		return true
	}
	code := strings.ToUpper(strings.TrimSpace(d.ShiftCode))
	if code == "OT" || code == "OVT" || code == "STR" {
		return true
	}
	name := strings.ToLower(strings.TrimSpace(d.ShiftName))
	return strings.Contains(name, "overtime") || strings.Contains(name, "straordinar") || strings.Contains(name, "horas extra")
}

func computePeriodStats(days []RosterDay) PeriodStats {
	st := PeriodStats{Breakdown: []ShiftBreakdown{}}
	byCode := map[string]*ShiftBreakdown{}
	order := []string{}
	seenDates := map[string]bool{}
	workDates := map[string]bool{}
	otDates := map[string]bool{}

	for _, d := range days {
		if !seenDates[d.ShiftDate] {
			seenDates[d.ShiftDate] = true
			st.TotalDays++
		}
		baseH := d.Hours
		if d.Category == "OFF" {
			baseH = 0
		}
		if isOvertimeEntry(d) {
			st.OvertimeHours += baseH + d.OvertimeHours
		} else {
			st.BaseHours += baseH
			st.OvertimeHours += d.OvertimeHours
		}
		dayPay := round2((baseH + d.OvertimeHours) * d.HourlyRate)
		st.TotalPay += dayPay

		switch d.Category {
		case "NIGHT":
			workDates[d.ShiftDate] = true
			st.NightShifts++
		case "WORK":
			workDates[d.ShiftDate] = true
		case "OFF":
			st.OffDays++
		case "LEAVE":
			st.LeaveDays++
		case "SICK":
			st.SickDays++
		case "TRAINING":
			st.TrainingDays++
		case "STANDBY":
			st.StandbyDays++
		case "AOG":
			workDates[d.ShiftDate] = true
			st.AOGDays++
		case "TRAVELLING":
			st.TravellingDays++
		case "OVERTIME":
			otDates[d.ShiftDate] = true
		}

		if d.ShiftCode != "" {
			b, ok := byCode[d.ShiftCode]
			if !ok {
				b = &ShiftBreakdown{Code: d.ShiftCode, Name: d.ShiftName, Color: d.Color}
				byCode[d.ShiftCode] = b
				order = append(order, d.ShiftCode)
			}
			b.Count++
			b.Hours = round2(b.Hours + baseH + d.OvertimeHours)
			b.Pay = round2(b.Pay + dayPay)
		}
	}
	// Count unique working shift days (an OT-only day counts as a shift; D + OT on the same day counts as 1 work shift)
	for dt := range otDates {
		workDates[dt] = true
	}
	st.WorkShifts = len(workDates)

	st.BaseHours = round2(st.BaseHours)
	st.OvertimeHours = round2(st.OvertimeHours)
	st.TotalHours = round2(st.BaseHours + st.OvertimeHours)
	st.TotalPay = round2(st.TotalPay)

	for _, code := range order {
		st.Breakdown = append(st.Breakdown, *byCode[code])
	}
	return st
}

func mondayOf(t time.Time) time.Time {
	offset := (int(t.Weekday()) + 6) % 7 // Monday=0 .. Sunday=6
	return time.Date(t.Year(), t.Month(), t.Day()-offset, 0, 0, 0, 0, time.UTC)
}

func computeMonthWeeks(year, month int, days []RosterDay) []WeekSummary {
	byDate := make(map[string][]RosterDay, len(days))
	for _, d := range days {
		byDate[d.ShiftDate] = append(byDate[d.ShiftDate], d)
	}
	monthStart := time.Date(year, time.Month(month), 1, 0, 0, 0, 0, time.UTC)
	monthEnd := monthStart.AddDate(0, 1, -1)

	weeks := []WeekSummary{}
	cur := monthStart
	for !cur.After(monthEnd) {
		offset := (int(cur.Weekday()) + 6) % 7
		wEnd := cur.AddDate(0, 0, 6-offset)
		if wEnd.After(monthEnd) {
			wEnd = monthEnd
		}
		var ws WeekSummary
		ws.From = cur.Format("2006-01-02")
		ws.To = wEnd.Format("2006-01-02")
		for d := cur; !d.After(wEnd); d = d.AddDate(0, 0, 1) {
			recs := byDate[d.Format("2006-01-02")]
			dayWorked := false
			for _, rec := range recs {
				if rec.Category == "WORK" || rec.Category == "NIGHT" || rec.Category == "AOG" || rec.Category == "OVERTIME" {
					dayWorked = true
				}
				recH := rec.Hours
				if rec.Category == "OFF" {
					recH = 0
				}
				ws.TotalHours += recH + rec.OvertimeHours
				ws.TotalPay += (recH + rec.OvertimeHours) * rec.HourlyRate
			}
			if dayWorked {
				ws.WorkShifts++
			}
		}
		ws.TotalHours = round2(ws.TotalHours)
		ws.TotalPay = round2(ws.TotalPay)
		weeks = append(weeks, ws)
		cur = wEnd.AddDate(0, 0, 1)
	}
	return weeks
}

func (s *Service) handleListDays(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	q := r.URL.Query()
	now := time.Now()

	year, err := strconv.Atoi(q.Get("year"))
	if err != nil || year < 2000 || year > 2100 {
		year = now.Year()
	}
	month, err := strconv.Atoi(q.Get("month"))
	if err != nil || month < 1 || month > 12 {
		month = int(now.Month())
	}

	types, err := s.listShiftTypes(u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento tipi turno")
		return
	}

	monthStart := time.Date(year, time.Month(month), 1, 0, 0, 0, 0, time.UTC)
	monthEnd := monthStart.AddDate(0, 1, -1)
	monthDays, err := s.queryDaysRange(u.ID, monthStart.Format("2006-01-02"), monthEnd.Format("2006-01-02"))
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento calendario")
		return
	}

	yearStart := fmt.Sprintf("%04d-01-01", year)
	yearEnd := fmt.Sprintf("%04d-12-31", year)
	yearDays, err := s.queryDaysRange(u.ID, yearStart, yearEnd)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento statistiche annuali")
		return
	}

	// Current Monday-Sunday week + Today earnings (aggregating all shifts on today)
	curMon := mondayOf(now)
	curSun := curMon.AddDate(0, 0, 6)
	curWeekDays, _ := s.queryDaysRange(u.ID, curMon.Format("2006-01-02"), curSun.Format("2006-01-02"))
	curWeekSt := computePeriodStats(curWeekDays)
	todayStr := now.Format("2006-01-02")
	var todayDay *RosterDay
	todayShifts := []RosterDay{}
	todayHours := 0.0
	todayPay := 0.0
	for i := range curWeekDays {
		if curWeekDays[i].ShiftDate == todayStr {
			d := curWeekDays[i]
			if todayDay == nil {
				todayDay = &d
			}
			todayShifts = append(todayShifts, d)
			todayHours += d.Hours + d.OvertimeHours
			todayPay += d.DayPay
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"year":         year,
		"month":        month,
		"types":        types,
		"days":         monthDays,
		"today":        todayDay,
		"today_shifts": todayShifts,
		"today_hours":  round2(todayHours),
		"today_pay":    round2(todayPay),
		"cur_week": WeekSummary{
			From:       curMon.Format("2006-01-02"),
			To:         curSun.Format("2006-01-02"),
			WorkShifts: curWeekSt.WorkShifts,
			TotalHours: curWeekSt.TotalHours,
			TotalPay:   curWeekSt.TotalPay,
		},
		"month_weeks": computeMonthWeeks(year, month, monthDays),
		"month_stats": computePeriodStats(monthDays),
		"year_stats":  computePeriodStats(yearDays),
	})
}

type upsertDayPayload struct {
	ShiftTypeID   *int64   `json:"shift_type_id"`
	ShiftCode     string   `json:"shift_code"`
	ShiftName     string   `json:"shift_name"`
	Category      string   `json:"category"`
	Color         string   `json:"color"`
	StartTime     *string  `json:"start_time"`
	EndTime       *string  `json:"end_time"`
	Hours         *float64 `json:"hours"`
	OvertimeHours float64  `json:"overtime_hours"`
	HourlyRate    *float64 `json:"hourly_rate"`
	Notes         string   `json:"notes"`
}

func (s *Service) findShiftType(userID int64, id *int64, code string) (*ShiftType, bool) {
	var st ShiftType
	var err error
	if id != nil && *id > 0 {
		err = s.DB.QueryRow(`
			SELECT id, user_id, code, name, category, color, start_time, end_time, hours, hourly_rate, sort_order
			FROM user_shift_types WHERE id = ? AND user_id = ?`, *id, userID,
		).Scan(&st.ID, &st.UserID, &st.Code, &st.Name, &st.Category, &st.Color, &st.StartTime, &st.EndTime, &st.Hours, &st.HourlyRate, &st.SortOrder)
	} else if strings.TrimSpace(code) != "" {
		err = s.DB.QueryRow(`
			SELECT id, user_id, code, name, category, color, start_time, end_time, hours, hourly_rate, sort_order
			FROM user_shift_types WHERE user_id = ? AND UPPER(code) = UPPER(?)`, userID, strings.TrimSpace(code),
		).Scan(&st.ID, &st.UserID, &st.Code, &st.Name, &st.Category, &st.Color, &st.StartTime, &st.EndTime, &st.Hours, &st.HourlyRate, &st.SortOrder)
	} else {
		return nil, false
	}
	if err != nil {
		return nil, false
	}
	return &st, true
}

func (s *Service) buildDayFromPayload(userID int64, dateStr string, p upsertDayPayload) RosterDay {
	d := RosterDay{
		UserID:        userID,
		ShiftDate:     dateStr,
		OvertimeHours: round2(math.Max(0, p.OvertimeHours)),
		Notes:         strings.TrimSpace(p.Notes),
	}

	if st, ok := s.findShiftType(userID, p.ShiftTypeID, p.ShiftCode); ok {
		d.ShiftTypeID = &st.ID
		d.ShiftCode = st.Code
		d.ShiftName = st.Name
		d.Category = st.Category
		d.Color = st.Color
		d.StartTime = st.StartTime
		d.EndTime = st.EndTime
		d.Hours = st.Hours
		d.HourlyRate = st.HourlyRate
	} else {
		d.ShiftCode = strings.ToUpper(strings.TrimSpace(p.ShiftCode))
		d.ShiftName = strings.TrimSpace(p.ShiftName)
		if d.ShiftName == "" {
			d.ShiftName = d.ShiftCode
		}
		d.Category = normalizeCategory(p.Category)
		d.Color = normalizeColor(p.Color)
	}

	if p.StartTime != nil {
		d.StartTime = strings.TrimSpace(*p.StartTime)
	}
	if p.EndTime != nil {
		d.EndTime = strings.TrimSpace(*p.EndTime)
	}
	if p.Hours != nil && *p.Hours >= 0 {
		d.Hours = round2(*p.Hours)
	}
	if p.HourlyRate != nil && *p.HourlyRate >= 0 {
		d.HourlyRate = round2(*p.HourlyRate)
	}
	if d.Category == "OFF" {
		d.Hours = 0
	}
	d.DayPay = round2((d.Hours + d.OvertimeHours) * d.HourlyRate)
	return d
}

// handleUpsertDay updates or creates the primary (slot=0) shift for a date (used by Paint Mode & legacy calls).
func (s *Service) handleUpsertDay(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	dateStr := strings.TrimSpace(r.PathValue("date"))
	if !validDateRe.MatchString(dateStr) {
		writeJSONError(w, http.StatusBadRequest, "Data non valida (YYYY-MM-DD)")
		return
	}

	var p upsertDayPayload
	if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	d := s.buildDayFromPayload(u.ID, dateStr, p)
	if d.ShiftCode == "" && d.Notes == "" && d.OvertimeHours == 0 {
		_, _ = s.DB.Exec("DELETE FROM user_roster_days WHERE user_id = ? AND shift_date = ?", u.ID, dateStr)
		writeJSON(w, http.StatusOK, map[string]any{"status": "cleared"})
		return
	}

	var existingID int64
	err := s.DB.QueryRow(
		"SELECT id FROM user_roster_days WHERE user_id = ? AND shift_date = ? ORDER BY slot ASC, id ASC LIMIT 1",
		u.ID, dateStr,
	).Scan(&existingID)

	if err == nil && existingID > 0 {
		_, err = s.DB.Exec(`
			UPDATE user_roster_days SET
				shift_type_id = ?, shift_code = ?, shift_name = ?,
				category = ?, color = ?, start_time = ?, end_time = ?,
				hours = ?, overtime_hours = ?, hourly_rate = ?, notes = ?,
				updated_at = CURRENT_TIMESTAMP
			WHERE id = ? AND user_id = ?`,
			d.ShiftTypeID, d.ShiftCode, d.ShiftName,
			d.Category, d.Color, d.StartTime, d.EndTime,
			d.Hours, d.OvertimeHours, d.HourlyRate, d.Notes,
			existingID, u.ID,
		)
		d.ID = existingID
	} else {
		var res sql.Result
		res, err = s.DB.Exec(`
			INSERT INTO user_roster_days (
				user_id, shift_date, slot, shift_type_id, shift_code, shift_name,
				category, color, start_time, end_time, hours, overtime_hours, hourly_rate, notes, updated_at
			) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
			u.ID, d.ShiftDate, d.ShiftTypeID, d.ShiftCode, d.ShiftName,
			d.Category, d.Color, d.StartTime, d.EndTime, d.Hours, d.OvertimeHours, d.HourlyRate, d.Notes,
		)
		if err == nil {
			d.ID, _ = res.LastInsertId()
		}
	}
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio turno")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"day": d})
}

// handleAddDayEntry appends an additional shift (e.g. Overtime, Standby, second shift) onto the same date.
func (s *Service) handleAddDayEntry(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	dateStr := strings.TrimSpace(r.PathValue("date"))
	if !validDateRe.MatchString(dateStr) {
		writeJSONError(w, http.StatusBadRequest, "Data non valida (YYYY-MM-DD)")
		return
	}

	var p upsertDayPayload
	if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	d := s.buildDayFromPayload(u.ID, dateStr, p)
	if d.ShiftCode == "" {
		writeJSONError(w, http.StatusBadRequest, "Seleziona un turno da aggiungere")
		return
	}

	var maxSlot int
	_ = s.DB.QueryRow(
		"SELECT COALESCE(MAX(slot), -1) FROM user_roster_days WHERE user_id = ? AND shift_date = ?",
		u.ID, dateStr,
	).Scan(&maxSlot)
	d.Slot = maxSlot + 1

	res, err := s.DB.Exec(`
		INSERT INTO user_roster_days (
			user_id, shift_date, slot, shift_type_id, shift_code, shift_name,
			category, color, start_time, end_time, hours, overtime_hours, hourly_rate, notes, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
		u.ID, d.ShiftDate, d.Slot, d.ShiftTypeID, d.ShiftCode, d.ShiftName,
		d.Category, d.Color, d.StartTime, d.EndTime, d.Hours, d.OvertimeHours, d.HourlyRate, d.Notes,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore aggiunta turno")
		return
	}
	d.ID, _ = res.LastInsertId()
	writeJSON(w, http.StatusCreated, map[string]any{"day": d})
}

// handleUpdateEntry edits a specific shift entry by ID without affecting sibling shifts on the same date.
func (s *Service) handleUpdateEntry(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	var dateStr string
	var slot int
	if err := s.DB.QueryRow(
		"SELECT shift_date, slot FROM user_roster_days WHERE id = ? AND user_id = ?", id, u.ID,
	).Scan(&dateStr, &slot); err != nil {
		writeJSONError(w, http.StatusNotFound, "Turno non trovato")
		return
	}

	var p upsertDayPayload
	if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	d := s.buildDayFromPayload(u.ID, dateStr, p)
	d.ID = id
	d.Slot = slot

	if _, err := s.DB.Exec(`
		UPDATE user_roster_days SET
			shift_type_id = ?, shift_code = ?, shift_name = ?,
			category = ?, color = ?, start_time = ?, end_time = ?,
			hours = ?, overtime_hours = ?, hourly_rate = ?, notes = ?,
			updated_at = CURRENT_TIMESTAMP
		WHERE id = ? AND user_id = ?`,
		d.ShiftTypeID, d.ShiftCode, d.ShiftName,
		d.Category, d.Color, d.StartTime, d.EndTime,
		d.Hours, d.OvertimeHours, d.HourlyRate, d.Notes,
		id, u.ID,
	); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore aggiornamento turno")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"day": d})
}

// handleDeleteEntry deletes a single shift entry by ID while keeping any other shifts on that same day.
func (s *Service) handleDeleteEntry(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}
	res, err := s.DB.Exec("DELETE FROM user_roster_days WHERE id = ? AND user_id = ?", id, u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore eliminazione turno")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Turno non trovato")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *Service) handleDeleteDay(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	dateStr := strings.TrimSpace(r.PathValue("date"))
	if !validDateRe.MatchString(dateStr) {
		writeJSONError(w, http.StatusBadRequest, "Data non valida")
		return
	}
	_, _ = s.DB.Exec("DELETE FROM user_roster_days WHERE user_id = ? AND shift_date = ?", u.ID, dateStr)
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

type applyPatternPayload struct {
	StartDate      string   `json:"start_date"` // YYYY-MM-DD
	DaysCount      int      `json:"days_count"` // 1..731 (up to 2 years)
	Sequence       []string `json:"sequence"`   // shift codes e.g. ["D","D","N12","N12","OFF","OFF","OFF","OFF"]
	PreserveCustom bool     `json:"preserve_custom"`
}

func (s *Service) handleApplyPattern(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	var p applyPatternPayload
	if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	if !validDateRe.MatchString(p.StartDate) {
		writeJSONError(w, http.StatusBadRequest, "Data di inizio non valida")
		return
	}
	if len(p.Sequence) == 0 || len(p.Sequence) > 60 {
		writeJSONError(w, http.StatusBadRequest, "La sequenza deve avere tra 1 e 60 giorni")
		return
	}
	if p.DaysCount < 1 || p.DaysCount > 731 {
		writeJSONError(w, http.StatusBadRequest, "Durata non valida (da 1 a 731 giorni / 2 anni)")
		return
	}

	startTime, err := time.Parse("2006-01-02", p.StartDate)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "Data di inizio non valida")
		return
	}

	types, err := s.listShiftTypes(u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento tipi turno")
		return
	}
	byCode := map[string]ShiftType{}
	for _, st := range types {
		byCode[strings.ToUpper(st.Code)] = st
	}

	resolved := make([]*ShiftType, len(p.Sequence))
	for i, code := range p.Sequence {
		c := strings.ToUpper(strings.TrimSpace(code))
		if c == "" || c == "-" {
			resolved[i] = nil
			continue
		}
		st, ok := byCode[c]
		if !ok {
			writeJSONError(w, http.StatusBadRequest, fmt.Sprintf("Codice turno sconosciuto nella sequenza: %q", code))
			return
		}
		stCopy := st
		resolved[i] = &stCopy
	}

	endDate := startTime.AddDate(0, 0, p.DaysCount-1)
	protected := map[string]bool{}
	if p.PreserveCustom {
		existing, _ := s.queryDaysRange(u.ID, startTime.Format("2006-01-02"), endDate.Format("2006-01-02"))
		for _, ex := range existing {
			if ex.Category == "LEAVE" || ex.Category == "SICK" || ex.Category == "AOG" || ex.Category == "TRAVELLING" || ex.Category == "OVERTIME" || ex.Notes != "" || ex.OvertimeHours > 0 {
				protected[ex.ShiftDate] = true
			}
		}
	}

	tx, err := s.DB.Begin()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore database")
		return
	}
	defer func() { _ = tx.Rollback() }()

	stmtInsert, err := tx.Prepare(`
		INSERT INTO user_roster_days (
			user_id, shift_date, slot, shift_type_id, shift_code, shift_name,
			category, color, start_time, end_time, hours, overtime_hours, hourly_rate, notes, updated_at
		) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, '', CURRENT_TIMESTAMP)`)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore preparazione query")
		return
	}
	defer stmtInsert.Close()

	applied := 0
	skipped := 0
	for i := 0; i < p.DaysCount; i++ {
		dStr := startTime.AddDate(0, 0, i).Format("2006-01-02")
		if protected[dStr] {
			skipped++
			continue
		}
		// Replace existing entries for this day cleanly
		_, _ = tx.Exec("DELETE FROM user_roster_days WHERE user_id = ? AND shift_date = ?", u.ID, dStr)
		st := resolved[i%len(resolved)]
		if st == nil {
			continue
		}
		stHours := st.Hours
		stRate := st.HourlyRate
		if st.Category == "OFF" {
			stHours = 0
			stRate = 0
		}
		if _, err := stmtInsert.Exec(
			u.ID, dStr, st.ID, st.Code, st.Name,
			st.Category, st.Color, st.StartTime, st.EndTime, stHours, stRate,
		); err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore applicazione rotazione")
			return
		}
		applied++
	}

	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio rotazione")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"applied": applied,
		"skipped": skipped,
		"from":    p.StartDate,
		"to":      endDate.Format("2006-01-02"),
	})
}

type clearRangePayload struct {
	From string `json:"from"`
	To   string `json:"to"`
}

func (s *Service) handleClearRange(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	var p clearRangePayload
	if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	if !validDateRe.MatchString(p.From) || !validDateRe.MatchString(p.To) {
		writeJSONError(w, http.StatusBadRequest, "Intervallo date non valido")
		return
	}
	res, err := s.DB.Exec(
		"DELETE FROM user_roster_days WHERE user_id = ? AND shift_date >= ? AND shift_date <= ?",
		u.ID, p.From, p.To,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore pulizia periodo")
		return
	}
	n, _ := res.RowsAffected()
	writeJSON(w, http.StatusOK, map[string]any{"deleted": n})
}

// ComputeHubSummary returns today's & tomorrow's shift plus current-month totals for the Hub.
func (s *Service) ComputeHubSummary(userID int64) (HubSummary, error) {
	now := time.Now()
	todayStr := now.Format("2006-01-02")
	tomorrowStr := now.AddDate(0, 0, 1).Format("2006-01-02")

	monthStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	monthEnd := monthStart.AddDate(0, 1, -1)

	from := monthStart.Format("2006-01-02")
	to := monthEnd.Format("2006-01-02")
	if tomorrowStr > to {
		to = tomorrowStr
	}

	days, err := s.queryDaysRange(userID, from, to)
	if err != nil {
		return HubSummary{}, err
	}

	var sum HubSummary
	_ = s.DB.QueryRow("SELECT COUNT(*) FROM user_roster_days WHERE user_id = ?", userID).Scan(&sum.TotalSaved)

	monthOnly := []RosterDay{}
	monthEndStr := monthEnd.Format("2006-01-02")
	for _, d := range days {
		dCopy := d
		if d.ShiftDate == todayStr {
			if sum.Today == nil {
				sum.Today = &dCopy
			}
			sum.TodayShifts = append(sum.TodayShifts, dCopy)
		}
		if d.ShiftDate == tomorrowStr {
			if sum.Tomorrow == nil {
				sum.Tomorrow = &dCopy
			}
			sum.TomorrowShifts = append(sum.TomorrowShifts, dCopy)
		}
		if d.ShiftDate <= monthEndStr {
			monthOnly = append(monthOnly, d)
		}
	}

	mst := computePeriodStats(monthOnly)
	sum.MonthHours = mst.TotalHours
	sum.MonthShifts = mst.WorkShifts
	sum.MonthNights = mst.NightShifts
	return sum, nil
}

// handleExportICS generates a standard RFC 5545 .ics calendar file compatible with Apple Calendar & Google Calendar.
func (s *Service) handleExportICS(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	q := r.URL.Query()
	now := time.Now()

	from := strings.TrimSpace(q.Get("from"))
	to := strings.TrimSpace(q.Get("to"))
	if !validDateRe.MatchString(from) {
		from = time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
	}
	if !validDateRe.MatchString(to) {
		to = now.AddDate(1, 0, 0).Format("2006-01-02")
	}
	includeOff := strings.EqualFold(q.Get("include_off"), "true") || q.Get("include_off") == "1"

	days, err := s.queryDaysRange(u.ID, from, to)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore export calendario ICS")
		return
	}

	var b strings.Builder
	b.WriteString("BEGIN:VCALENDAR\r\n")
	b.WriteString("VERSION:2.0\r\n")
	b.WriteString("PRODID:-//AVLedger//Roster Shift Calendar//EN\r\n")
	b.WriteString("CALSCALE:GREGORIAN\r\n")
	b.WriteString("METHOD:PUBLISH\r\n")
	b.WriteString("X-WR-CALNAME:AVLedger Roster\r\n")

	stamp := time.Now().UTC().Format("20060102T150405Z")
	for _, d := range days {
		if !includeOff && d.Category == "OFF" && d.Notes == "" && d.OvertimeHours == 0 {
			continue
		}
		dayTime, err := time.Parse("2006-01-02", d.ShiftDate)
		if err != nil {
			continue
		}

		summary := d.ShiftCode
		if d.ShiftName != "" && !strings.EqualFold(d.ShiftName, d.ShiftCode) {
			summary = fmt.Sprintf("[%s] %s", d.ShiftCode, d.ShiftName)
		}
		if d.OvertimeHours > 0 {
			summary += fmt.Sprintf(" (+%gh OT)", d.OvertimeHours)
		}

		var descParts []string
		if d.Hours > 0 {
			descParts = append(descParts, fmt.Sprintf("Hours: %gh", d.Hours))
		}
		if d.OvertimeHours > 0 {
			descParts = append(descParts, fmt.Sprintf("Overtime: +%gh", d.OvertimeHours))
		}
		if d.Notes != "" {
			descParts = append(descParts, d.Notes)
		}

		b.WriteString("BEGIN:VEVENT\r\n")
		fmt.Fprintf(&b, "UID:avledger-roster-%d-%s-%d@avledger.app\r\n", u.ID, d.ShiftDate, d.ID)
		fmt.Fprintf(&b, "DTSTAMP:%s\r\n", stamp)

		if d.StartTime != "" && d.EndTime != "" && len(d.StartTime) == 5 && len(d.EndTime) == 5 {
			startCompact := strings.ReplaceAll(d.StartTime, ":", "") + "00"
			endCompact := strings.ReplaceAll(d.EndTime, ":", "") + "00"
			endDay := dayTime
			// Overnight shift (e.g., 22:00 -> 06:00) ends on the next calendar day
			if d.EndTime <= d.StartTime {
				endDay = dayTime.AddDate(0, 0, 1)
			}
			fmt.Fprintf(&b, "DTSTART:%sT%s\r\n", dayTime.Format("20060102"), startCompact)
			fmt.Fprintf(&b, "DTEND:%sT%s\r\n", endDay.Format("20060102"), endCompact)
		} else {
			fmt.Fprintf(&b, "DTSTART;VALUE=DATE:%s\r\n", dayTime.Format("20060102"))
			fmt.Fprintf(&b, "DTEND;VALUE=DATE:%s\r\n", dayTime.AddDate(0, 0, 1).Format("20060102"))
		}

		fmt.Fprintf(&b, "SUMMARY:%s\r\n", escapeICS(summary))
		if len(descParts) > 0 {
			fmt.Fprintf(&b, "DESCRIPTION:%s\r\n", escapeICS(strings.Join(descParts, "\n")))
		}
		b.WriteString("END:VEVENT\r\n")
	}

	b.WriteString("END:VCALENDAR\r\n")

	filename := fmt.Sprintf("AVLedger_Roster_%s_%s.ics", from, to)
	w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(b.String()))
}

var dowShortIT = []string{"Dom", "Lun", "Mar", "Mer", "Gio", "Ven", "Sab"}
var dowShortEN = []string{"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}
var dowShortES = []string{"Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"}

var defaultShiftNameI18n = map[string][3]string{
	"mattina / early":          {"Mattina", "Early", "Mañana"},
	"pomeriggio / late":        {"Pomeriggio", "Late", "Tarde"},
	"notte / night":            {"Notte", "Night", "Noche"},
	"day 12h":                  {"Diurno 12h", "Day 12h", "Diurno 12h"},
	"night 12h":                {"Notturno 12h", "Night 12h", "Nocturno 12h"},
	"riposo / off":             {"Riposo", "Off", "Libre / Off"},
	"ferie / leave":            {"Ferie", "Leave", "Vacaciones"},
	"malattia / sick":          {"Malattia", "Sick", "Baja médica"},
	"corso / training":         {"Corso / Training", "Training", "Curso / Formación"},
	"reperibilità / standby":   {"Reperibilità", "Standby", "Guardia / Standby"},
	"aog mission":              {"Missione AOG", "AOG Mission", "Misión AOG"},
	"travelling / trasferta":   {"Trasferta", "Travelling", "Desplazamiento"},
	"straordinario / overtime": {"Straordinario (OT)", "Overtime (OT)", "Horas extra (OT)"},
}

func localizeShiftNamePDF(name, lang string) string {
	raw := strings.TrimSpace(name)
	if raw == "" {
		return ""
	}
	if tr, ok := defaultShiftNameI18n[strings.ToLower(raw)]; ok {
		switch lang {
		case "en":
			return tr[1]
		case "es":
			return tr[2]
		default:
			return tr[0]
		}
	}
	return raw
}

// handleExportPDF generates an A4 Portrait monthly timesheet & overtime PDF report.
func (s *Service) handleExportPDF(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	q := r.URL.Query()
	now := time.Now()

	year, err := strconv.Atoi(q.Get("year"))
	if err != nil || year < 2000 || year > 2100 {
		year = now.Year()
	}
	month, err := strconv.Atoi(q.Get("month"))
	if err != nil || month < 1 || month > 12 {
		month = int(now.Month())
	}
	lang := strings.ToLower(strings.TrimSpace(q.Get("lang")))
	if lang != "en" && lang != "es" {
		lang = "it"
	}
	allDays := q.Get("all_days") != "0" && !strings.EqualFold(q.Get("all_days"), "false")
	includePay := q.Get("include_pay") != "0" && !strings.EqualFold(q.Get("include_pay"), "false")
	disposition := "attachment"
	if strings.EqualFold(q.Get("disposition"), "inline") {
		disposition = "inline"
	}

	monthStart := time.Date(year, time.Month(month), 1, 0, 0, 0, 0, time.UTC)
	monthEnd := monthStart.AddDate(0, 1, -1)
	totalMonthDays := monthEnd.Day()

	monthDays, err := s.queryDaysRange(u.ID, monthStart.Format("2006-01-02"), monthEnd.Format("2006-01-02"))
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento roster per PDF")
		return
	}

	mst := computePeriodStats(monthDays)
	weeks := computeMonthWeeks(year, month, monthDays)

	byDate := make(map[string][]RosterDay, totalMonthDays)
	for _, d := range monthDays {
		byDate[d.ShiftDate] = append(byDate[d.ShiftDate], d)
	}

	dowNames := dowShortIT
	switch lang {
	case "en":
		dowNames = dowShortEN
	case "es":
		dowNames = dowShortES
	}

	pdfDays := make([]pdf.RosterDayRow, 0, totalMonthDays)
	for dayNum := 1; dayNum <= totalMonthDays; dayNum++ {
		dt := time.Date(year, time.Month(month), dayNum, 0, 0, 0, 0, time.UTC)
		iso := dt.Format("2006-01-02")
		entries := byDate[iso]
		if !allDays && len(entries) == 0 {
			continue
		}

		wd := dt.Weekday()
		row := pdf.RosterDayRow{
			Date:      iso,
			Weekday:   dowNames[wd],
			IsWeekend: wd == time.Saturday || wd == time.Sunday,
		}

		if len(entries) > 0 {
			var codes, descs, notes []string
			for _, e := range entries {
				codes = append(codes, e.ShiftCode)
				desc := localizeShiftNamePDF(e.ShiftName, lang)
				if desc == "" {
					desc = e.ShiftCode
				}
				if e.StartTime != "" && e.EndTime != "" {
					desc = fmt.Sprintf("%s (%s-%s)", desc, e.StartTime, e.EndTime)
				}
				descs = append(descs, desc)

				if e.Category != "OFF" {
					if isOvertimeEntry(e) {
						row.OTHours += e.Hours + e.OvertimeHours
					} else {
						row.BaseHours += e.Hours
						row.OTHours += e.OvertimeHours
					}
					row.DayPay += e.DayPay
				}
				if strings.TrimSpace(e.Notes) != "" {
					notes = append(notes, strings.TrimSpace(e.Notes))
				}
			}
			row.ShiftCodes = strings.Join(codes, " + ")
			row.Description = strings.Join(descs, " + ")
			row.BaseHours = round2(row.BaseHours)
			row.OTHours = round2(row.OTHours)
			row.TotalHours = round2(row.BaseHours + row.OTHours)
			row.DayPay = round2(row.DayPay)
			row.Notes = strings.Join(notes, "; ")
		}

		pdfDays = append(pdfDays, row)
	}

	pdfBreakdown := make([]pdf.RosterBreakdownRow, 0, len(mst.Breakdown))
	for _, b := range mst.Breakdown {
		pdfBreakdown = append(pdfBreakdown, pdf.RosterBreakdownRow{
			Code:  b.Code,
			Name:  localizeShiftNamePDF(b.Name, lang),
			Count: b.Count,
			Hours: b.Hours,
			Pay:   b.Pay,
		})
	}

	pdfWeeks := make([]pdf.RosterWeekRow, 0, len(weeks))
	for i, wk := range weeks {
		rng := fmt.Sprintf("%s/%s-%s/%s", wk.From[8:10], wk.From[5:7], wk.To[8:10], wk.To[5:7])
		pdfWeeks = append(pdfWeeks, pdf.RosterWeekRow{
			Label:      fmt.Sprintf("W%d", i+1),
			Range:      rng,
			WorkShifts: wk.WorkShifts,
			TotalHours: wk.TotalHours,
			TotalPay:   wk.TotalPay,
		})
	}

	engName := strings.TrimSpace(u.FullName)
	if engName == "" {
		engName = u.Username
	}

	out := pdf.GenerateRosterMonthlyPDF(pdf.RosterReportData{
		Year:           year,
		Month:          month,
		Lang:           lang,
		EngineerName:   engName,
		LicenceNumber:  u.LicenceNumber,
		Organization:   u.Organization,
		ExportDate:     now.Format("02/01/2006"),
		IncludePay:     includePay,
		WorkShifts:     mst.WorkShifts,
		NightShifts:    mst.NightShifts,
		OffDays:        mst.OffDays,
		LeaveDays:      mst.LeaveDays,
		SickDays:       mst.SickDays,
		AOGDays:        mst.AOGDays,
		TravellingDays: mst.TravellingDays,
		BaseHours:      mst.BaseHours,
		OvertimeHours:  mst.OvertimeHours,
		TotalHours:     mst.TotalHours,
		TotalPay:       mst.TotalPay,
		ScheduledDays:  mst.TotalDays,
		TotalMonthDays: totalMonthDays,
		Days:           pdfDays,
		Breakdown:      pdfBreakdown,
		Weeks:          pdfWeeks,
	})

	filename := fmt.Sprintf("AVLedger_Roster_%04d-%02d.pdf", year, month)
	ct := "application/pdf"
	if disposition == "attachment" {
		ua := r.UserAgent()
		if strings.Contains(ua, "Android") && (strings.Contains(ua, "Firefox/") || strings.Contains(ua, "Gecko/")) {
			ct = "application/octet-stream"
		}
		w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Vary", "Cookie, User-Agent")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`%s; filename="%s"`, disposition, filename))
	w.Header().Set("Content-Length", strconv.Itoa(len(out)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(out)
}

func escapeICS(s string) string {
	s = strings.ReplaceAll(s, "\\", "\\\\")
	s = strings.ReplaceAll(s, ";", "\\;")
	s = strings.ReplaceAll(s, ",", "\\,")
	s = strings.ReplaceAll(s, "\r\n", "\\n")
	s = strings.ReplaceAll(s, "\n", "\\n")
	return s
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
