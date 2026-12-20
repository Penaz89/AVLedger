package notes

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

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
	return &Service{
		DB:                 db,
		Auth:               authSvc,
		MaxAttachmentBytes: DefaultMaxAttachmentBytes,
	}
}

func (s *Service) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/notes", s.Auth.RequireAuthModule("notes", s.handleList))
	mux.HandleFunc("POST /api/notes", s.Auth.RequireAuthModule("notes", s.handleCreate))
	mux.HandleFunc("PUT /api/notes/{id}", s.Auth.RequireAuthModule("notes", s.handleUpdate))
	mux.HandleFunc("POST /api/notes/{id}/pin", s.Auth.RequireAuthModule("notes", s.handleTogglePin))
	mux.HandleFunc("DELETE /api/notes/{id}", s.Auth.RequireAuthModule("notes", s.handleDelete))
	mux.HandleFunc("POST /api/notes/{id}/attachments", s.Auth.RequireAuthModule("notes", s.handleUploadAttachment))
	mux.HandleFunc("GET /api/notes/attachments/{attId}", s.Auth.RequireAuthModule("notes", s.handleServeAttachment))
	mux.HandleFunc("DELETE /api/notes/attachments/{attId}", s.Auth.RequireAuthModule("notes", s.handleDeleteAttachment))
}

func normalizeNote(n *Note) error {
	n.Title = strings.TrimSpace(n.Title)
	if n.Title == "" {
		return fmt.Errorf("Il titolo è obbligatorio")
	}

	n.Kind = strings.ToUpper(strings.TrimSpace(n.Kind))
	switch n.Kind {
	case "NOTE", "REF", "PN", "DRAFT":
	default:
		n.Kind = "NOTE"
	}

	n.Body = strings.TrimSpace(n.Body)
	n.AircraftType = strings.TrimSpace(n.AircraftType)
	n.RegMarks = strings.ToUpper(strings.TrimSpace(n.RegMarks))
	n.ATA = strings.TrimSpace(n.ATA)
	n.ReferenceCode = strings.TrimSpace(n.ReferenceCode)
	if n.OrgID != nil && *n.OrgID <= 0 {
		n.OrgID = nil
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

func (s *Service) ComputeStats(userID int64) (Stats, error) {
	var st Stats
	err := s.DB.QueryRow(`
		SELECT COUNT(*),
		       COALESCE(SUM(CASE WHEN n.pinned = 1 THEN 1 ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN n.kind = 'DRAFT' THEN 1 ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN n.org_id IS NULL THEN 1 ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN n.org_id IS NOT NULL THEN 1 ELSE 0 END), 0)
		FROM user_notes n
		WHERE (n.org_id IS NULL AND n.user_id = ?)
		   OR (n.org_id IS NOT NULL AND EXISTS (
		       SELECT 1 FROM organization_members m
		       WHERE m.org_id = n.org_id AND m.user_id = ?
		   ))`,
		userID, userID,
	).Scan(&st.Total, &st.Pinned, &st.Drafts, &st.Personal, &st.Shared)
	return st, err
}

func (s *Service) canManageNote(u *auth.User, ownerID int64, orgID sql.NullInt64) bool {
	if !orgID.Valid {
		return ownerID == u.ID
	}
	if ownerID == u.ID || u.IsAdmin {
		return true
	}
	role, ok := s.getUserOrgRole(u.ID, orgID.Int64)
	return ok && role == "LEAD"
}

func (s *Service) handleList(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	q := r.URL.Query()

	scope := strings.ToUpper(strings.TrimSpace(q.Get("scope")))
	where := []string{}
	args := []any{u.ID} // first ? is for LEFT JOIN organization_members mym ON mym.org_id = n.org_id AND mym.user_id = ?

	switch {
	case scope == "PERSONAL":
		where = append(where, "(n.org_id IS NULL AND n.user_id = ?)")
		args = append(args, u.ID)
	case strings.HasPrefix(scope, "ORG:"):
		orgID, err := strconv.ParseInt(strings.TrimPrefix(scope, "ORG:"), 10, 64)
		if err != nil || orgID <= 0 {
			writeJSONError(w, http.StatusBadRequest, "Organizzazione non valida")
			return
		}
		if _, ok := s.getUserOrgRole(u.ID, orgID); !ok && !u.IsAdmin {
			writeJSONError(w, http.StatusForbidden, "Non sei membro di questa organizzazione")
			return
		}
		where = append(where, "n.org_id = ?")
		args = append(args, orgID)
	default:
		where = append(where, `((n.org_id IS NULL AND n.user_id = ?) OR (n.org_id IS NOT NULL AND mym.user_id IS NOT NULL))`)
		args = append(args, u.ID)
	}

	if tokens := search.Parse(q.Get("q")); len(tokens) > 0 {
		clause, sArgs := search.BuildSQLWhere(tokens, []string{
			"n.title", "n.body", "n.reference_code", "n.aircraft_type", "n.reg_marks",
			"COALESCE(o.name, '')", "COALESCE(o.code, '')",
			"COALESCE(a.username, '')", "COALESCE(a.full_name, '')",
		}, "n.ata", `EXISTS (SELECT 1 FROM note_attachments na WHERE na.note_id = n.id AND na.orig_name LIKE ? ESCAPE '\')`)
		where = append(where, clause)
		args = append(args, sArgs...)
	}
	if kind := strings.ToUpper(strings.TrimSpace(q.Get("kind"))); kind != "" && kind != "ALL" {
		where = append(where, "n.kind = ?")
		args = append(args, kind)
	}
	if ata := strings.TrimSpace(q.Get("ata")); ata != "" && !strings.EqualFold(ata, "ALL") {
		where = append(where, "(n.ata = ? OR n.ata LIKE ?)")
		args = append(args, ata, ata+"-%")
	}
	if q.Get("pinned") == "1" || strings.EqualFold(q.Get("pinned"), "true") {
		where = append(where, "n.pinned = 1")
	}

	query := fmt.Sprintf(`
		SELECT n.id, n.user_id, n.org_id, COALESCE(o.name, ''), COALESCE(o.code, ''),
		       COALESCE(NULLIF(TRIM(a.full_name), ''), a.username, ''),
		       COALESCE(mym.role, ''),
		       n.kind, n.title, n.body, n.aircraft_type, n.reg_marks,
		       n.ata, n.reference_code, n.pinned, n.created_at, n.updated_at
		FROM user_notes n
		LEFT JOIN organizations o ON o.id = n.org_id
		LEFT JOIN organization_members mym ON mym.org_id = n.org_id AND mym.user_id = ?
		LEFT JOIN users a ON a.id = n.user_id
		WHERE %s
		ORDER BY n.pinned DESC, n.updated_at DESC, n.id DESC`,
		strings.Join(where, " AND "),
	)

	rows, err := s.DB.Query(query, args...)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento note")
		return
	}
	defer rows.Close()

	items := []Note{}
	noteIDs := []int64{}
	for rows.Next() {
		var n Note
		var orgID sql.NullInt64
		var myRole string
		if err := rows.Scan(
			&n.ID, &n.UserID, &orgID, &n.OrgName, &n.OrgCode,
			&n.AuthorName, &myRole,
			&n.Kind, &n.Title, &n.Body, &n.AircraftType,
			&n.RegMarks, &n.ATA, &n.ReferenceCode, &n.Pinned, &n.CreatedAt, &n.UpdatedAt,
		); err != nil {
			continue
		}
		if orgID.Valid {
			v := orgID.Int64
			n.OrgID = &v
			n.CanManage = n.UserID == u.ID || u.IsAdmin || myRole == "LEAD"
			n.CanEdit = n.CanManage
		} else {
			n.CanManage = n.UserID == u.ID
			n.CanEdit = n.UserID == u.ID
		}
		n.Attachments = []Attachment{}
		items = append(items, n)
		noteIDs = append(noteIDs, n.ID)
	}

	attByNote := s.loadAttachmentsByNoteIDs(noteIDs)
	for i := range items {
		if list, ok := attByNote[items[i].ID]; ok {
			items[i].Attachments = list
		}
	}

	st, _ := s.ComputeStats(u.ID)
	writeJSON(w, http.StatusOK, map[string]any{
		"notes":                  items,
		"stats":                  st,
		"orgs":                   s.listUserOrgs(u.ID),
		"can_upload_attachments": !isDemoUser(u) && s.AttachmentsDir != "",
		"max_attachment_mb":      s.maxAttachmentMB(),
		"max_attachments_note":   MaxAttachmentsPerNote,
	})
}

func (s *Service) handleCreate(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)

	var in Note
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	if err := normalizeNote(&in); err != nil {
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

	pinnedInt := 0
	if in.Pinned {
		pinnedInt = 1
	}
	now := time.Now().Format("2006-01-02 15:04:05")

	res, err := s.DB.Exec(`
		INSERT INTO user_notes (
			user_id, org_id, kind, title, body, aircraft_type, reg_marks,
			ata, reference_code, pinned, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		u.ID, orgArg, in.Kind, in.Title, in.Body, in.AircraftType, in.RegMarks,
		in.ATA, in.ReferenceCode, pinnedInt, now, now,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio nota")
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
	in.Attachments = []Attachment{}
	in.CreatedAt = now
	in.UpdatedAt = now
	writeJSON(w, http.StatusCreated, map[string]any{"note": in})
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
	if err := s.DB.QueryRow(`SELECT user_id, org_id FROM user_notes WHERE id = ?`, id).Scan(&ownerID, &curOrgID); err != nil {
		writeJSONError(w, http.StatusNotFound, "Nota non trovata")
		return
	}
	if !s.canManageNote(u, ownerID, curOrgID) {
		writeJSONError(w, http.StatusForbidden, "Non hai i permessi per modificare questa nota")
		return
	}

	var in Note
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	if err := normalizeNote(&in); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	var orgArg any = nil
	if in.OrgID != nil && *in.OrgID > 0 {
		// Changing/keeping an org note: caller must belong to target org (or be admin)
		if !u.IsAdmin {
			if _, ok := s.getUserOrgRole(u.ID, *in.OrgID); !ok {
				writeJSONError(w, http.StatusForbidden, "Non sei membro dell'organizzazione selezionata")
				return
			}
		}
		orgArg = *in.OrgID
	} else if curOrgID.Valid && ownerID != u.ID {
		// Prevent a lead from moving someone else's org note into their own personal notes
		orgArg = curOrgID.Int64
		v := curOrgID.Int64
		in.OrgID = &v
	}

	pinnedInt := 0
	if in.Pinned {
		pinnedInt = 1
	}
	now := time.Now().Format("2006-01-02 15:04:05")

	res, err := s.DB.Exec(`
		UPDATE user_notes
		SET org_id = ?, kind = ?, title = ?, body = ?, aircraft_type = ?, reg_marks = ?,
		    ata = ?, reference_code = ?, pinned = ?, updated_at = ?
		WHERE id = ?`,
		orgArg, in.Kind, in.Title, in.Body, in.AircraftType, in.RegMarks,
		in.ATA, in.ReferenceCode, pinnedInt, now, id,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore aggiornamento nota")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Nota non trovata")
		return
	}

	in.ID = id
	in.UserID = ownerID
	in.CanEdit = true
	in.CanManage = true
	in.UpdatedAt = now
	writeJSON(w, http.StatusOK, map[string]any{"note": in})
}

func (s *Service) handleTogglePin(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	var ownerID int64
	var orgID sql.NullInt64
	var pinned bool
	if err := s.DB.QueryRow(`SELECT user_id, org_id, pinned FROM user_notes WHERE id = ?`, id).Scan(&ownerID, &orgID, &pinned); err != nil {
		writeJSONError(w, http.StatusNotFound, "Nota non trovata")
		return
	}
	if !s.canManageNote(u, ownerID, orgID) {
		writeJSONError(w, http.StatusForbidden, "Non hai i permessi per fissare questa nota")
		return
	}

	next := 1
	if pinned {
		next = 0
	}
	if _, err := s.DB.Exec(`UPDATE user_notes SET pinned = ? WHERE id = ?`, next, id); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore aggiornamento pin")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"id": id, "pinned": next == 1})
}

func (s *Service) handleDelete(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	var ownerID int64
	var orgID sql.NullInt64
	if err := s.DB.QueryRow(`SELECT user_id, org_id FROM user_notes WHERE id = ?`, id).Scan(&ownerID, &orgID); err != nil {
		writeJSONError(w, http.StatusNotFound, "Nota non trovata")
		return
	}
	if !s.canManageNote(u, ownerID, orgID) {
		writeJSONError(w, http.StatusForbidden, "Non hai i permessi per eliminare questa nota")
		return
	}

	storedFiles := s.collectNoteAttachmentFiles(id)

	res, err := s.DB.Exec(`DELETE FROM user_notes WHERE id = ?`, id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore eliminazione nota")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Nota non trovata")
		return
	}

	s.removeStoredFiles(storedFiles)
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
