package logbook

import (
	"bytes"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"avledger/internal/auth"
	"avledger/internal/pdf"
	"avledger/internal/search"
)

type Service struct {
	DB   *sql.DB
	Auth *auth.Service
}

func NewService(db *sql.DB, authSvc *auth.Service) *Service {
	return &Service{DB: db, Auth: authSvc}
}

func (s *Service) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/logbook/entries", s.Auth.RequireAuthModule("logbook", s.handleList))
	mux.HandleFunc("POST /api/logbook/entries", s.Auth.RequireAuthModule("logbook", s.handleCreate))
	mux.HandleFunc("PUT /api/logbook/entries/{id}", s.Auth.RequireAuthModule("logbook", s.handleUpdate))
	mux.HandleFunc("DELETE /api/logbook/entries/{id}", s.Auth.RequireAuthModule("logbook", s.handleDelete))
	mux.HandleFunc("POST /api/logbook/entries/bulk-delete", s.Auth.RequireAuthModule("logbook", s.handleBulkDelete))
	mux.HandleFunc("GET /api/logbook/stats", s.Auth.RequireAuthModule("logbook", s.handleStats))
	mux.HandleFunc("GET /api/logbook/summary", s.Auth.RequireAuthModule("logbook", s.handleSummary))
	mux.HandleFunc("GET /api/logbook/export/pdf", s.Auth.RequireAuthModule("logbook", s.handleExportPDF))
	mux.HandleFunc("GET /api/logbook/export/summary-pdf", s.Auth.RequireAuthModule("logbook", s.handleExportSummaryPDF))
	mux.HandleFunc("GET /api/logbook/export/csv", s.Auth.RequireAuthModule("logbook", s.handleExportCSV))
	mux.HandleFunc("POST /api/logbook/import/preview", s.Auth.RequireAuthModule("logbook", s.handleImportPreview))
	mux.HandleFunc("POST /api/logbook/import/csv", s.Auth.RequireAuthModule("logbook", s.handleImportCSV))

	mux.HandleFunc("GET /api/logbook/aircraft", s.Auth.RequireAuthModule("logbook", s.handleListAircraft))
	mux.HandleFunc("POST /api/logbook/aircraft", s.Auth.RequireAuthModule("logbook", s.handleCreateAircraft))
	mux.HandleFunc("PUT /api/logbook/aircraft/{id}", s.Auth.RequireAuthModule("logbook", s.handleUpdateAircraft))
	mux.HandleFunc("DELETE /api/logbook/aircraft/{id}", s.Auth.RequireAuthModule("logbook", s.handleDeleteAircraft))

	mux.HandleFunc("GET /api/logbook/assessors", s.Auth.RequireAuthModule("logbook", s.handleListAssessors))
	mux.HandleFunc("POST /api/logbook/assessors", s.Auth.RequireAuthModule("logbook", s.handleCreateAssessor))
	mux.HandleFunc("PUT /api/logbook/assessors/{id}", s.Auth.RequireAuthModule("logbook", s.handleUpdateAssessor))
	mux.HandleFunc("DELETE /api/logbook/assessors/{id}", s.Auth.RequireAuthModule("logbook", s.handleDeleteAssessor))
}

type filterParams struct {
	Query    string
	Category string
	JobType  string
	ATA      string
	TaskType string
	From     string
	To       string
	Sort     string
	IDs      []int64
}

func parseFilters(r *http.Request, defaultSort string) filterParams {
	q := r.URL.Query()
	fp := filterParams{
		Query:    strings.TrimSpace(q.Get("q")),
		Category: strings.TrimSpace(q.Get("category")),
		JobType:  strings.TrimSpace(q.Get("job_type")),
		ATA:      strings.TrimSpace(q.Get("ata")),
		TaskType: strings.TrimSpace(q.Get("task_type")),
		From:     strings.TrimSpace(q.Get("from")),
		To:       strings.TrimSpace(q.Get("to")),
		Sort:     strings.TrimSpace(q.Get("sort")),
	}
	if fp.Sort == "" {
		fp.Sort = defaultSort
	}
	if rawIDs := strings.TrimSpace(q.Get("ids")); rawIDs != "" {
		for _, part := range strings.Split(rawIDs, ",") {
			if id, err := strconv.ParseInt(strings.TrimSpace(part), 10, 64); err == nil && id > 0 {
				fp.IDs = append(fp.IDs, id)
			}
		}
	}
	return fp
}

func (s *Service) queryEntries(userID int64, fp filterParams) ([]Entry, error) {
	where := []string{"user_id = ?"}
	args := []any{userID}

	if len(fp.IDs) > 0 {
		placeholders := make([]string, len(fp.IDs))
		for i, id := range fp.IDs {
			placeholders[i] = "?"
			args = append(args, id)
		}
		where = append(where, "id IN ("+strings.Join(placeholders, ",")+")")
	}

	if tokens := search.Parse(fp.Query); len(tokens) > 0 {
		clause, sArgs := search.BuildSQLWhere(tokens, []string{
			"task_detail", "aircraft_type", "reg_marks", "work_order",
			"verified_by", "station", "notes",
		}, "ata")
		where = append(where, clause)
		args = append(args, sArgs...)
	}
	if fp.Category != "" && !strings.EqualFold(fp.Category, "ALL") {
		where = append(where, "UPPER(category) = UPPER(?)")
		args = append(args, fp.Category)
	}
	if fp.JobType != "" && !strings.EqualFold(fp.JobType, "ALL") {
		where = append(where, "UPPER(job_type) = UPPER(?)")
		args = append(args, fp.JobType)
	}
	if fp.TaskType != "" && !strings.EqualFold(fp.TaskType, "ALL") {
		where = append(where, "UPPER(task_type) = UPPER(?)")
		args = append(args, fp.TaskType)
	}
	if fp.ATA != "" && !strings.EqualFold(fp.ATA, "ALL") {
		where = append(where, "(ata = ? OR ata LIKE ?)")
		args = append(args, fp.ATA, fp.ATA+"-%")
	}
	if fp.From != "" {
		where = append(where, "entry_date >= ?")
		args = append(args, fp.From)
	}
	if fp.To != "" {
		where = append(where, "entry_date <= ?")
		args = append(args, fp.To)
	}

	orderBy := "entry_date DESC, id DESC"
	switch fp.Sort {
	case "date_asc", "asc":
		orderBy = "entry_date ASC, id ASC"
	case "ata_asc":
		orderBy = "ata ASC, entry_date DESC, id DESC"
	case "duration_desc":
		orderBy = "duration DESC, entry_date DESC, id DESC"
	}

	query := fmt.Sprintf(`
		SELECT id, user_id, entry_date, aircraft_type, reg_marks, task_detail,
		       category, job_type, ata, work_order, duration, verified_by,
		       task_type, privilege, station, notes, created_at, updated_at
		FROM logbook_entries
		WHERE %s
		ORDER BY %s`,
		strings.Join(where, " AND "), orderBy,
	)

	rows, err := s.DB.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	entries := []Entry{}
	for rows.Next() {
		var e Entry
		if err := rows.Scan(
			&e.ID, &e.UserID, &e.Date, &e.AircraftType, &e.RegMarks, &e.TaskDetail,
			&e.Category, &e.JobType, &e.ATA, &e.WorkOrder, &e.Duration, &e.VerifiedBy,
			&e.TaskType, &e.Privilege, &e.Station, &e.Notes, &e.CreatedAt, &e.UpdatedAt,
		); err != nil {
			return nil, err
		}
		entries = append(entries, e)
	}
	return entries, rows.Err()
}

func (s *Service) handleList(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	fp := parseFilters(r, "date_desc")

	entries, err := s.queryEntries(u.ID, fp)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento logbook")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"entries": entries,
		"total":   len(entries),
	})
}

func normalizeEntry(in *Entry) error {
	in.Date = strings.TrimSpace(in.Date)
	if in.Date == "" {
		return fmt.Errorf("La data è obbligatoria")
	}
	if _, err := time.Parse("2006-01-02", in.Date); err != nil {
		return fmt.Errorf("Formato data non valido (usare YYYY-MM-DD)")
	}

	in.TaskDetail = strings.TrimSpace(in.TaskDetail)
	if in.TaskDetail == "" {
		return fmt.Errorf("La descrizione della task è obbligatoria")
	}

	in.AircraftType = strings.TrimSpace(in.AircraftType)
	in.RegMarks = strings.ToUpper(strings.TrimSpace(in.RegMarks))
	in.Category = strings.TrimSpace(in.Category)
	in.JobType = strings.TrimSpace(in.JobType)
	in.ATA = strings.TrimSpace(in.ATA)
	in.WorkOrder = strings.TrimSpace(in.WorkOrder)
	in.VerifiedBy = strings.TrimSpace(in.VerifiedBy)
	in.TaskType = strings.ToUpper(strings.TrimSpace(in.TaskType))
	in.Privilege = strings.TrimSpace(in.Privilege)
	in.Station = strings.ToUpper(strings.TrimSpace(in.Station))
	in.Notes = strings.TrimSpace(in.Notes)

	if in.Duration < 0 || math.IsNaN(in.Duration) || math.IsInf(in.Duration, 0) {
		return fmt.Errorf("Durata non valida")
	}
	// Round to 2 decimal places
	in.Duration = math.Round(in.Duration*100) / 100

	return nil
}

func (s *Service) handleCreate(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)

	var in Entry
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	if err := normalizeEntry(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	now := time.Now().Format("2006-01-02 15:04:05")
	res, err := s.DB.Exec(`
		INSERT INTO logbook_entries (
			user_id, entry_date, aircraft_type, reg_marks, task_detail,
			category, job_type, ata, work_order, duration, verified_by,
			task_type, privilege, station, notes, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		u.ID, in.Date, in.AircraftType, in.RegMarks, in.TaskDetail,
		in.Category, in.JobType, in.ATA, in.WorkOrder, in.Duration, in.VerifiedBy,
		in.TaskType, in.Privilege, in.Station, in.Notes, now, now,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore inserimento task")
		return
	}

	in.ID, _ = res.LastInsertId()
	in.UserID = u.ID
	in.CreatedAt = now
	in.UpdatedAt = now

	writeJSON(w, http.StatusCreated, map[string]any{"entry": in})
}

func (s *Service) handleUpdate(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	var in Entry
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	if err := normalizeEntry(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	now := time.Now().Format("2006-01-02 15:04:05")
	res, err := s.DB.Exec(`
		UPDATE logbook_entries
		SET entry_date = ?, aircraft_type = ?, reg_marks = ?, task_detail = ?,
		    category = ?, job_type = ?, ata = ?, work_order = ?, duration = ?,
		    verified_by = ?, task_type = ?, privilege = ?, station = ?, notes = ?,
		    updated_at = ?
		WHERE id = ? AND user_id = ?`,
		in.Date, in.AircraftType, in.RegMarks, in.TaskDetail,
		in.Category, in.JobType, in.ATA, in.WorkOrder, in.Duration,
		in.VerifiedBy, in.TaskType, in.Privilege, in.Station, in.Notes,
		now, id, u.ID,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore aggiornamento task")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Task non trovata")
		return
	}

	in.ID = id
	in.UserID = u.ID
	in.UpdatedAt = now

	writeJSON(w, http.StatusOK, map[string]any{"entry": in})
}

func (s *Service) handleDelete(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	res, err := s.DB.Exec("DELETE FROM logbook_entries WHERE id = ? AND user_id = ?", id, u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore eliminazione task")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Task non trovata")
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *Service) handleBulkDelete(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)

	var req struct {
		IDs []int64 `json:"ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	seen := make(map[int64]struct{}, len(req.IDs))
	ids := make([]int64, 0, len(req.IDs))
	for _, id := range req.IDs {
		if id > 0 {
			if _, ok := seen[id]; !ok {
				seen[id] = struct{}{}
				ids = append(ids, id)
			}
		}
	}
	if len(ids) == 0 {
		writeJSONError(w, http.StatusBadRequest, "Seleziona almeno una task da eliminare")
		return
	}

	tx, err := s.DB.Begin()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore avvio transazione")
		return
	}
	defer tx.Rollback()

	const chunkSize = 500
	var totalDeleted int64
	for start := 0; start < len(ids); start += chunkSize {
		end := start + chunkSize
		if end > len(ids) {
			end = len(ids)
		}
		chunk := ids[start:end]
		placeholders := make([]string, len(chunk))
		args := make([]any, 0, len(chunk)+1)
		args = append(args, u.ID)
		for i, id := range chunk {
			placeholders[i] = "?"
			args = append(args, id)
		}
		query := fmt.Sprintf(
			"DELETE FROM logbook_entries WHERE user_id = ? AND id IN (%s)",
			strings.Join(placeholders, ","),
		)
		res, err := tx.Exec(query, args...)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore eliminazione multipla task")
			return
		}
		if n, err := res.RowsAffected(); err == nil {
			totalDeleted += n
		}
	}

	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore conferma eliminazione")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"status":  "deleted",
		"deleted": totalDeleted,
	})
}

func (s *Service) ComputeStats(userID int64) (Stats, error) {
	stats := Stats{
		ByCategory: []BucketStat{},
		ByJobType:  []BucketStat{},
		ByATA:      []BucketStat{},
		Suggestions: Suggestions{
			AircraftTypes: []string{},
			RegMarks:      []string{},
			VerifiedBys:   []string{},
			Stations:      []string{},
			Categories:    []string{},
			JobTypes:      []string{},
		},
	}

	var totalHours sql.NullFloat64
	var lastDate sql.NullString
	err := s.DB.QueryRow(`
		SELECT COUNT(*),
		       COALESCE(SUM(duration), 0),
		       COUNT(DISTINCT CASE WHEN aircraft_type != '' THEN aircraft_type END),
		       COUNT(DISTINCT CASE WHEN reg_marks != '' THEN reg_marks END),
		       COUNT(DISTINCT CASE WHEN ata != '' THEN SUBSTR(ata, 1, 2) END),
		       COALESCE(MAX(entry_date), '')
		FROM logbook_entries
		WHERE user_id = ?`,
		userID,
	).Scan(
		&stats.TotalEntries,
		&totalHours,
		&stats.DistinctAircraft,
		&stats.DistinctRegs,
		&stats.DistinctATAs,
		&lastDate,
	)
	if err != nil {
		return stats, err
	}
	stats.TotalHours = math.Round(totalHours.Float64*100) / 100
	stats.LastEntryDate = lastDate.String

	// Category breakdown
	if rows, err := s.DB.Query(`
		SELECT CASE WHEN category = '' THEN 'N/A' ELSE category END AS k,
		       COUNT(*), COALESCE(SUM(duration), 0)
		FROM logbook_entries WHERE user_id = ?
		GROUP BY k ORDER BY COUNT(*) DESC, k ASC`, userID); err == nil {
		for rows.Next() {
			var b BucketStat
			if rows.Scan(&b.Key, &b.Count, &b.Hours) == nil {
				b.Hours = math.Round(b.Hours*100) / 100
				stats.ByCategory = append(stats.ByCategory, b)
			}
		}
		rows.Close()
	}

	// Job type breakdown
	if rows, err := s.DB.Query(`
		SELECT CASE WHEN job_type = '' THEN 'Other' ELSE job_type END AS k,
		       COUNT(*), COALESCE(SUM(duration), 0)
		FROM logbook_entries WHERE user_id = ?
		GROUP BY k ORDER BY COUNT(*) DESC, k ASC`, userID); err == nil {
		for rows.Next() {
			var b BucketStat
			if rows.Scan(&b.Key, &b.Count, &b.Hours) == nil {
				b.Hours = math.Round(b.Hours*100) / 100
				stats.ByJobType = append(stats.ByJobType, b)
			}
		}
		rows.Close()
	}

	// ATA 2-digit chapter breakdown
	if rows, err := s.DB.Query(`
		SELECT SUBSTR(ata, 1, 2) AS k, COUNT(*), COALESCE(SUM(duration), 0)
		FROM logbook_entries WHERE user_id = ? AND ata != ''
		GROUP BY k ORDER BY k ASC`, userID); err == nil {
		for rows.Next() {
			var b BucketStat
			if rows.Scan(&b.Key, &b.Count, &b.Hours) == nil {
				b.Hours = math.Round(b.Hours*100) / 100
				stats.ByATA = append(stats.ByATA, b)
			}
		}
		rows.Close()
	}

	// Autocomplete suggestions from user's history
	fetchDistinct := func(col string) []string {
		out := []string{}
		q := fmt.Sprintf(`SELECT DISTINCT %s FROM logbook_entries WHERE user_id = ? AND %s != '' ORDER BY %s ASC LIMIT 50`, col, col, col)
		rows, err := s.DB.Query(q, userID)
		if err != nil {
			return out
		}
		defer rows.Close()
		for rows.Next() {
			var v string
			if rows.Scan(&v) == nil {
				out = append(out, v)
			}
		}
		return out
	}

	stats.Suggestions.AircraftTypes = fetchDistinct("aircraft_type")
	stats.Suggestions.RegMarks = fetchDistinct("reg_marks")
	stats.Suggestions.VerifiedBys = fetchDistinct("verified_by")
	stats.Suggestions.Stations = fetchDistinct("station")
	stats.Suggestions.Categories = fetchDistinct("category")
	stats.Suggestions.JobTypes = fetchDistinct("job_type")

	return stats, nil
}

func (s *Service) handleStats(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	stats, err := s.ComputeStats(u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore calcolo statistiche")
		return
	}
	writeJSON(w, http.StatusOK, stats)
}

// buildAircraftEngineMap builds a lookup UPPER(aircraft_model) -> "Model (Engine)"
// for every aircraft in the user's fleet that unambiguously maps to a single engine type.
func (s *Service) buildAircraftEngineMap(userID int64) map[string]string {
	rows, err := s.DB.Query(`
		SELECT aircraft_model, engine_type, label
		FROM user_aircraft
		WHERE user_id = ? AND TRIM(engine_type) != ''`, userID)
	if err != nil {
		return nil
	}
	defer rows.Close()

	res := map[string]string{}
	ambiguous := map[string]bool{}
	for rows.Next() {
		var model, engine, label string
		if rows.Scan(&model, &engine, &label) != nil {
			continue
		}
		key := strings.ToUpper(strings.TrimSpace(model))
		if key == "" {
			continue
		}
		if prev, exists := res[key]; exists && !strings.EqualFold(prev, label) {
			ambiguous[key] = true
			continue
		}
		res[key] = label
	}
	for k := range ambiguous {
		delete(res, k)
	}
	return res
}

func resolveAircraftLabel(raw string, engineMap map[string]string) string {
	v := strings.TrimSpace(raw)
	if v == "" || strings.Contains(v, "(") || len(engineMap) == 0 {
		return v
	}
	if full, ok := engineMap[strings.ToUpper(v)]; ok {
		return full
	}
	return v
}

func (s *Service) handleExportPDF(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	q := r.URL.Query()

	// EASA logbooks are typically exported chronologically (oldest first), configurable via ?sort=date_desc
	defaultSort := "date_asc"
	fp := parseFilters(r, defaultSort)

	entries, err := s.queryEntries(u.ID, fp)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore generazione PDF")
		return
	}

	engineMap := s.buildAircraftEngineMap(u.ID)
	rows := make([]pdf.LogbookRow, 0, len(entries))
	for _, e := range entries {
		rows = append(rows, pdf.LogbookRow{
			Date:         e.Date,
			AircraftType: resolveAircraftLabel(e.AircraftType, engineMap),
			RegMarks:     e.RegMarks,
			TaskDetail:   e.TaskDetail,
			Category:     e.Category,
			JobType:      e.JobType,
			ATA:          e.ATA,
			WorkOrder:    e.WorkOrder,
			Duration:     e.Duration,
			VerifiedBy:   e.VerifiedBy,
		})
	}

	name := strings.TrimSpace(q.Get("name"))
	if name == "" && !q.Has("name") {
		name = u.FullName
	}
	licence := strings.TrimSpace(q.Get("licence"))
	if licence == "" && !q.Has("licence") {
		licence = u.LicenceNumber
	}
	exportDate := strings.TrimSpace(q.Get("export_date"))
	pad := true
	if strings.EqualFold(q.Get("pad"), "false") || q.Get("pad") == "0" {
		pad = false
	}
	hideStamp := strings.EqualFold(q.Get("hide_stamp"), "true") || q.Get("hide_stamp") == "1"

	var coverSheet *pdf.Part66SummaryData
	if strings.EqualFold(q.Get("include_cover"), "true") || q.Get("include_cover") == "1" {
		allEntries, _ := s.queryEntries(u.ID, filterParams{Sort: "date_asc"})
		rep := computeSummaryFromEntries(allEntries, entries, engineMap, SummaryFilters{
			Aircraft: strings.TrimSpace(q.Get("aircraft")),
			Category: fp.Category,
			From:     fp.From,
			To:       fp.To,
		})
		cd := summaryReportToPDFData(rep, u, q)
		coverSheet = &cd
	}

	pdfBytes := pdf.GenerateLogbookPDF(rows, pdf.LogbookOptions{
		EngineerName:    name,
		LicenceNumber:   licence,
		ExportDate:      exportDate,
		PadEmptyRows:    pad,
		HideStampColumn: hideStamp,
		CoverSheet:      coverSheet,
	})

	filename := fmt.Sprintf("AVLedger_Logbook_%s.pdf", time.Now().Format("2006-01-02"))
	disposition := "attachment"
	if strings.EqualFold(q.Get("inline"), "true") || q.Get("inline") == "1" {
		disposition = "inline"
	}

	w.Header().Set("Content-Type", pdfResponseContentType(r, disposition))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Vary", "Cookie, User-Agent")
	if disposition == "attachment" {
		w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
	}
	w.Header().Set("Content-Disposition", fmt.Sprintf(`%s; filename="%s"`, disposition, filename))
	w.Header().Set("Content-Length", strconv.Itoa(len(pdfBytes)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(pdfBytes)
}

func pdfResponseContentType(r *http.Request, disposition string) string {
	if disposition == "attachment" {
		ua := r.UserAgent()
		if strings.Contains(ua, "Android") && (strings.Contains(ua, "Firefox/") || strings.Contains(ua, "Gecko/")) {
			return "application/octet-stream"
		}
	}
	return "application/pdf"
}

func (s *Service) handleExportCSV(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	fp := parseFilters(r, "date_asc")

	entries, err := s.queryEntries(u.ID, fp)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore export CSV")
		return
	}

	var buf bytes.Buffer
	// UTF-8 BOM for clean Excel opening
	buf.Write([]byte{0xEF, 0xBB, 0xBF})

	cw := csv.NewWriter(&buf)
	_ = cw.Write([]string{
		"Date", "Aircraft / Engine Type", "Reg Marks", "Task Detail",
		"Category", "Job Type", "ATA", "Work Order Number",
		"Duration (Hours)", "Verified By (Auth / AML)", "Task Type",
		"Privilege", "Station", "Notes",
	})

	engineMap := s.buildAircraftEngineMap(u.ID)
	for _, e := range entries {
		dur := ""
		if e.Duration > 0 {
			dur = strconv.FormatFloat(e.Duration, 'f', -1, 64)
		}
		_ = cw.Write([]string{
			e.Date, resolveAircraftLabel(e.AircraftType, engineMap), e.RegMarks, e.TaskDetail,
			e.Category, e.JobType, e.ATA, e.WorkOrder,
			dur, e.VerifiedBy, e.TaskType,
			e.Privilege, e.Station, e.Notes,
		})
	}
	cw.Flush()

	filename := fmt.Sprintf("AVLedger_Logbook_%s.csv", time.Now().Format("2006-01-02"))
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
