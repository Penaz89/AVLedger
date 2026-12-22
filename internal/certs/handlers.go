package certs

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"avledger/internal/attach"
	"avledger/internal/auth"
)

type Service struct {
	DB                 *sql.DB
	Auth               *auth.Service
	AttachmentsDir     string
	MaxAttachmentBytes int64
}

func NewService(db *sql.DB, authSvc *auth.Service) *Service {
	return &Service{DB: db, Auth: authSvc}
}

func (s *Service) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/certs", s.Auth.RequireAuthModule("certs", s.handleList))
	mux.HandleFunc("POST /api/certs", s.Auth.RequireAuthModule("certs", s.handleCreate))
	mux.HandleFunc("PUT /api/certs/{id}", s.Auth.RequireAuthModule("certs", s.handleUpdate))
	mux.HandleFunc("POST /api/certs/{id}/renew", s.Auth.RequireAuthModule("certs", s.handleRenew))
	mux.HandleFunc("DELETE /api/certs/{id}", s.Auth.RequireAuthModule("certs", s.handleDelete))
	mux.HandleFunc("POST /api/certs/{id}/attachments", s.Auth.RequireAuthModule("certs", s.handleUploadAttachment))
	mux.HandleFunc("GET /api/certs/attachments/{attId}", s.Auth.RequireAuthModule("certs", s.handleServeAttachment))
	mux.HandleFunc("DELETE /api/certs/attachments/{attId}", s.Auth.RequireAuthModule("certs", s.handleDeleteAttachment))
}

func todayMidnightUTC() time.Time {
	now := time.Now()
	return time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
}

func computeStatus(expiryDate string, warnDays int) (int, string) {
	if warnDays <= 0 {
		warnDays = 60
	}
	exp, err := time.Parse("2006-01-02", expiryDate)
	if err != nil {
		return 0, "WARN"
	}
	today := todayMidnightUTC()
	days := int(math.Round(exp.Sub(today).Hours() / 24.0))
	switch {
	case days < 0:
		return days, "EXPIRED"
	case days <= warnDays:
		return days, "WARN"
	default:
		return days, "OK"
	}
}

func normalizeCert(c *Cert) error {
	c.Name = strings.TrimSpace(c.Name)
	if c.Name == "" {
		return fmt.Errorf("Il nome del certificato/scadenza è obbligatorio")
	}

	c.ExpiryDate = strings.TrimSpace(c.ExpiryDate)
	if c.ExpiryDate == "" {
		return fmt.Errorf("La data di scadenza è obbligatoria")
	}
	if _, err := time.Parse("2006-01-02", c.ExpiryDate); err != nil {
		return fmt.Errorf("Formato data scadenza non valido (usare YYYY-MM-DD)")
	}

	c.IssueDate = strings.TrimSpace(c.IssueDate)
	if c.IssueDate != "" {
		if _, err := time.Parse("2006-01-02", c.IssueDate); err != nil {
			return fmt.Errorf("Formato data rilascio non valido (usare YYYY-MM-DD)")
		}
	}

	c.Category = strings.ToUpper(strings.TrimSpace(c.Category))
	switch c.Category {
	case "LICENCE", "AUTH", "TRAINING", "AIRSIDE", "MEDICAL", "OTHER":
	default:
		c.Category = "TRAINING"
	}

	if c.WarnDays <= 0 {
		c.WarnDays = 60
	}
	if c.WarnDays > 365 {
		c.WarnDays = 365
	}

	c.CertNumber = strings.TrimSpace(c.CertNumber)
	c.Issuer = strings.TrimSpace(c.Issuer)
	c.Notes = strings.TrimSpace(c.Notes)
	return nil
}

func (s *Service) ComputeRecency(userID int64) (Recency, error) {
	now := time.Now()
	// Rolling 24-month window (last 24 calendar months including current month)
	curMonthStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	windowStart := curMonthStart.AddDate(0, -23, 0)
	windowStartStr := windowStart.Format("2006-01-02")
	windowEndStr := now.Format("2006-01-02")

	rec := Recency{
		WindowStart: windowStartStr,
		WindowEnd:   windowEndStr,
		Required:    6,
		Timeline:    make([]MonthBucket, 0, 24),
		ByAircraft:  []AircraftRecency{},
	}

	monthCounts := map[string]int{}
	rows, err := s.DB.Query(`
		SELECT SUBSTR(entry_date, 1, 7) AS ym, COUNT(*), COALESCE(SUM(duration), 0), MAX(entry_date)
		FROM logbook_entries
		WHERE user_id = ? AND entry_date >= ? AND entry_date <= ?
		GROUP BY ym
		ORDER BY ym ASC`,
		userID, windowStartStr, windowEndStr,
	)
	if err != nil {
		return rec, err
	}
	for rows.Next() {
		var ym, maxD string
		var cnt int
		var hrs float64
		if rows.Scan(&ym, &cnt, &hrs, &maxD) == nil {
			monthCounts[ym] = cnt
			rec.TotalTasks += cnt
			rec.TotalHours += hrs
			if maxD > rec.LastDate {
				rec.LastDate = maxD
			}
		}
	}
	rows.Close()
	rec.TotalHours = math.Round(rec.TotalHours*100) / 100

	for i := 0; i < 24; i++ {
		m := windowStart.AddDate(0, i, 0)
		key := m.Format("2006-01")
		cnt := monthCounts[key]
		if cnt > 0 {
			rec.ActiveMonths++
		}
		rec.Timeline = append(rec.Timeline, MonthBucket{
			Key:   key,
			Label: strings.ToUpper(m.Format("Jan 06")),
			Tasks: cnt,
		})
	}
	rec.Current = rec.ActiveMonths >= rec.Required

	// Per-aircraft recency breakdown
	acRows, err := s.DB.Query(`
		SELECT CASE WHEN aircraft_type = '' THEN 'Unspecified' ELSE aircraft_type END AS ac,
		       COUNT(DISTINCT SUBSTR(entry_date, 1, 7)) AS active_m,
		       COUNT(*) AS tasks,
		       COALESCE(SUM(duration), 0) AS hrs,
		       COALESCE(MAX(entry_date), '') AS last_d
		FROM logbook_entries
		WHERE user_id = ? AND entry_date >= ? AND entry_date <= ?
		GROUP BY ac
		ORDER BY active_m DESC, tasks DESC`,
		userID, windowStartStr, windowEndStr,
	)
	if err == nil {
		for acRows.Next() {
			var ar AircraftRecency
			if acRows.Scan(&ar.AircraftType, &ar.ActiveMonths, &ar.Tasks, &ar.Hours, &ar.LastDate) == nil {
				ar.Hours = math.Round(ar.Hours*100) / 100
				ar.Current = ar.ActiveMonths >= rec.Required
				rec.ByAircraft = append(rec.ByAircraft, ar)
			}
		}
		acRows.Close()
	}

	return rec, nil
}

func (s *Service) ComputeSummary(userID int64) (Summary, []Cert, error) {
	rows, err := s.DB.Query(`
		SELECT id, user_id, category, name, cert_number, issuer,
		       issue_date, expiry_date, warn_days, notes, created_at, updated_at
		FROM user_certs
		WHERE user_id = ?
		ORDER BY expiry_date ASC, name ASC`,
		userID,
	)
	if err != nil {
		return Summary{}, nil, err
	}
	defer rows.Close()

	list := []Cert{}
	sum := Summary{}
	for rows.Next() {
		var c Cert
		if err := rows.Scan(
			&c.ID, &c.UserID, &c.Category, &c.Name, &c.CertNumber, &c.Issuer,
			&c.IssueDate, &c.ExpiryDate, &c.WarnDays, &c.Notes, &c.CreatedAt, &c.UpdatedAt,
		); err != nil {
			continue
		}
		c.DaysLeft, c.Status = computeStatus(c.ExpiryDate, c.WarnDays)
		list = append(list, c)
		sum.Total++
		switch c.Status {
		case "EXPIRED":
			sum.Expired++
		case "WARN":
			sum.Warn++
		default:
			sum.OK++
		}
		if sum.NextExpiryName == "" {
			sum.NextExpiryName = c.Name
			sum.NextExpiryDate = c.ExpiryDate
			sum.NextExpiryDays = c.DaysLeft
		}
	}
	rows.Close()

	if len(list) > 0 {
		ids := make([]int64, len(list))
		for i := range list {
			ids[i] = list[i].ID
		}
		attMap := s.loadAttachmentsByCertIDs(ids)
		for i := range list {
			if atts := attMap[list[i].ID]; atts != nil {
				list[i].Attachments = atts
			} else {
				list[i].Attachments = []Attachment{}
			}
		}
	}

	if rec, err := s.ComputeRecency(userID); err == nil {
		sum.RecencyMonths = rec.ActiveMonths
	}

	return sum, list, nil
}

func (s *Service) handleList(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	q := r.URL.Query()
	catFilter := strings.ToUpper(strings.TrimSpace(q.Get("category")))
	statusFilter := strings.ToUpper(strings.TrimSpace(q.Get("status")))

	sum, allCerts, err := s.ComputeSummary(u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento scadenze")
		return
	}
	rec, _ := s.ComputeRecency(u.ID)

	filtered := make([]Cert, 0, len(allCerts))
	for _, c := range allCerts {
		if catFilter != "" && catFilter != "ALL" && c.Category != catFilter {
			continue
		}
		if statusFilter == "ALERTS" && c.Status == "OK" {
			continue
		}
		if statusFilter != "" && statusFilter != "ALL" && statusFilter != "ALERTS" && c.Status != statusFilter {
			continue
		}
		filtered = append(filtered, c)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"certs":                    filtered,
		"summary":                  sum,
		"recency":                  rec,
		"max_attachment_mb":        attach.EffectiveMaxMB(s.MaxAttachmentBytes),
		"max_attachments_per_cert": attach.MaxAttachmentsPerItem,
	})
}

func (s *Service) handleCreate(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)

	var in Cert
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	if err := normalizeCert(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	now := time.Now().Format("2006-01-02 15:04:05")
	res, err := s.DB.Exec(`
		INSERT INTO user_certs (
			user_id, category, name, cert_number, issuer,
			issue_date, expiry_date, warn_days, notes, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		u.ID, in.Category, in.Name, in.CertNumber, in.Issuer,
		in.IssueDate, in.ExpiryDate, in.WarnDays, in.Notes, now, now,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio scadenza")
		return
	}

	in.ID, _ = res.LastInsertId()
	in.UserID = u.ID
	in.DaysLeft, in.Status = computeStatus(in.ExpiryDate, in.WarnDays)
	in.Attachments = []Attachment{}
	in.CreatedAt = now
	in.UpdatedAt = now
	writeJSON(w, http.StatusCreated, map[string]any{"cert": in})
}

func (s *Service) handleUpdate(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	var in Cert
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	if err := normalizeCert(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	now := time.Now().Format("2006-01-02 15:04:05")
	res, err := s.DB.Exec(`
		UPDATE user_certs
		SET category = ?, name = ?, cert_number = ?, issuer = ?,
		    issue_date = ?, expiry_date = ?, warn_days = ?, notes = ?, updated_at = ?
		WHERE id = ? AND user_id = ?`,
		in.Category, in.Name, in.CertNumber, in.Issuer,
		in.IssueDate, in.ExpiryDate, in.WarnDays, in.Notes, now, id, u.ID,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore aggiornamento scadenza")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Certificato non trovato")
		return
	}

	in.ID = id
	in.UserID = u.ID
	in.DaysLeft, in.Status = computeStatus(in.ExpiryDate, in.WarnDays)
	if atts := s.loadAttachmentsByCertIDs([]int64{id})[id]; atts != nil {
		in.Attachments = atts
	} else {
		in.Attachments = []Attachment{}
	}
	in.UpdatedAt = now
	writeJSON(w, http.StatusOK, map[string]any{"cert": in})
}

type renewRequest struct {
	IssueDate  string `json:"issue_date"`
	ExpiryDate string `json:"expiry_date"`
	CertNumber string `json:"cert_number"`
}

func (s *Service) handleRenew(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	var req renewRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	req.ExpiryDate = strings.TrimSpace(req.ExpiryDate)
	if _, err := time.Parse("2006-01-02", req.ExpiryDate); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Data nuova scadenza non valida")
		return
	}
	req.IssueDate = strings.TrimSpace(req.IssueDate)
	if req.IssueDate != "" {
		if _, err := time.Parse("2006-01-02", req.IssueDate); err != nil {
			writeJSONError(w, http.StatusBadRequest, "Data rinnovo non valida")
			return
		}
	}

	now := time.Now().Format("2006-01-02 15:04:05")
	var res sql.Result
	if strings.TrimSpace(req.CertNumber) != "" {
		res, err = s.DB.Exec(`
			UPDATE user_certs SET issue_date = ?, expiry_date = ?, cert_number = ?, updated_at = ?
			WHERE id = ? AND user_id = ?`,
			req.IssueDate, req.ExpiryDate, strings.TrimSpace(req.CertNumber), now, id, u.ID,
		)
	} else {
		res, err = s.DB.Exec(`
			UPDATE user_certs SET issue_date = ?, expiry_date = ?, updated_at = ?
			WHERE id = ? AND user_id = ?`,
			req.IssueDate, req.ExpiryDate, now, id, u.ID,
		)
	}
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore rinnovo certificato")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Certificato non trovato")
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "renewed"})
}

func (s *Service) handleDelete(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	var ownerID int64
	if err := s.DB.QueryRow(`SELECT user_id FROM user_certs WHERE id = ?`, id).Scan(&ownerID); err != nil {
		writeJSONError(w, http.StatusNotFound, "Certificato non trovato")
		return
	}
	if ownerID != u.ID {
		writeJSONError(w, http.StatusNotFound, "Certificato non trovato")
		return
	}

	files := s.collectCertAttachmentFiles(id)
	res, err := s.DB.Exec(`DELETE FROM user_certs WHERE id = ? AND user_id = ?`, id, u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore eliminazione certificato")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Certificato non trovato")
		return
	}

	attach.RemoveStoredFiles(s.AttachmentsDir, files)
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
