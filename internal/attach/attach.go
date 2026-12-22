package attach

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
)

const (
	MaxAttachmentsPerItem     = 10
	DefaultMaxAttachmentBytes = 10 << 20 // 10 MB
)

type UploadedFile struct {
	OrigName   string
	StoredName string
	MimeType   string
	SizeBytes  int64
	FinalPath  string
}

func EffectiveMaxBytes(v int64) int64 {
	if v > 0 {
		return v
	}
	return DefaultMaxAttachmentBytes
}

func EffectiveMaxMB(v int64) int {
	mb := int(EffectiveMaxBytes(v) >> 20)
	if mb < 1 {
		return 1
	}
	return mb
}

func DetectAllowedMime(data []byte) (mime string, ext string, ok bool) {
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

func SanitizeOrigFilename(raw, fallbackExt string) string {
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

func IsGeckoAndroid(r *http.Request) bool {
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

func FormatContentDisposition(disposition, origName, fallbackExt string) string {
	safeName := SanitizeOrigFilename(origName, fallbackExt)
	asciiName := asciiFallbackFilename(safeName, fallbackExt)
	encoded := url.PathEscape(safeName)
	return fmt.Sprintf(`%s; filename="%s"; filename*=UTF-8''%s`, disposition, asciiName, encoded)
}

func RandomHex(nBytes int) (string, error) {
	buf := make([]byte, nBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

// SaveUploadedFile validates, detects magic-byte MIME, and atomically stores an uploaded
// multipart file ("file" form field) inside dir using "<prefix>_<rand><ext>".
func SaveUploadedFile(w http.ResponseWriter, r *http.Request, dir, prefix string, maxBytes int64) (UploadedFile, int, string) {
	if dir == "" {
		return UploadedFile{}, http.StatusServiceUnavailable, "Storage allegati non configurato"
	}
	maxB := EffectiveMaxBytes(maxBytes)
	maxMB := EffectiveMaxMB(maxB)

	r.Body = http.MaxBytesReader(w, r.Body, maxB+512*1024)
	if err := r.ParseMultipartForm(maxB); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return UploadedFile{}, http.StatusRequestEntityTooLarge, fmt.Sprintf("File troppo grande (max %d MB)", maxMB)
		}
		return UploadedFile{}, http.StatusBadRequest, "Richiesta upload non valida"
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}

	file, hdr, err := r.FormFile("file")
	if err != nil {
		return UploadedFile{}, http.StatusBadRequest, "Nessun file ricevuto"
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, maxB+1))
	if err != nil {
		return UploadedFile{}, http.StatusBadRequest, "Errore lettura file"
	}
	if len(data) == 0 {
		return UploadedFile{}, http.StatusBadRequest, "Il file è vuoto"
	}
	if int64(len(data)) > maxB {
		return UploadedFile{}, http.StatusRequestEntityTooLarge, fmt.Sprintf("File troppo grande (max %d MB)", maxMB)
	}

	mimeType, ext, ok := DetectAllowedMime(data)
	if !ok {
		return UploadedFile{}, http.StatusUnsupportedMediaType, "Formato non supportato: sono consentiti solo foto (JPG, PNG, WebP) e PDF"
	}

	if err := os.MkdirAll(dir, 0o750); err != nil {
		return UploadedFile{}, http.StatusInternalServerError, "Impossibile inizializzare directory allegati"
	}

	randID, err := RandomHex(12)
	if err != nil {
		return UploadedFile{}, http.StatusInternalServerError, "Errore generazione ID allegato"
	}
	storedName := fmt.Sprintf("%s_%s%s", prefix, randID, ext)
	finalPath := filepath.Join(dir, storedName)
	tmpPath := finalPath + ".tmp"

	if err := os.WriteFile(tmpPath, data, 0o640); err != nil {
		return UploadedFile{}, http.StatusInternalServerError, "Errore salvataggio file allegato"
	}
	if err := os.Rename(tmpPath, finalPath); err != nil {
		_ = os.Remove(tmpPath)
		return UploadedFile{}, http.StatusInternalServerError, "Errore finalizzazione file allegato"
	}

	return UploadedFile{
		OrigName:   SanitizeOrigFilename(hdr.Filename, ext),
		StoredName: storedName,
		MimeType:   mimeType,
		SizeBytes:  int64(len(data)),
		FinalPath:  finalPath,
	}, 0, ""
}

// ServeStoredFile streams a stored photo/PDF inline or as an attachment download (?download=1),
// applying strict sandbox headers and the Firefox Android PWA PDF download workaround.
func ServeStoredFile(w http.ResponseWriter, r *http.Request, dir, storedName, origName, mimeType string) (int, string) {
	if dir == "" {
		return http.StatusNotFound, "Allegato non disponibile"
	}
	if storedName == "" || filepath.Base(storedName) != storedName || strings.Contains(storedName, "..") {
		return http.StatusBadRequest, "Nome file non valido"
	}

	fullPath := filepath.Join(dir, storedName)
	f, err := os.Open(fullPath)
	if err != nil {
		return http.StatusNotFound, "File allegato mancante"
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil || stat.IsDir() {
		return http.StatusNotFound, "File allegato non valido"
	}

	isDownload := false
	if dl := r.URL.Query().Get("download"); dl == "1" || strings.EqualFold(dl, "true") {
		isDownload = true
	}
	extFallback := filepath.Ext(storedName)
	safeName := SanitizeOrigFilename(origName, extFallback)
	if extFallback != "" && filepath.Ext(safeName) == "" {
		safeName += extFallback
	}

	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Vary", "Cookie, User-Agent")

	if isDownload {
		ct := mimeType
		if mimeType == "application/pdf" && IsGeckoAndroid(r) {
			ct = "application/octet-stream"
		}
		w.Header().Set("Content-Type", ct)
		w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
		w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
		w.Header().Set("Content-Disposition", FormatContentDisposition("attachment", safeName, extFallback))
		w.Header().Set("Content-Length", strconv.FormatInt(stat.Size(), 10))
		w.WriteHeader(http.StatusOK)
		_, _ = io.Copy(w, f)
		return 0, ""
	}

	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; object-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'")
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.Header().Set("Content-Disposition", FormatContentDisposition("inline", safeName, extFallback))
	http.ServeContent(w, r, safeName, stat.ModTime(), f)
	return 0, ""
}

func RemoveStoredFiles(dir string, names []string) {
	if dir == "" || len(names) == 0 {
		return
	}
	for _, name := range names {
		if name == "" || filepath.Base(name) != name || strings.Contains(name, "..") {
			continue
		}
		_ = os.Remove(filepath.Join(dir, name))
	}
}

// PruneOrphanFiles removes any physical file in dir that is not referenced by any of the
// attachment tables (note_attachments, cert_attachments, tool_attachments).
func PruneOrphanFiles(conn *sql.DB, dir string) {
	if conn == nil || dir == "" {
		return
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}

	valid := map[string]struct{}{}
	tables := []string{"note_attachments", "cert_attachments", "tool_attachments"}
	for _, tbl := range tables {
		rows, qErr := conn.Query("SELECT stored_name FROM " + tbl)
		if qErr != nil {
			// If a required attachment table cannot be read, abort pruning to avoid deleting valid files.
			return
		}
		for rows.Next() {
			var name string
			if rows.Scan(&name) == nil && name != "" {
				valid[name] = struct{}{}
			}
		}
		rows.Close()
	}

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
		_ = os.Remove(filepath.Join(dir, name))
	}
}
