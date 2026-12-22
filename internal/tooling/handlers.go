package tooling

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
	"avledger/internal/search"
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
	mux.HandleFunc("GET /api/tooling", s.Auth.RequireAuthModule("tooling", s.handleList))
	mux.HandleFunc("POST /api/tooling", s.Auth.RequireAuthModule("tooling", s.handleCreate))
	mux.HandleFunc("PUT /api/tooling/{id}", s.Auth.RequireAuthModule("tooling", s.handleUpdate))
	mux.HandleFunc("POST /api/tooling/{id}/calibrate", s.Auth.RequireAuthModule("tooling", s.handleCalibrate))
	mux.HandleFunc("DELETE /api/tooling/{id}", s.Auth.RequireAuthModule("tooling", s.handleDelete))
	mux.HandleFunc("POST /api/tooling/{id}/attachments", s.Auth.RequireAuthModule("tooling", s.handleUploadAttachment))
	mux.HandleFunc("GET /api/tooling/attachments/{attId}", s.Auth.RequireAuthModule("tooling", s.handleServeAttachment))
	mux.HandleFunc("DELETE /api/tooling/attachments/{attId}", s.Auth.RequireAuthModule("tooling", s.handleDeleteAttachment))
}

func todayMidnightUTC() time.Time {
	now := time.Now()
	return time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
}

func computeStatus(calDue string, warnDays int) (int, string) {
	if warnDays <= 0 {
		warnDays = 30
	}
	due, err := time.Parse("2006-01-02", calDue)
	if err != nil {
		return 0, "WARN"
	}
	today := todayMidnightUTC()
	days := int(math.Round(due.Sub(today).Hours() / 24.0))
	switch {
	case days < 0:
		return days, "EXPIRED"
	case days <= warnDays:
		return days, "WARN"
	default:
		return days, "OK"
	}
}

func normalizeTool(t *Tool) error {
	t.Name = strings.TrimSpace(t.Name)
	if t.Name == "" {
		return fmt.Errorf("Il nome dello strumento è obbligatorio")
	}

	t.CalDue = strings.TrimSpace(t.CalDue)
	if t.CalDue == "" {
		return fmt.Errorf("La data di scadenza taratura è obbligatoria")
	}
	if _, err := time.Parse("2006-01-02", t.CalDue); err != nil {
		return fmt.Errorf("Formato data scadenza non valido (usare YYYY-MM-DD)")
	}

	t.CalDate = strings.TrimSpace(t.CalDate)
	if t.CalDate != "" {
		if _, err := time.Parse("2006-01-02", t.CalDate); err != nil {
			return fmt.Errorf("Formato data taratura non valido (usare YYYY-MM-DD)")
		}
	}

	t.Category = strings.ToUpper(strings.TrimSpace(t.Category))
	switch t.Category {
	case "TORQUE", "PRESSURE", "ELECTRICAL", "DIMENSIONAL", "SPECIAL", "OTHER":
	default:
		t.Category = "TORQUE"
	}

	if t.WarnDays <= 0 {
		t.WarnDays = 30
	}
	if t.WarnDays > 365 {
		t.WarnDays = 365
	}

	t.PartNumber = strings.TrimSpace(t.PartNumber)
	t.SerialNumber = strings.TrimSpace(t.SerialNumber)
	t.ToolID = strings.TrimSpace(t.ToolID)
	t.MeasureRange = strings.TrimSpace(t.MeasureRange)
	t.Location = strings.TrimSpace(t.Location)
	t.Notes = strings.TrimSpace(t.Notes)
	if t.OrgID != nil && *t.OrgID <= 0 {
		t.OrgID = nil
	}
	return nil
}

func (s *Service) getUserOrgRole(userID, orgID int64) (string, bool) {
	var role string
	err := s.DB.QueryRow(
		"SELECT role FROM organization_members WHERE org_id = ? AND user_id = ?",
		orgID, userID,
	).Scan(&role)
	if err != nil {
		return "", false
	}
	return role, true
}

func (s *Service) listUserOrgs(userID int64) []OrgOption {
	rows, err := s.DB.Query(`
		SELECT o.id, o.name, o.code, m.role
		FROM organization_members m
		JOIN organizations o ON o.id = m.org_id
		WHERE m.user_id = ?
		ORDER BY LOWER(o.name) ASC, o.id ASC`,
		userID,
	)
	if err != nil {
		return []OrgOption{}
	}
	defer rows.Close()

	out := []OrgOption{}
	for rows.Next() {
		var o OrgOption
		if rows.Scan(&o.ID, &o.Name, &o.Code, &o.Role) == nil {
			out = append(out, o)
		}
	}
	return out
}

func (s *Service) canManageTool(u *auth.User, ownerID int64, orgID sql.NullInt64) bool {
	if !orgID.Valid {
		return ownerID == u.ID
	}
	if ownerID == u.ID || u.IsAdmin {
		return true
	}
	role, ok := s.getUserOrgRole(u.ID, orgID.Int64)
	return ok && role == "LEAD"
}

func summarizeTools(list []Tool) Summary {
	sum := Summary{}
	for _, t := range list {
		sum.Total++
		if t.OrgID != nil {
			sum.Shared++
		} else {
			sum.Personal++
		}
		switch t.Status {
		case "EXPIRED":
			sum.Expired++
		case "WARN":
			sum.Warn++
		default:
			sum.OK++
		}
		if sum.NextDueName == "" {
			sum.NextDueName = t.Name
			sum.NextDueDate = t.CalDue
			sum.NextDueDays = t.DaysLeft
		}
	}
	return sum
}

func (s *Service) queryVisibleTools(userID int64, isAdmin bool) ([]Tool, error) {
	rows, err := s.DB.Query(`
		SELECT t.id, t.user_id, t.org_id, COALESCE(o.name, ''), COALESCE(o.code, ''),
		       COALESCE(NULLIF(TRIM(a.full_name), ''), a.username, ''),
		       COALESCE(mym.role, ''),
		       t.category, t.name, t.part_number, t.serial_number,
		       t.tool_id, t.measure_range, t.cal_date, t.cal_due, t.warn_days,
		       t.location, t.notes, t.created_at, t.updated_at
		FROM user_tools t
		LEFT JOIN organizations o ON o.id = t.org_id
		LEFT JOIN organization_members mym ON mym.org_id = t.org_id AND mym.user_id = ?
		LEFT JOIN users a ON a.id = t.user_id
		WHERE (t.org_id IS NULL AND t.user_id = ?)
		   OR (t.org_id IS NOT NULL AND mym.user_id IS NOT NULL)
		ORDER BY t.cal_due ASC, t.name ASC`,
		userID, userID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := []Tool{}
	for rows.Next() {
		var t Tool
		var orgID sql.NullInt64
		var myRole string
		if err := rows.Scan(
			&t.ID, &t.UserID, &orgID, &t.OrgName, &t.OrgCode,
			&t.AuthorName, &myRole,
			&t.Category, &t.Name, &t.PartNumber, &t.SerialNumber,
			&t.ToolID, &t.MeasureRange, &t.CalDate, &t.CalDue, &t.WarnDays,
			&t.Location, &t.Notes, &t.CreatedAt, &t.UpdatedAt,
		); err != nil {
			continue
		}
		if orgID.Valid {
			v := orgID.Int64
			t.OrgID = &v
			t.CanManage = t.UserID == userID || isAdmin || myRole == "LEAD"
			t.CanEdit = t.CanManage
		} else {
			t.CanManage = t.UserID == userID
			t.CanEdit = t.UserID == userID
		}
		t.DaysLeft, t.Status = computeStatus(t.CalDue, t.WarnDays)
		list = append(list, t)
	}
	rows.Close()

	if len(list) > 0 {
		ids := make([]int64, len(list))
		for i := range list {
			ids[i] = list[i].ID
		}
		attMap := s.loadAttachmentsByToolIDs(ids)
		for i := range list {
			if atts := attMap[list[i].ID]; atts != nil {
				list[i].Attachments = atts
			} else {
				list[i].Attachments = []Attachment{}
			}
		}
	}
	return list, nil
}

func (s *Service) ComputeSummary(userID int64) (Summary, []Tool, error) {
	list, err := s.queryVisibleTools(userID, false)
	if err != nil {
		return Summary{}, nil, err
	}
	return summarizeTools(list), list, nil
}

func (s *Service) handleList(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	q := r.URL.Query()
	searchTokens := search.Parse(q.Get("q"))
	catFilter := strings.ToUpper(strings.TrimSpace(q.Get("category")))
	statusFilter := strings.ToUpper(strings.TrimSpace(q.Get("status")))
	scope := strings.ToUpper(strings.TrimSpace(q.Get("scope")))

	var scopeOrgID int64
	if strings.HasPrefix(scope, "ORG:") {
		id, err := strconv.ParseInt(strings.TrimPrefix(scope, "ORG:"), 10, 64)
		if err != nil || id <= 0 {
			writeJSONError(w, http.StatusBadRequest, "Organizzazione non valida")
			return
		}
		if _, ok := s.getUserOrgRole(u.ID, id); !ok && !u.IsAdmin {
			writeJSONError(w, http.StatusForbidden, "Non sei membro di questa organizzazione")
			return
		}
		scopeOrgID = id
	}

	allTools, err := s.queryVisibleTools(u.ID, u.IsAdmin)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento strumenti")
		return
	}

	overallSum := summarizeTools(allTools)

	scopedTools := make([]Tool, 0, len(allTools))
	for _, t := range allTools {
		switch {
		case scope == "PERSONAL":
			if t.OrgID != nil {
				continue
			}
		case scopeOrgID > 0:
			if t.OrgID == nil || *t.OrgID != scopeOrgID {
				continue
			}
		}
		scopedTools = append(scopedTools, t)
	}
	scopeSum := summarizeTools(scopedTools)

	filtered := make([]Tool, 0, len(scopedTools))
	for _, t := range scopedTools {
		if catFilter != "" && catFilter != "ALL" && t.Category != catFilter {
			continue
		}
		if statusFilter == "ALERTS" && t.Status == "OK" {
			continue
		}
		if statusFilter != "" && statusFilter != "ALL" && statusFilter != "ALERTS" && t.Status != statusFilter {
			continue
		}
		if len(searchTokens) > 0 {
			fields := make([]string, 0, 11+len(t.Attachments))
			fields = append(fields,
				t.Name, t.PartNumber, t.SerialNumber, t.ToolID, t.MeasureRange, t.Location, t.Notes,
				t.OrgName, t.OrgCode, t.AuthorName, t.Category,
			)
			for _, a := range t.Attachments {
				fields = append(fields, a.OrigName)
			}
			if !search.MatchFields(searchTokens, "", fields...) {
				continue
			}
		}
		filtered = append(filtered, t)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"tools":                    filtered,
		"summary":                  scopeSum,
		"overall_summary":          overallSum,
		"orgs":                     s.listUserOrgs(u.ID),
		"max_attachment_mb":        attach.EffectiveMaxMB(s.MaxAttachmentBytes),
		"max_attachments_per_tool": attach.MaxAttachmentsPerItem,
	})
}

func (s *Service) handleCreate(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)

	var in Tool
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	if err := normalizeTool(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	var orgArg any = nil
	if in.OrgID != nil && *in.OrgID > 0 {
		if _, ok := s.getUserOrgRole(u.ID, *in.OrgID); !ok {
			writeJSONError(w, http.StatusForbidden, "Non sei membro dell'organizzazione selezionata")
			return
		}
		orgArg = *in.OrgID
	}

	now := time.Now().Format("2006-01-02 15:04:05")
	res, err := s.DB.Exec(`
		INSERT INTO user_tools (
			user_id, org_id, category, name, part_number, serial_number,
			tool_id, measure_range, cal_date, cal_due, warn_days,
			location, notes, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		u.ID, orgArg, in.Category, in.Name, in.PartNumber, in.SerialNumber,
		in.ToolID, in.MeasureRange, in.CalDate, in.CalDue, in.WarnDays,
		in.Location, in.Notes, now, now,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio strumento")
		return
	}

	in.ID, _ = res.LastInsertId()
	in.UserID = u.ID
	in.AuthorName = u.FullName
	if strings.TrimSpace(in.AuthorName) == "" {
		in.AuthorName = u.Username
	}
	in.CanEdit = true
	in.CanManage = true
	in.DaysLeft, in.Status = computeStatus(in.CalDue, in.WarnDays)
	in.Attachments = []Attachment{}
	in.CreatedAt = now
	in.UpdatedAt = now
	writeJSON(w, http.StatusCreated, map[string]any{"tool": in})
}

func (s *Service) handleUpdate(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	var ownerID int64
	var curOrgID sql.NullInt64
	if err := s.DB.QueryRow(`SELECT user_id, org_id FROM user_tools WHERE id = ?`, id).Scan(&ownerID, &curOrgID); err != nil {
		writeJSONError(w, http.StatusNotFound, "Strumento non trovato")
		return
	}
	if !s.canManageTool(u, ownerID, curOrgID) {
		writeJSONError(w, http.StatusForbidden, "Non hai i permessi per modificare questo strumento")
		return
	}

	var in Tool
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	if err := normalizeTool(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	var orgArg any = nil
	if in.OrgID != nil && *in.OrgID > 0 {
		if !u.IsAdmin {
			if _, ok := s.getUserOrgRole(u.ID, *in.OrgID); !ok {
				writeJSONError(w, http.StatusForbidden, "Non sei membro dell'organizzazione selezionata")
				return
			}
		}
		orgArg = *in.OrgID
	} else if curOrgID.Valid && ownerID != u.ID {
		orgArg = curOrgID.Int64
		v := curOrgID.Int64
		in.OrgID = &v
	}

	now := time.Now().Format("2006-01-02 15:04:05")
	res, err := s.DB.Exec(`
		UPDATE user_tools
		SET org_id = ?, category = ?, name = ?, part_number = ?, serial_number = ?,
		    tool_id = ?, measure_range = ?, cal_date = ?, cal_due = ?,
		    warn_days = ?, location = ?, notes = ?, updated_at = ?
		WHERE id = ?`,
		orgArg, in.Category, in.Name, in.PartNumber, in.SerialNumber,
		in.ToolID, in.MeasureRange, in.CalDate, in.CalDue,
		in.WarnDays, in.Location, in.Notes, now, id,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore aggiornamento strumento")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Strumento non trovato")
		return
	}

	in.ID = id
	in.UserID = ownerID
	in.CanEdit = true
	in.CanManage = true
	in.DaysLeft, in.Status = computeStatus(in.CalDue, in.WarnDays)
	if atts := s.loadAttachmentsByToolIDs([]int64{id})[id]; atts != nil {
		in.Attachments = atts
	} else {
		in.Attachments = []Attachment{}
	}
	in.UpdatedAt = now
	writeJSON(w, http.StatusOK, map[string]any{"tool": in})
}

type calibrateRequest struct {
	CalDate string `json:"cal_date"`
	CalDue  string `json:"cal_due"`
}

func (s *Service) handleCalibrate(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	var ownerID int64
	var curOrgID sql.NullInt64
	if err := s.DB.QueryRow(`SELECT user_id, org_id FROM user_tools WHERE id = ?`, id).Scan(&ownerID, &curOrgID); err != nil {
		writeJSONError(w, http.StatusNotFound, "Strumento non trovato")
		return
	}
	if !s.canManageTool(u, ownerID, curOrgID) {
		writeJSONError(w, http.StatusForbidden, "Non hai i permessi per aggiornare la taratura di questo strumento")
		return
	}

	var req calibrateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	req.CalDue = strings.TrimSpace(req.CalDue)
	if _, err := time.Parse("2006-01-02", req.CalDue); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Data nuova scadenza taratura non valida")
		return
	}
	req.CalDate = strings.TrimSpace(req.CalDate)
	if req.CalDate != "" {
		if _, err := time.Parse("2006-01-02", req.CalDate); err != nil {
			writeJSONError(w, http.StatusBadRequest, "Data taratura non valida")
			return
		}
	}

	now := time.Now().Format("2006-01-02 15:04:05")
	res, err := s.DB.Exec(`
		UPDATE user_tools SET cal_date = ?, cal_due = ?, updated_at = ?
		WHERE id = ?`,
		req.CalDate, req.CalDue, now, id,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore aggiornamento taratura")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Strumento non trovato")
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "calibrated"})
}

func (s *Service) handleDelete(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	var ownerID int64
	var curOrgID sql.NullInt64
	if err := s.DB.QueryRow(`SELECT user_id, org_id FROM user_tools WHERE id = ?`, id).Scan(&ownerID, &curOrgID); err != nil {
		writeJSONError(w, http.StatusNotFound, "Strumento non trovato")
		return
	}
	if !s.canManageTool(u, ownerID, curOrgID) {
		writeJSONError(w, http.StatusForbidden, "Non hai i permessi per eliminare questo strumento")
		return
	}

	files := s.collectToolAttachmentFiles(id)
	res, err := s.DB.Exec(`DELETE FROM user_tools WHERE id = ?`, id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore eliminazione strumento")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Strumento non trovato")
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
