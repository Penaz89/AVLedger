package notes

import (
	"bytes"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode"

	"avledger/internal/auth"
)

const (
	MaxAttachmentsPerNote     = 10
	DefaultMaxAttachmentBytes = 10 << 20 // 10 MB
)

func isDemoUser(u *auth.User) bool {
	return u != nil && strings.EqualFold(u.Username, "demo")
}

func (s *Service) maxAttachmentBytes() int64 {
	if s.MaxAttachmentBytes > 0 {
		return s.MaxAttachmentBytes
	}
	return DefaultMaxAttachmentBytes
}

func (s *Service) maxAttachmentMB() int {
	mb := int(s.maxAttachmentBytes() >> 20)
	if mb < 1 {
		return 1
	}
	return mb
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

func detectAllowedMime(data []byte) (mime string, ext string, ok bool) {
	if bytes.HasPrefix(data, []byte("%PDF-")) {
		return "application/pdf", ".pdf", true
	}
	if len(data) >= 12 && bytes.HasPrefix(data, []byte("RIFF")) && bytes.Equal(data[8:12], []byte("WEBP")) {
		return "image/webp", ".webp", true
	}
	detected := http.DetectContentType(data)
	switch detected {
	case "image/jpeg":
		return "image/jpeg", ".jpg", true
	case "image/png":
		return "image/png", ".png", true
	case "image/webp":
		return "image/webp", ".webp", true
	default:
		return "", "", false
	}
}

func sanitizeOrigFilename(raw, fallbackExt string) string {
	// Strip any path separators (Unix or Windows)
	s := strings.ReplaceAll(raw, "\\", "/")
	s = filepath.Base(s)
	var b strings.Builder
	for _, r := range s {
		if r == '"' || r == '\\' || r == '/' || r == ';' || unicode.IsControl(r) {
			continue
		}
		b.WriteRune(r)
	}
	clean := strings.TrimSpace(b.String())
	if clean == "" || clean == "." || clean == ".." {
		return "attachment" + fallbackExt
	}
	runes := []rune(clean)
	if len(runes) > 120 {
		ext := filepath.Ext(clean)
		if len([]rune(ext)) > 12 {
			ext = fallbackExt
		}
		base := string(runes[:120-len([]rune(ext))])
		clean = strings.TrimSpace(base) + ext
	}
	return clean
}

func isGeckoAndroid(r *http.Request) bool {
	ua := r.UserAgent()
	return strings.Contains(ua, "Android") && (strings.Contains(ua, "Firefox/") || strings.Contains(ua, "Gecko/"))
}

func asciiFallbackFilename(name, fallbackExt string) string {
	var b strings.Builder
	for _, r := range name {
		if r >= 0x20 && r <= 0x7E && r != '"' && r != '\\' && r != '/' && r != ';' {
			b.WriteRune(r)
		} else if r > 0x7E {
			b.WriteByte('_')
		}
	}
	clean := strings.TrimSpace(b.String())
	if clean == "" || clean == "." || clean == ".." {
		return "attachment" + fallbackExt
	}
	return clean
}

func formatContentDisposition(disposition, origName, fallbackExt string) string {
	safeName := sanitizeOrigFilename(origName, fallbackExt)
	asciiName := asciiFallbackFilename(safeName, fallbackExt)
	encoded := url.PathEscape(safeName)
	return fmt.Sprintf(`%s; filename="%s"; filename*=UTF-8''%s`, disposition, asciiName, encoded)
}

func randomHex(nBytes int) (string, error) {
	buf := make([]byte, nBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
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
	if s.AttachmentsDir == "" || len(names) == 0 {
		return
	}
	for _, name := range names {
		if name == "" || filepath.Base(name) != name || strings.Contains(name, "..") {
			continue
		}
		_ = os.Remove(filepath.Join(s.AttachmentsDir, name))
	}
}

// PruneOrphanFiles removes any physical file in AttachmentsDir that no longer has a DB row.
// Safe to call on startup and after cascading deletes (e.g. user or organization deletion).
func (s *Service) PruneOrphanFiles() {
	if s.AttachmentsDir == "" {
		return
	}
	entries, err := os.ReadDir(s.AttachmentsDir)
	if err != nil {
		return
	}
	rows, err := s.DB.Query(`SELECT stored_name FROM note_attachments`)
	if err != nil {
		return
	}
	valid := map[string]struct{}{}
	for rows.Next() {
		var name string
		if rows.Scan(&name) == nil && name != "" {
			valid[name] = struct{}{}
		}
	}
	rows.Close()

	cutoff := time.Now().Add(-5 * time.Minute)
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		if _, ok := valid[name]; ok {
			continue
		}
		if strings.HasSuffix(name, ".tmp") {
			if info, err := e.Info(); err == nil && info.ModTime().After(cutoff) {
				continue
			}
		}
		_ = os.Remove(filepath.Join(s.AttachmentsDir, name))
	}
}

func (s *Service) handleUploadAttachment(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	if isDemoUser(u) {
		writeJSONError(w, http.StatusForbidden, "L'account demo non può caricare allegati")
		return
	}
	if s.AttachmentsDir == "" {
		writeJSONError(w, http.StatusServiceUnavailable, "Storage allegati non configurato")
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

	maxBytes := s.maxAttachmentBytes()
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes+512*1024)
	if err := r.ParseMultipartForm(maxBytes); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeJSONError(w, http.StatusRequestEntityTooLarge, fmt.Sprintf("File troppo grande (max %d MB)", s.maxAttachmentMB()))
			return
		}
		writeJSONError(w, http.StatusBadRequest, "Richiesta upload non valida")
		return
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}

	file, hdr, err := r.FormFile("file")
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "Nessun file ricevuto")
		return
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, maxBytes+1))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "Errore lettura file")
		return
	}
	if len(data) == 0 {
		writeJSONError(w, http.StatusBadRequest, "Il file è vuoto")
		return
	}
	if int64(len(data)) > maxBytes {
		writeJSONError(w, http.StatusRequestEntityTooLarge, fmt.Sprintf("File troppo grande (max %d MB)", s.maxAttachmentMB()))
		return
	}

	mimeType, ext, ok := detectAllowedMime(data)
	if !ok {
		writeJSONError(w, http.StatusUnsupportedMediaType, "Formato non supportato: sono consentiti solo foto (JPG, PNG, WebP) e PDF")
		return
	}

	if err := os.MkdirAll(s.AttachmentsDir, 0o750); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Impossibile inizializzare directory allegati")
		return
	}

	randID, err := randomHex(12)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore generazione ID allegato")
		return
	}
	storedName := fmt.Sprintf("n%d_%s%s", noteID, randID, ext)
	finalPath := filepath.Join(s.AttachmentsDir, storedName)
	tmpPath := finalPath + ".tmp"

	if err := os.WriteFile(tmpPath, data, 0o640); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio file allegato")
		return
	}
	if err := os.Rename(tmpPath, finalPath); err != nil {
		_ = os.Remove(tmpPath)
		writeJSONError(w, http.StatusInternalServerError, "Errore finalizzazione file allegato")
		return
	}

	origName := sanitizeOrigFilename(hdr.Filename, ext)
	now := time.Now().Format("2006-01-02 15:04:05")

	res, err := s.DB.Exec(`
		INSERT INTO note_attachments (note_id, user_id, orig_name, stored_name, mime_type, size_bytes, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		noteID, u.ID, origName, storedName, mimeType, int64(len(data)), now,
	)
	if err != nil {
		_ = os.Remove(finalPath)
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio metadati allegato")
		return
	}
	attID, _ := res.LastInsertId()
	_, _ = s.DB.Exec(`UPDATE user_notes SET updated_at = ? WHERE id = ?`, now, noteID)

	att := Attachment{
		ID:        attID,
		NoteID:    noteID,
		OrigName:  origName,
		MimeType:  mimeType,
		SizeBytes: int64(len(data)),
		IsImage:   strings.HasPrefix(mimeType, "image/"),
		CreatedAt: now,
	}
	writeJSON(w, http.StatusCreated, map[string]any{"attachment": att})
}

func (s *Service) handleServeAttachment(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	if s.AttachmentsDir == "" {
		writeJSONError(w, http.StatusNotFound, "Allegato non disponibile")
		return
	}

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
	if storedName == "" || filepath.Base(storedName) != storedName || strings.Contains(storedName, "..") {
		writeJSONError(w, http.StatusBadRequest, "Nome file non valido")
		return
	}

	fullPath := filepath.Join(s.AttachmentsDir, storedName)
	f, err := os.Open(fullPath)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "File allegato mancante")
		return
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil || stat.IsDir() {
		writeJSONError(w, http.StatusNotFound, "File allegato non valido")
		return
	}

	isDownload := false
	if dl := r.URL.Query().Get("download"); dl == "1" || strings.EqualFold(dl, "true") {
		isDownload = true
	}
	extFallback := filepath.Ext(storedName)
	safeName := sanitizeOrigFilename(origName, extFallback)
	if extFallback != "" && filepath.Ext(safeName) == "" {
		safeName += extFallback
	}

	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Vary", "Cookie, User-Agent")

	if isDownload {
		ct := mimeType
		// Firefox for Android (GeckoView) installed PWAs intercept Content-Type: application/pdf
		// even with Content-Disposition: attachment, stalling on about:blank instead of downloading.
		// Serving PDFs as application/octet-stream + nosniff forces Firefox Android's DownloadManager
		// while preserving the exact .pdf filename from Content-Disposition.
		if mimeType == "application/pdf" && isGeckoAndroid(r) {
			ct = "application/octet-stream"
		}
		w.Header().Set("Content-Type", ct)
		w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
		w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
		w.Header().Set("Content-Disposition", formatContentDisposition("attachment", safeName, extFallback))
		w.Header().Set("Content-Length", strconv.FormatInt(stat.Size(), 10))
		w.WriteHeader(http.StatusOK)
		_, _ = io.Copy(w, f)
		return
	}

	// Inline preview: block scripts while allowing built-in browser PDF & image viewers
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; object-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'")
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.Header().Set("Content-Disposition", formatContentDisposition("inline", safeName, extFallback))
	http.ServeContent(w, r, safeName, stat.ModTime(), f)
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

	s.removeStoredFiles([]string{storedName})
	now := time.Now().Format("2006-01-02 15:04:05")
	_, _ = s.DB.Exec(`UPDATE user_notes SET updated_at = ? WHERE id = ?`, now, noteID)

	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}
