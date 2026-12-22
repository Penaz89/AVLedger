package tooling

import (
	"database/sql"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"avledger/internal/attach"
	"avledger/internal/auth"
)

func isDemoUser(u *auth.User) bool {
	return u != nil && strings.EqualFold(u.Username, "demo")
}

func (s *Service) canViewTool(u *auth.User, ownerID int64, orgID sql.NullInt64) bool {
	if !orgID.Valid {
		return ownerID == u.ID
	}
	if u.IsAdmin {
		return true
	}
	_, ok := s.getUserOrgRole(u.ID, orgID.Int64)
	return ok
}

func (s *Service) loadAttachmentsByToolIDs(toolIDs []int64) map[int64][]Attachment {
	out := make(map[int64][]Attachment, len(toolIDs))
	if len(toolIDs) == 0 {
		return out
	}
	placeholders := make([]string, len(toolIDs))
	args := make([]any, len(toolIDs))
	for i, id := range toolIDs {
		placeholders[i] = "?"
		args[i] = id
	}
	q := fmt.Sprintf(`
		SELECT id, tool_id, orig_name, mime_type, size_bytes, created_at
		FROM tool_attachments
		WHERE tool_id IN (%s)
		ORDER BY id ASC`, strings.Join(placeholders, ","))

	rows, err := s.DB.Query(q, args...)
	if err != nil {
		return out
	}
	defer rows.Close()

	for rows.Next() {
		var a Attachment
		if err := rows.Scan(&a.ID, &a.ToolID, &a.OrigName, &a.MimeType, &a.SizeBytes, &a.CreatedAt); err != nil {
			continue
		}
		a.IsImage = strings.HasPrefix(a.MimeType, "image/")
		out[a.ToolID] = append(out[a.ToolID], a)
	}
	return out
}

func (s *Service) collectToolAttachmentFiles(toolID int64) []string {
	rows, err := s.DB.Query(`SELECT stored_name FROM tool_attachments WHERE tool_id = ?`, toolID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var names []string
	for rows.Next() {
		var name string
		if rows.Scan(&name) == nil && name != "" {
			names = append(names, name)
		}
	}
	return names
}

func (s *Service) handleUploadAttachment(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	if isDemoUser(u) {
		writeJSONError(w, http.StatusForbidden, "L'account demo non può caricare allegati")
		return
	}

	toolID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || toolID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID strumento non valido")
		return
	}

	var ownerID int64
	var orgID sql.NullInt64
	if err := s.DB.QueryRow(`SELECT user_id, org_id FROM user_tools WHERE id = ?`, toolID).Scan(&ownerID, &orgID); err != nil {
		writeJSONError(w, http.StatusNotFound, "Strumento non trovato")
		return
	}
	if !s.canManageTool(u, ownerID, orgID) {
		writeJSONError(w, http.StatusForbidden, "Non hai i permessi per aggiungere allegati a questo strumento")
		return
	}

	var currentCount int
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM tool_attachments WHERE tool_id = ?`, toolID).Scan(&currentCount)
	if currentCount >= attach.MaxAttachmentsPerItem {
		writeJSONError(w, http.StatusBadRequest, fmt.Sprintf("Limite massimo di %d allegati per strumento raggiunto", attach.MaxAttachmentsPerItem))
		return
	}

	up, status, errMsg := attach.SaveUploadedFile(w, r, s.AttachmentsDir, fmt.Sprintf("t%d", toolID), s.MaxAttachmentBytes)
	if errMsg != "" {
		writeJSONError(w, status, errMsg)
		return
	}

	now := time.Now().Format("2006-01-02 15:04:05")
	res, err := s.DB.Exec(`
		INSERT INTO tool_attachments (tool_id, user_id, orig_name, stored_name, mime_type, size_bytes, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		toolID, u.ID, up.OrigName, up.StoredName, up.MimeType, up.SizeBytes, now,
	)
	if err != nil {
		_ = os.Remove(up.FinalPath)
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio metadati allegato")
		return
	}
	attID, _ := res.LastInsertId()
	_, _ = s.DB.Exec(`UPDATE user_tools SET updated_at = ? WHERE id = ?`, now, toolID)

	att := Attachment{
		ID:        attID,
		ToolID:    toolID,
		OrigName:  up.OrigName,
		MimeType:  up.MimeType,
		SizeBytes: up.SizeBytes,
		IsImage:   strings.HasPrefix(up.MimeType, "image/"),
		CreatedAt: now,
	}
	writeJSON(w, http.StatusCreated, map[string]any{"attachment": att})
}

func (s *Service) handleServeAttachment(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)

	attID, err := strconv.ParseInt(r.PathValue("attId"), 10, 64)
	if err != nil || attID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID allegato non valido")
		return
	}

	var (
		origName   string
		storedName string
		mimeType   string
		ownerID    int64
		orgID      sql.NullInt64
	)
	err = s.DB.QueryRow(`
		SELECT a.orig_name, a.stored_name, a.mime_type, t.user_id, t.org_id
		FROM tool_attachments a
		JOIN user_tools t ON t.id = a.tool_id
		WHERE a.id = ?`, attID,
	).Scan(&origName, &storedName, &mimeType, &ownerID, &orgID)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "Allegato non trovato")
		return
	}
	if !s.canViewTool(u, ownerID, orgID) {
		writeJSONError(w, http.StatusForbidden, "Non hai i permessi per accedere a questo allegato")
		return
	}

	if status, errMsg := attach.ServeStoredFile(w, r, s.AttachmentsDir, storedName, origName, mimeType); errMsg != "" {
		writeJSONError(w, status, errMsg)
	}
}

func (s *Service) handleDeleteAttachment(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	if isDemoUser(u) {
		writeJSONError(w, http.StatusForbidden, "L'account demo non può modificare allegati")
		return
	}

	attID, err := strconv.ParseInt(r.PathValue("attId"), 10, 64)
	if err != nil || attID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID allegato non valido")
		return
	}

	var (
		toolID     int64
		storedName string
		ownerID    int64
		orgID      sql.NullInt64
	)
	err = s.DB.QueryRow(`
		SELECT a.tool_id, a.stored_name, t.user_id, t.org_id
		FROM tool_attachments a
		JOIN user_tools t ON t.id = a.tool_id
		WHERE a.id = ?`, attID,
	).Scan(&toolID, &storedName, &ownerID, &orgID)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "Allegato non trovato")
		return
	}
	if !s.canManageTool(u, ownerID, orgID) {
		writeJSONError(w, http.StatusForbidden, "Non hai i permessi per eliminare questo allegato")
		return
	}

	res, err := s.DB.Exec(`DELETE FROM tool_attachments WHERE id = ?`, attID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore eliminazione allegato")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Allegato non trovato")
		return
	}

	attach.RemoveStoredFiles(s.AttachmentsDir, []string{storedName})
	now := time.Now().Format("2006-01-02 15:04:05")
	_, _ = s.DB.Exec(`UPDATE user_tools SET updated_at = ? WHERE id = ?`, now, toolID)

	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}
