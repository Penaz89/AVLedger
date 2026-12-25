package backup

import (
	"archive/zip"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"avledger/internal/attach"
	"avledger/internal/audit"
)

const (
	fullBackupSchema        = "avledger.full-backup.v1"
	maxFullBackupDBBytes    = 250 << 20 // 250 MB uncompressed DB cap
	maxFullBackupAttFile    = 60 << 20  // 60 MB single attachment cap
	maxFullBackupAttTotal   = 500 << 20 // 500 MB total uncompressed attachments cap
	maxFullBackupAttCount   = 10000
)

type FullBackupManifest struct {
	Schema           string `json:"schema"`
	App              string `json:"app"`
	AppVersion       string `json:"app_version,omitempty"`
	CreatedAtUTC     string `json:"created_at_utc"`
	DBSizeBytes      int64  `json:"db_size_bytes"`
	AttachmentsCount int    `json:"attachments_count"`
	AttachmentsBytes int64  `json:"attachments_bytes"`
}

type FullRestoreResult struct {
	SafetyBackup        BackupInfo
	TablesRestored      int
	AttachmentsRestored int
}

// tempWorkDir prefers BackupDir (on the persistent volume) over /tmp so large full backups
// never exhaust Docker's small tmpfs /tmp mount.
func (s *Service) tempWorkDir() string {
	if dir := strings.TrimSpace(s.Opts.BackupDir); dir != "" {
		if err := os.MkdirAll(dir, 0o755); err == nil {
			return dir
		}
	}
	return os.TempDir()
}

func (s *Service) currentAttachmentsStats() (int, int64) {
	dir := strings.TrimSpace(s.Opts.AttachmentsDir)
	if dir == "" {
		return 0, 0
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return 0, 0
	}
	count := 0
	var total int64
	for _, e := range entries {
		if e.IsDir() || strings.HasSuffix(e.Name(), ".tmp") {
			continue
		}
		if info, err := e.Info(); err == nil {
			count++
			total += info.Size()
		}
	}
	return count, total
}

func collectReferencedAttachments(conn *sql.DB) ([]string, error) {
	tables := []string{"note_attachments", "cert_attachments", "tool_attachments"}
	seen := make(map[string]struct{})
	for _, tbl := range tables {
		var exists int
		if err := conn.QueryRow(
			"SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name = ?", tbl,
		).Scan(&exists); err != nil || exists == 0 {
			continue
		}
		rows, err := conn.Query("SELECT stored_name FROM " + tbl)
		if err != nil {
			return nil, fmt.Errorf("lettura allegati da %s fallita: %w", tbl, err)
		}
		for rows.Next() {
			var name string
			if rows.Scan(&name) == nil && isSafeStoredFilename(name) {
				seen[name] = struct{}{}
			}
		}
		rows.Close()
	}
	out := make([]string, 0, len(seen))
	for name := range seen {
		out = append(out, name)
	}
	sort.Strings(out)
	return out, nil
}

func isSafeStoredFilename(name string) bool {
	if name == "" || strings.HasSuffix(name, ".tmp") {
		return false
	}
	if strings.Contains(name, "/") || strings.Contains(name, "\\") || strings.Contains(name, "..") {
		return false
	}
	return filepath.Base(name) == name
}

func cleanBackupZipPath(raw string) (string, bool) {
	s := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	s = strings.TrimPrefix(s, "./")
	s = strings.TrimPrefix(s, "/")
	if s == "" || strings.Contains(s, "..") {
		return "", false
	}
	cleaned := path.Clean(s)
	if cleaned == "." || strings.HasPrefix(cleaned, "/") || strings.HasPrefix(cleaned, "../") {
		return "", false
	}
	return cleaned, true
}

func isZipArchiveFile(filePath string) bool {
	f, err := os.Open(filePath)
	if err != nil {
		return false
	}
	defer f.Close()
	magic := make([]byte, 4)
	n, err := io.ReadFull(f, magic)
	return err == nil && n == 4 && magic[0] == 'P' && magic[1] == 'K' && (magic[2] == 3 || magic[2] == 5)
}

func (s *Service) streamUploadedBackupPart(mr *multipart.Reader, maxBytes int64) (string, string, string, int, string) {
	var (
		tmpPath    string
		origName   string
		passphrase string
	)
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			if tmpPath != "" {
				_ = os.Remove(tmpPath)
			}
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				return "", "", "", http.StatusRequestEntityTooLarge, "File troppo grande (max 500 MB)"
			}
			return "", "", "", http.StatusBadRequest, "Errore lettura upload multipart"
		}
		if part.FormName() == "passphrase" {
			raw, _ := io.ReadAll(io.LimitReader(part, 1024))
			_ = part.Close()
			passphrase = string(raw)
			continue
		}
		if part.FormName() != "file" {
			_ = part.Close()
			continue
		}
		if tmpPath != "" {
			_ = part.Close()
			continue
		}

		origName = part.FileName()
		if strings.TrimSpace(origName) == "" {
			origName = "backup_upload"
		}

		tmpFile, err := os.CreateTemp(s.tempWorkDir(), ".avledger_restore_upload_*.tmp")
		if err != nil {
			_ = part.Close()
			return "", "", "", http.StatusInternalServerError, "Errore salvataggio file temporaneo"
		}
		tmpPath = tmpFile.Name()

		written, copyErr := io.Copy(tmpFile, io.LimitReader(part, maxBytes+1))
		_ = part.Close()
		closeErr := tmpFile.Close()
		if copyErr != nil || closeErr != nil {
			_ = os.Remove(tmpPath)
			var maxErr *http.MaxBytesError
			if errors.As(copyErr, &maxErr) {
				return "", "", "", http.StatusRequestEntityTooLarge, "File troppo grande (max 500 MB)"
			}
			return "", "", "", http.StatusBadRequest, "Errore lettura file caricato"
		}
		if written == 0 {
			_ = os.Remove(tmpPath)
			return "", "", "", http.StatusBadRequest, "Il file di backup è vuoto"
		}
		if written > maxBytes {
			_ = os.Remove(tmpPath)
			return "", "", "", http.StatusRequestEntityTooLarge, "File troppo grande (max 500 MB)"
		}
	}
	if tmpPath == "" {
		return "", "", "", http.StatusBadRequest, "File .db, .zip o .zip.enc mancante"
	}
	return tmpPath, origName, passphrase, 0, ""
}

// WriteFullBackupZip creates a consistent full-instance .zip archive containing:
//   - manifest.json
//   - avledger.db (compacted SQLite snapshot via VACUUM INTO)
//   - attachments/<stored_name> (all physical PDF/image files referenced by the snapshot)
func (s *Service) WriteFullBackupZip(w io.Writer) (FullBackupManifest, error) {
	tmpFile, err := os.CreateTemp(s.tempWorkDir(), ".avledger_full_snap_*.db")
	if err != nil {
		return FullBackupManifest{}, fmt.Errorf("errore file snapshot temporaneo: %w", err)
	}
	snapPath := tmpFile.Name()
	_ = tmpFile.Close()
	_ = os.Remove(snapPath)
	defer os.Remove(snapPath)

	s.mu.Lock()
	err = s.vacuumInto(snapPath)
	s.mu.Unlock()
	if err != nil {
		return FullBackupManifest{}, fmt.Errorf("errore generazione snapshot SQLite: %w", err)
	}

	// Never embed S3 credentials or encryption passphrase inside exported full backup archives
	if err := stripCloudSecretsFromSnapshot(snapPath); err != nil {
		return FullBackupManifest{}, fmt.Errorf("errore rimozione credenziali cloud dallo snapshot: %w", err)
	}

	snapStat, err := os.Stat(snapPath)
	if err != nil {
		return FullBackupManifest{}, err
	}

	// Open the point-in-time snapshot DB to list the exact referenced attachment files
	type bundledFile struct {
		name string
		path string
		size int64
		mod  time.Time
	}
	var attFiles []bundledFile
	var attTotalBytes int64

	if attDir := strings.TrimSpace(s.Opts.AttachmentsDir); attDir != "" {
		snapDB, err := sql.Open("sqlite", snapPath)
		if err != nil {
			return FullBackupManifest{}, fmt.Errorf("errore apertura snapshot: %w", err)
		}
		refNames, qErr := collectReferencedAttachments(snapDB)
		_ = snapDB.Close()
		if qErr != nil {
			return FullBackupManifest{}, qErr
		}
		for _, name := range refNames {
			fullPath := filepath.Join(attDir, name)
			st, statErr := os.Stat(fullPath)
			if statErr != nil || st.IsDir() {
				continue
			}
			attFiles = append(attFiles, bundledFile{
				name: name,
				path: fullPath,
				size: st.Size(),
				mod:  st.ModTime(),
			})
			attTotalBytes += st.Size()
		}
	}

	manifest := FullBackupManifest{
		Schema:           fullBackupSchema,
		App:              "AVLedger",
		AppVersion:       s.Opts.AppVersion,
		CreatedAtUTC:     time.Now().UTC().Format(time.RFC3339),
		DBSizeBytes:      snapStat.Size(),
		AttachmentsCount: len(attFiles),
		AttachmentsBytes: attTotalBytes,
	}

	zw := zip.NewWriter(w)

	// 1. manifest.json
	manifestBytes, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		_ = zw.Close()
		return FullBackupManifest{}, err
	}
	mw, err := zw.CreateHeader(&zip.FileHeader{
		Name:     "manifest.json",
		Method:   zip.Deflate,
		Modified: time.Now().UTC(),
	})
	if err != nil {
		_ = zw.Close()
		return FullBackupManifest{}, err
	}
	if _, err := mw.Write(manifestBytes); err != nil {
		_ = zw.Close()
		return FullBackupManifest{}, err
	}

	// 2. avledger.db (Deflate compresses SQLite well)
	dbFile, err := os.Open(snapPath)
	if err != nil {
		_ = zw.Close()
		return FullBackupManifest{}, err
	}
	dbW, err := zw.CreateHeader(&zip.FileHeader{
		Name:     "avledger.db",
		Method:   zip.Deflate,
		Modified: snapStat.ModTime(),
	})
	if err != nil {
		_ = dbFile.Close()
		_ = zw.Close()
		return FullBackupManifest{}, err
	}
	if _, err := io.Copy(dbW, dbFile); err != nil {
		_ = dbFile.Close()
		_ = zw.Close()
		return FullBackupManifest{}, err
	}
	_ = dbFile.Close()

	// 3. attachments/<stored_name> (Store avoids wasted CPU on already-compressed photos/PDFs)
	for _, bf := range attFiles {
		f, err := os.Open(bf.path)
		if err != nil {
			continue
		}
		aw, err := zw.CreateHeader(&zip.FileHeader{
			Name:     "attachments/" + bf.name,
			Method:   zip.Store,
			Modified: bf.mod,
		})
		if err != nil {
			_ = f.Close()
			_ = zw.Close()
			return FullBackupManifest{}, err
		}
		if _, err := io.Copy(aw, f); err != nil {
			_ = f.Close()
			_ = zw.Close()
			return FullBackupManifest{}, err
		}
		_ = f.Close()
	}

	if err := zw.Close(); err != nil {
		return FullBackupManifest{}, err
	}
	return manifest, nil
}

func (s *Service) handleDownloadFullZip(w http.ResponseWriter, r *http.Request) {
	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Minute))

	// Build ZIP into a temporary file on the persistent volume first so errors return clean JSON
	// and the client receives an accurate Content-Length header.
	tmpZip, err := os.CreateTemp(s.tempWorkDir(), ".avledger_full_zip_*.zip")
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore creazione file archivio temporaneo")
		return
	}
	tmpZipPath := tmpZip.Name()
	defer os.Remove(tmpZipPath)

	if _, err := s.WriteFullBackupZip(tmpZip); err != nil {
		_ = tmpZip.Close()
		writeJSONError(w, http.StatusInternalServerError, "Errore generazione backup completo: "+err.Error())
		return
	}
	if err := tmpZip.Close(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore chiusura archivio backup")
		return
	}

	f, err := os.Open(tmpZipPath)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore apertura archivio backup")
		return
	}
	defer f.Close()

	st, err := f.Stat()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore lettura dimensione archivio")
		return
	}

	filename := fmt.Sprintf("avledger_full_backup_%s.zip", time.Now().Format("2006-01-02_150405"))
	s.logAudit(audit.SeverityInfo, "BACKUP_DOWNLOAD", backupActor(r), filename, audit.ClientIP(r),
		fmt.Sprintf("Full ZIP download (%d bytes)", st.Size()))
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.Header().Set("Content-Length", fmt.Sprintf("%d", st.Size()))
	w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, f)
}

// RestoreFromZip validates a full-instance AVLedger .zip backup (avledger.db + attachments/*),
// creates an automatic pre-restore DB safety snapshot, restores the SQLite database atomically,
// restores all referenced attachment files, and prunes orphaned files on disk.
func (s *Service) RestoreFromZip(ctx context.Context, zipPath, keepSessionToken string) (FullRestoreResult, error) {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return FullRestoreResult{}, fmt.Errorf("archivio ZIP non valido o danneggiato")
	}
	defer zr.Close()

	var dbEntry *zip.File
	attEntries := make(map[string]*zip.File)

	for _, zf := range zr.File {
		if zf.FileInfo().IsDir() {
			continue
		}
		if zf.Mode()&os.ModeSymlink != 0 {
			continue
		}
		cleanName, ok := cleanBackupZipPath(zf.Name)
		if !ok {
			continue
		}
		if cleanName == "avledger.db" {
			dbEntry = zf
			continue
		}
		if strings.HasPrefix(cleanName, "attachments/") {
			base := strings.TrimPrefix(cleanName, "attachments/")
			if isSafeStoredFilename(base) {
				if len(attEntries) >= maxFullBackupAttCount {
					return FullRestoreResult{}, fmt.Errorf("troppi allegati nell'archivio ZIP (max %d)", maxFullBackupAttCount)
				}
				attEntries[base] = zf
			}
		}
	}

	if dbEntry == nil {
		return FullRestoreResult{}, fmt.Errorf("archivio ZIP non riconosciuto: manca avledger.db (per i backup personali usa Impostazioni → Migrazione)")
	}

	// 1. Extract avledger.db to temp file and validate integrity before modifying anything
	tmpDBFile, err := os.CreateTemp(s.tempWorkDir(), ".avledger_zip_db_*.db")
	if err != nil {
		return FullRestoreResult{}, fmt.Errorf("errore file temporaneo database")
	}
	tmpDBPath := tmpDBFile.Name()
	defer os.Remove(tmpDBPath)

	dbRC, err := dbEntry.Open()
	if err != nil {
		_ = tmpDBFile.Close()
		return FullRestoreResult{}, fmt.Errorf("impossibile leggere avledger.db dallo ZIP")
	}
	writtenDB, copyErr := io.Copy(tmpDBFile, io.LimitReader(dbRC, maxFullBackupDBBytes+1))
	_ = dbRC.Close()
	closeErr := tmpDBFile.Close()
	if copyErr != nil || closeErr != nil {
		return FullRestoreResult{}, fmt.Errorf("errore estrazione avledger.db dallo ZIP")
	}
	if writtenDB > maxFullBackupDBBytes {
		return FullRestoreResult{}, fmt.Errorf("database nello ZIP troppo grande (max 250 MB)")
	}

	if err := validateSQLiteBackup(tmpDBPath); err != nil {
		return FullRestoreResult{}, err
	}

	// 2. Determine which attachments are referenced by the snapshot DB and pre-validate them in the ZIP
	snapDB, err := sql.Open("sqlite", tmpDBPath)
	if err != nil {
		return FullRestoreResult{}, fmt.Errorf("impossibile leggere allegati dal backup")
	}
	refList, refErr := collectReferencedAttachments(snapDB)
	_ = snapDB.Close()
	if refErr != nil {
		return FullRestoreResult{}, refErr
	}
	refSet := make(map[string]struct{}, len(refList))
	for _, name := range refList {
		refSet[name] = struct{}{}
	}

	type validatedAtt struct {
		name string
		zf   *zip.File
	}
	var toRestore []validatedAtt
	var totalAttBytes int64
	if strings.TrimSpace(s.Opts.AttachmentsDir) != "" {
		for name, zf := range attEntries {
			if _, referenced := refSet[name]; !referenced {
				continue
			}
			rc, err := zf.Open()
			if err != nil {
				return FullRestoreResult{}, fmt.Errorf("impossibile leggere allegato %s dallo ZIP", name)
			}
			headerBuf := make([]byte, 512)
			nHdr, hdrErr := io.ReadFull(rc, headerBuf)
			if hdrErr != nil && hdrErr != io.ErrUnexpectedEOF && hdrErr != io.EOF {
				_ = rc.Close()
				return FullRestoreResult{}, fmt.Errorf("allegato %s corrotto nello ZIP", name)
			}
			headerBuf = headerBuf[:nHdr]
			if _, _, ok := attach.DetectAllowedMime(headerBuf); !ok {
				_ = rc.Close()
				return FullRestoreResult{}, fmt.Errorf("formato allegato non consentito nello ZIP (%s)", name)
			}
			restN, drainErr := io.Copy(io.Discard, io.LimitReader(rc, maxFullBackupAttFile-int64(nHdr)+1))
			_ = rc.Close()
			if drainErr != nil {
				return FullRestoreResult{}, fmt.Errorf("errore verifica allegato %s nello ZIP", name)
			}
			fileBytes := int64(nHdr) + restN
			if fileBytes > maxFullBackupAttFile {
				return FullRestoreResult{}, fmt.Errorf("allegato %s troppo grande nello ZIP", name)
			}
			totalAttBytes += fileBytes
			if totalAttBytes > maxFullBackupAttTotal {
				return FullRestoreResult{}, fmt.Errorf("dimensione totale allegati nello ZIP supera il limite (max 500 MB)")
			}
			toRestore = append(toRestore, validatedAtt{name: name, zf: zf})
		}
	}

	// 3. Restore SQLite database atomically (creates automatic pre_restore snapshot + preserves admin session + reloads modules)
	safety, tables, err := s.RestoreFromFile(ctx, tmpDBPath, keepSessionToken)
	if err != nil {
		return FullRestoreResult{}, err
	}

	// 4. Write validated attachments into AttachmentsDir atomically and prune stale orphans
	restoredAtts := 0
	if attDir := strings.TrimSpace(s.Opts.AttachmentsDir); attDir != "" {
		if err := os.MkdirAll(attDir, 0o750); err != nil {
			return FullRestoreResult{SafetyBackup: safety, TablesRestored: tables},
				fmt.Errorf("database ripristinato ma impossibile creare directory allegati: %w", err)
		}
		for _, item := range toRestore {
			rc, err := item.zf.Open()
			if err != nil {
				return FullRestoreResult{SafetyBackup: safety, TablesRestored: tables, AttachmentsRestored: restoredAtts},
					fmt.Errorf("database ripristinato ma impossibile leggere allegato %s dallo ZIP: %w", item.name, err)
			}
			finalPath := filepath.Join(attDir, item.name)
			tmpAttPath := finalPath + ".tmp"
			outF, err := os.OpenFile(tmpAttPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o640)
			if err != nil {
				_ = rc.Close()
				return FullRestoreResult{SafetyBackup: safety, TablesRestored: tables, AttachmentsRestored: restoredAtts},
					fmt.Errorf("database ripristinato ma errore scrittura allegato %s: %w", item.name, err)
			}
			_, copyErr := io.Copy(outF, io.LimitReader(rc, maxFullBackupAttFile))
			_ = rc.Close()
			closeErr := outF.Close()
			if copyErr != nil || closeErr != nil {
				_ = os.Remove(tmpAttPath)
				if copyErr != nil {
					return FullRestoreResult{SafetyBackup: safety, TablesRestored: tables, AttachmentsRestored: restoredAtts},
						fmt.Errorf("database ripristinato ma errore copia allegato %s: %w", item.name, copyErr)
				}
				return FullRestoreResult{SafetyBackup: safety, TablesRestored: tables, AttachmentsRestored: restoredAtts},
					fmt.Errorf("database ripristinato ma errore salvataggio allegato %s: %w", item.name, closeErr)
			}
			if err := os.Rename(tmpAttPath, finalPath); err != nil {
				_ = os.Remove(tmpAttPath)
				return FullRestoreResult{SafetyBackup: safety, TablesRestored: tables, AttachmentsRestored: restoredAtts},
					fmt.Errorf("database ripristinato ma errore finalizzazione allegato %s: %w", item.name, err)
			}
			restoredAtts++
		}
		attach.PruneOrphanFiles(s.DB, attDir)
	}

	return FullRestoreResult{
		SafetyBackup:        safety,
		TablesRestored:      tables,
		AttachmentsRestored: restoredAtts,
	}, nil
}
