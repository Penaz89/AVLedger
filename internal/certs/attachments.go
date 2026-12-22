package certs

import (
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

func (s *Service) loadAttachmentsByCertIDs(certIDs []int64) map[int64][]Attachment {
	out := make(map[int64][]Attachment, len(certIDs))
	if len(certIDs) == 0 {
		return out
	}
	placeholders := make([]string, len(certIDs))
	args := make([]any, len(certIDs))
	for i, id := range certIDs {
		placeholders[i] = "?"
		args[i] = id
	}
	q := fmt.Sprintf(`
		SELECT id, cert_id, orig_name, mime_type, size_bytes, created_at
		FROM cert_attachments
		WHERE cert_id IN (%s)
		ORDER BY id ASC`, strings.Join(placeholders, ","))

	rows, err := s.DB.Query(q, args...)
	if err != nil {
		return out
	}
	defer rows.Close()

	for rows.Next() {
		var a Attachment
		if err := rows.Scan(&a.ID, &a.CertID, &a.OrigName, &a.MimeType, &a.SizeBytes, &a.CreatedAt); err != nil {
			continue
		}
		a.IsImage = strings.HasPrefix(a.MimeType, "image/")
		out[a.CertID] = append(out[a.CertID], a)
	}
	return out
}

func (s *Service) collectCertAttachmentFiles(certID int64) []string {
	rows, err := s.DB.Query(`SELECT stored_name FROM cert_attachments WHERE cert_id = ?`, certID)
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

	certID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || certID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID certificato non valido")
		return
	}

	var ownerID int64
	if err := s.DB.QueryRow(`SELECT user_id FROM user_certs WHERE id = ?`, certID).Scan(&ownerID); err != nil {
		writeJSONError(w, http.StatusNotFound, "Certificato non trovato")
		return
	}
	if ownerID != u.ID {
		writeJSONError(w, http.StatusForbidden, "Non hai i permessi per aggiungere allegati a questo certificato")
		return
	}

	var currentCount int
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM cert_attachments WHERE cert_id = ?`, certID).Scan(&currentCount)
	if currentCount >= attach.MaxAttachmentsPerItem {
		writeJSONError(w, http.StatusBadRequest, fmt.Sprintf("Limite massimo di %d allegati per certificato raggiunto", attach.MaxAttachmentsPerItem))
		return
	}

	up, status, errMsg := attach.SaveUploadedFile(w, r, s.AttachmentsDir, fmt.Sprintf("c%d", certID), s.MaxAttachmentBytes)
	if errMsg != "" {
		writeJSONError(w, status, errMsg)
		return
	}

	now := time.Now().Format("2006-01-02 15:04:05")
	res, err := s.DB.Exec(`
		INSERT INTO cert_attachments (cert_id, user_id, orig_name, stored_name, mime_type, size_bytes, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		certID, u.ID, up.OrigName, up.StoredName, up.MimeType, up.SizeBytes, now,
	)
	if err != nil {
		_ = os.Remove(up.FinalPath)
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio metadati allegato")
		return
	}
	attID, _ := res.LastInsertId()
	_, _ = s.DB.Exec(`UPDATE user_certs SET updated_at = ? WHERE id = ?`, now, certID)

	att := Attachment{
		ID:        attID,
		CertID:    certID,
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
	)
	err = s.DB.QueryRow(`
		SELECT a.orig_name, a.stored_name, a.mime_type, c.user_id
		FROM cert_attachments a
		JOIN user_certs c ON c.id = a.cert_id
		WHERE a.id = ?`, attID,
	).Scan(&origName, &storedName, &mimeType, &ownerID)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "Allegato non trovato")
		return
	}
	if ownerID != u.ID {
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
		certID     int64
		storedName string
		ownerID    int64
	)
	err = s.DB.QueryRow(`
		SELECT a.cert_id, a.stored_name, c.user_id
		FROM cert_attachments a
		JOIN user_certs c ON c.id = a.cert_id
		WHERE a.id = ?`, attID,
	).Scan(&certID, &storedName, &ownerID)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "Allegato non trovato")
		return
	}
	if ownerID != u.ID {
		writeJSONError(w, http.StatusForbidden, "Non hai i permessi per eliminare questo allegato")
		return
	}

	res, err := s.DB.Exec(`DELETE FROM cert_attachments WHERE id = ?`, attID)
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
	_, _ = s.DB.Exec(`UPDATE user_certs SET updated_at = ? WHERE id = ?`, now, certID)

	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}
