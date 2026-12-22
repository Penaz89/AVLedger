package notes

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

const (
	MaxAttachmentsPerNote     = attach.MaxAttachmentsPerItem
	DefaultMaxAttachmentBytes = attach.DefaultMaxAttachmentBytes
)

func isDemoUser(u *auth.User) bool {
	return u != nil && strings.EqualFold(u.Username, "demo")
}

func (s *Service) maxAttachmentMB() int {
	return attach.EffectiveMaxMB(s.MaxAttachmentBytes)
}

func (s *Service) canViewNote(u *auth.User, ownerID int64, orgID sql.NullInt64) bool {
	if !orgID.Valid {
		return ownerID == u.ID
	}
	if u.IsAdmin {
		return true
	}
	_, ok := s.getUserOrgRole(u.ID, orgID.Int64)
	return ok
}

func (s *Service) loadAttachmentsByNoteIDs(noteIDs []int64) map[int64][]Attachment {
	out := make(map[int64][]Attachment, len(noteIDs))
	if len(noteIDs) == 0 {
		return out
	}
	placeholders := make([]string, len(noteIDs))
	args := make([]any, len(noteIDs))
	for i, id := range noteIDs {
		placeholders[i] = "?"
		args[i] = id
	}
	q := fmt.Sprintf(`
		SELECT id, note_id, orig_name, mime_type, size_bytes, created_at
		FROM note_attachments
		WHERE note_id IN (%s)
		ORDER BY id ASC`, strings.Join(placeholders, ","))

	rows, err := s.DB.Query(q, args...)
	if err != nil {
		return out
	}
	defer rows.Close()

	for rows.Next() {
		var a Attachment
		if err := rows.Scan(&a.ID, &a.NoteID, &a.OrigName, &a.MimeType, &a.SizeBytes, &a.CreatedAt); err != nil {
			continue
		}
		a.IsImage = strings.HasPrefix(a.MimeType, "image/")
		out[a.NoteID] = append(out[a.NoteID], a)
	}
	return out
}

func (s *Service) collectNoteAttachmentFiles(noteID int64) []string {
	rows, err := s.DB.Query(`SELECT stored_name FROM note_attachments WHERE note_id = ?`, noteID)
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

func (s *Service) removeStoredFiles(names []string) {
	attach.RemoveStoredFiles(s.AttachmentsDir, names)
}

// PruneOrphanFiles removes any physical file in AttachmentsDir that no longer has a DB row
// across note, cert, and tooling attachment tables.
func (s *Service) PruneOrphanFiles() {
	attach.PruneOrphanFiles(s.DB, s.AttachmentsDir)
}

func (s *Service) handleUploadAttachment(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	if isDemoUser(u) {
		writeJSONError(w, http.StatusForbidden, "L'account demo non può caricare allegati")
		return
	}

	noteID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || noteID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID nota non valido")
		return
	}

	var ownerID int64
	var orgID sql.NullInt64
	if err := s.DB.QueryRow(`SELECT user_id, org_id FROM user_notes WHERE id = ?`, noteID).Scan(&ownerID, &orgID); err != nil {
		writeJSONError(w, http.StatusNotFound, "Nota non trovata")
		return
	}
	if !s.canManageNote(u, ownerID, orgID) {
		writeJSONError(w, http.StatusForbidden, "Non hai i permessi per aggiungere allegati a questa nota")
		return
	}

	var currentCount int
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM note_attachments WHERE note_id = ?`, noteID).Scan(&currentCount)
	if currentCount >= MaxAttachmentsPerNote {
		writeJSONError(w, http.StatusBadRequest, fmt.Sprintf("Limite massimo di %d allegati per nota raggiunto", MaxAttachmentsPerNote))
		return
	}

	up, status, errMsg := attach.SaveUploadedFile(w, r, s.AttachmentsDir, fmt.Sprintf("n%d", noteID), s.MaxAttachmentBytes)
	if errMsg != "" {
		writeJSONError(w, status, errMsg)
		return
	}

	now := time.Now().Format("2006-01-02 15:04:05")
	res, err := s.DB.Exec(`
		INSERT INTO note_attachments (note_id, user_id, orig_name, stored_name, mime_type, size_bytes, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		noteID, u.ID, up.OrigName, up.StoredName, up.MimeType, up.SizeBytes, now,
	)
	if err != nil {
		_ = os.Remove(up.FinalPath)
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio metadati allegato")
		return
	}
	attID, _ := res.LastInsertId()
	_, _ = s.DB.Exec(`UPDATE user_notes SET updated_at = ? WHERE id = ?`, now, noteID)

	att := Attachment{
		ID:        attID,
		NoteID:    noteID,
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
		SELECT a.orig_name, a.stored_name, a.mime_type, n.user_id, n.org_id
		FROM note_attachments a
		JOIN user_notes n ON n.id = a.note_id
		WHERE a.id = ?`, attID,
	).Scan(&origName, &storedName, &mimeType, &ownerID, &orgID)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "Allegato non trovato")
		return
	}
	if !s.canViewNote(u, ownerID, orgID) {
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
		noteID     int64
		storedName string
		ownerID    int64
		orgID      sql.NullInt64
	)
	err = s.DB.QueryRow(`
		SELECT a.note_id, a.stored_name, n.user_id, n.org_id
		FROM note_attachments a
		JOIN user_notes n ON n.id = a.note_id
		WHERE a.id = ?`, attID,
	).Scan(&noteID, &storedName, &ownerID, &orgID)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "Allegato non trovato")
		return
	}
	if !s.canManageNote(u, ownerID, orgID) {
		writeJSONError(w, http.StatusForbidden, "Non hai i permessi per eliminare questo allegato")
		return
	}

	res, err := s.DB.Exec(`DELETE FROM note_attachments WHERE id = ?`, attID)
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
	_, _ = s.DB.Exec(`UPDATE user_notes SET updated_at = ? WHERE id = ?`, now, noteID)

	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}
