package backup

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"avledger/internal/audit"
	"avledger/internal/auth"
)

var validBackupName = regexp.MustCompile(`^avledger_(auto|manual|pre_restore)_[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}\.db$`)

type Options struct {
	DBPath         string
	BackupDir      string
	AttachmentsDir string
	AppVersion     string
	IntervalHours  int
	RetentionDays  int
}

type BackupInfo struct {
	Name      string `json:"name"`
	Kind      string `json:"kind"` // "auto" or "manual"
	SizeBytes int64  `json:"size_bytes"`
	CreatedAt string `json:"created_at"` // RFC3339
}

type Service struct {
	DB           *sql.DB
	Auth         *auth.Service
	Audit        *audit.Service
	Opts         Options
	S3HTTPClient *http.Client // optional custom HTTP client (used in tests)
	mu           sync.Mutex
	cloudMu      sync.Mutex
}

func (s *Service) logAudit(severity, action, actor, target, ip, detail string) {
	if s != nil && s.Audit != nil {
		s.Audit.Record(severity, audit.CatBackup, action, actor, target, ip, detail)
	}
}

func backupActor(r *http.Request) string {
	if u := auth.CurrentUser(r); u != nil {
		return u.Username
	}
	return "admin"
}

func NewService(db *sql.DB, authSvc *auth.Service, opts Options) *Service {
	if strings.TrimSpace(opts.BackupDir) == "" {
		opts.BackupDir = filepath.Join(filepath.Dir(opts.DBPath), "backups")
	}
	if opts.RetentionDays <= 0 {
		opts.RetentionDays = 14
	}
	return &Service{
		DB:   db,
		Auth: authSvc,
		Opts: opts,
	}
}

func (s *Service) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/admin/backups", s.Auth.RequireAdmin(s.handleList))
	mux.HandleFunc("POST /api/admin/backups", s.Auth.RequireAdmin(s.handleCreate))
	mux.HandleFunc("GET /api/admin/backups/live", s.Auth.RequireAdmin(s.handleDownloadLive))
	mux.HandleFunc("GET /api/admin/backups/full", s.Auth.RequireAdmin(s.handleDownloadFullZip))
	mux.HandleFunc("POST /api/admin/backups/restore-upload", s.Auth.RequireAdmin(s.handleRestoreUpload))
	mux.HandleFunc("GET /api/admin/backups/cloud", s.Auth.RequireAdmin(s.handleCloudGetConfig))
	mux.HandleFunc("PUT /api/admin/backups/cloud", s.Auth.RequireAdmin(s.handleCloudSaveConfig))
	mux.HandleFunc("POST /api/admin/backups/cloud/test", s.Auth.RequireAdmin(s.handleCloudTest))
	mux.HandleFunc("POST /api/admin/backups/cloud/run", s.Auth.RequireAdmin(s.handleCloudRunNow))
	mux.HandleFunc("GET /api/admin/backups/cloud/list", s.Auth.RequireAdmin(s.handleCloudList))
	mux.HandleFunc("POST /api/admin/backups/cloud/restore", s.Auth.RequireAdmin(s.handleCloudRestore))
	mux.HandleFunc("DELETE /api/admin/backups/cloud/object", s.Auth.RequireAdmin(s.handleCloudDeleteObject))
	mux.HandleFunc("GET /api/admin/backups/{name}/download", s.Auth.RequireAdmin(s.handleDownloadFile))
	mux.HandleFunc("POST /api/admin/backups/{name}/restore", s.Auth.RequireAdmin(s.handleRestoreFile))
	mux.HandleFunc("DELETE /api/admin/backups/{name}", s.Auth.RequireAdmin(s.handleDelete))
}

// Start launches the automatic background SQLite & optional S3 cloud backup schedulers until ctx is cancelled.
func (s *Service) Start(ctx context.Context) {
	s.cleanStaleTempFiles()
	s.startCloudScheduler(ctx)

	if s.Opts.IntervalHours <= 0 {
		log.Println("backup: automatic local SQLite backups disabled (BACKUP_INTERVAL_HOURS=0)")
		return
	}

	if err := os.MkdirAll(s.Opts.BackupDir, 0o755); err != nil {
		log.Printf("backup: failed to create backup dir %s: %v", s.Opts.BackupDir, err)
		return
	}

	interval := time.Duration(s.Opts.IntervalHours) * time.Hour
	log.Printf("backup: scheduler active (dir=%s, every=%dh, retention=%dd)",
		s.Opts.BackupDir, s.Opts.IntervalHours, s.Opts.RetentionDays)

	checkAndRun := func() {
		if s.shouldRunAutoBackup(interval) {
			info, err := s.CreateSnapshot("auto")
			if err != nil {
				log.Printf("backup: automatic snapshot failed: %v", err)
				s.logAudit(audit.SeverityCrit, "BACKUP_FAIL", "system", "", "", "Auto snapshot failed: "+err.Error())
				return
			}
			pruned := s.PruneOldAutoBackups()
			log.Printf("backup: automatic snapshot saved (%s, %d bytes, pruned=%d)",
				info.Name, info.SizeBytes, pruned)
			s.logAudit(audit.SeverityInfo, "BACKUP_SNAPSHOT", "system", info.Name, "",
				fmt.Sprintf("Auto snapshot (%d bytes, pruned=%d)", info.SizeBytes, pruned))
		}
	}

	go func() {
		// Short initial delay so HTTP server is immediately ready first
		select {
		case <-time.After(3 * time.Second):
			checkAndRun()
		case <-ctx.Done():
			return
		}

		ticker := time.NewTicker(1 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				checkAndRun()
			case <-ctx.Done():
				return
			}
		}
	}()
}

func (s *Service) shouldRunAutoBackup(interval time.Duration) bool {
	items, err := s.ListBackups()
	if err != nil {
		return true
	}
	for _, it := range items {
		if it.Kind != "auto" {
			continue
		}
		ts, err := time.Parse(time.RFC3339, it.CreatedAt)
		if err != nil {
			continue
		}
		// ListBackups is sorted newest first
		return time.Since(ts) >= interval
	}
	return true
}

// CreateSnapshot creates a consistent compacted SQLite backup using VACUUM INTO.
func (s *Service) CreateSnapshot(kind string) (BackupInfo, error) {
	if kind != "auto" && kind != "pre_restore" {
		kind = "manual"
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if err := os.MkdirAll(s.Opts.BackupDir, 0o755); err != nil {
		return BackupInfo{}, fmt.Errorf("create backup dir: %w", err)
	}

	now := time.Now()
	name := fmt.Sprintf("avledger_%s_%s.db", kind, now.Format("2006-01-02_150405"))
	finalPath := filepath.Join(s.Opts.BackupDir, name)
	tmpPath := filepath.Join(s.Opts.BackupDir, fmt.Sprintf(".tmp_%d_%s", now.UnixNano(), name))

	// Ensure tmpPath does not exist before VACUUM INTO
	_ = os.Remove(tmpPath)

	if err := s.vacuumInto(tmpPath); err != nil {
		_ = os.Remove(tmpPath)
		return BackupInfo{}, err
	}

	if err := stripCloudSecretsFromSnapshot(tmpPath); err != nil {
		_ = os.Remove(tmpPath)
		return BackupInfo{}, fmt.Errorf("strip cloud secrets: %w", err)
	}

	if err := os.Rename(tmpPath, finalPath); err != nil {
		_ = os.Remove(tmpPath)
		return BackupInfo{}, fmt.Errorf("finalize backup file: %w", err)
	}

	st, err := os.Stat(finalPath)
	if err != nil {
		return BackupInfo{}, err
	}

	return BackupInfo{
		Name:      name,
		Kind:      kind,
		SizeBytes: st.Size(),
		CreatedAt: st.ModTime().UTC().Format(time.RFC3339),
	}, nil
}

func (s *Service) vacuumInto(targetPath string) error {
	absPath, err := filepath.Abs(targetPath)
	if err != nil {
		absPath = targetPath
	}
	escaped := strings.ReplaceAll(absPath, "'", "''")
	if _, err := s.DB.Exec(fmt.Sprintf("VACUUM INTO '%s'", escaped)); err != nil {
		return fmt.Errorf("sqlite VACUUM INTO failed: %w", err)
	}
	return nil
}

// PruneOldAutoBackups deletes automatic backups older than RetentionDays while always keeping at least 1 auto backup.
func (s *Service) PruneOldAutoBackups() int {
	if s.Opts.RetentionDays <= 0 {
		return 0
	}
	items, err := s.ListBackups()
	if err != nil {
		return 0
	}

	cutoff := time.Now().AddDate(0, 0, -s.Opts.RetentionDays)
	autoSeen := 0
	pruned := 0
	for _, it := range items {
		if it.Kind != "auto" {
			continue
		}
		autoSeen++
		if autoSeen == 1 {
			// Always retain the most recent auto backup
			continue
		}
		ts, err := time.Parse(time.RFC3339, it.CreatedAt)
		if err != nil {
			continue
		}
		if ts.Before(cutoff) {
			if os.Remove(filepath.Join(s.Opts.BackupDir, it.Name)) == nil {
				pruned++
			}
		}
	}
	return pruned
}

func (s *Service) ListBackups() ([]BackupInfo, error) {
	entries, err := os.ReadDir(s.Opts.BackupDir)
	if err != nil {
		if os.IsNotExist(err) {
			return []BackupInfo{}, nil
		}
		return nil, err
	}

	items := make([]BackupInfo, 0, len(entries))
	for _, de := range entries {
		if de.IsDir() {
			continue
		}
		name := de.Name()
		m := validBackupName.FindStringSubmatch(name)
		if m == nil {
			continue
		}
		info, err := de.Info()
		if err != nil {
			continue
		}
		items = append(items, BackupInfo{
			Name:      name,
			Kind:      m[1],
			SizeBytes: info.Size(),
			CreatedAt: info.ModTime().UTC().Format(time.RFC3339),
		})
	}

	sort.Slice(items, func(i, j int) bool {
		if items[i].CreatedAt == items[j].CreatedAt {
			return items[i].Name > items[j].Name
		}
		return items[i].CreatedAt > items[j].CreatedAt
	})

	return items, nil
}

func (s *Service) cleanStaleTempFiles() int {
	dir := strings.TrimSpace(s.Opts.BackupDir)
	if dir == "" {
		return 0
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return 0
	}
	cutoff := time.Now().Add(-1 * time.Hour)
	removed := 0
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		if !strings.HasPrefix(name, ".avledger_") && !strings.HasPrefix(name, ".tmp_") {
			continue
		}
		info, err := e.Info()
		if err != nil || info.ModTime().After(cutoff) {
			continue
		}
		if os.Remove(filepath.Join(dir, name)) == nil {
			removed++
		}
	}
	if removed > 0 {
		log.Printf("backup: cleaned %d stale temporary file(s) from %s", removed, dir)
	}
	return removed
}

func (s *Service) currentDBSize() int64 {
	var total int64
	for _, p := range []string{s.Opts.DBPath, s.Opts.DBPath + "-wal"} {
		if st, err := os.Stat(p); err == nil {
			total += st.Size()
		}
	}
	return total
}

func (s *Service) handleList(w http.ResponseWriter, r *http.Request) {
	items, err := s.ListBackups()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore lettura backup")
		return
	}
	attCount, attBytes := s.currentAttachmentsStats()
	writeJSON(w, http.StatusOK, map[string]any{
		"backups": items,
		"config": map[string]any{
			"backup_dir":             s.Opts.BackupDir,
			"interval_hours":         s.Opts.IntervalHours,
			"retention_days":         s.Opts.RetentionDays,
			"db_size_bytes":          s.currentDBSize(),
			"attachments_count":      attCount,
			"attachments_size_bytes": attBytes,
			"has_attachments_dir":    strings.TrimSpace(s.Opts.AttachmentsDir) != "",
		},
	})
}

func (s *Service) handleCreate(w http.ResponseWriter, r *http.Request) {
	info, err := s.CreateSnapshot("manual")
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore creazione backup: "+err.Error())
		return
	}
	s.logAudit(audit.SeverityInfo, "BACKUP_SNAPSHOT", backupActor(r), info.Name, audit.ClientIP(r),
		fmt.Sprintf("Manual DB snapshot (%d bytes)", info.SizeBytes))
	writeJSON(w, http.StatusCreated, map[string]any{
		"backup": info,
	})
}

func (s *Service) handleDownloadLive(w http.ResponseWriter, r *http.Request) {
	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Minute))

	tmpFile, err := os.CreateTemp(s.tempWorkDir(), ".avledger_live_*.db")
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore file temporaneo")
		return
	}
	tmpPath := tmpFile.Name()
	tmpFile.Close()
	_ = os.Remove(tmpPath)
	defer os.Remove(tmpPath)

	s.mu.Lock()
	err = s.vacuumInto(tmpPath)
	s.mu.Unlock()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore generazione snapshot live")
		return
	}
	if err := stripCloudSecretsFromSnapshot(tmpPath); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore pulizia credenziali snapshot live")
		return
	}

	filename := fmt.Sprintf("avledger_backup_%s.db", time.Now().Format("2006-01-02_150405"))
	s.logAudit(audit.SeverityInfo, "BACKUP_DOWNLOAD", backupActor(r), filename, audit.ClientIP(r), "Live SQLite DB download")
	streamSQLiteFile(w, tmpPath, filename)
}

func (s *Service) handleDownloadFile(w http.ResponseWriter, r *http.Request) {
	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Minute))

	name := r.PathValue("name")
	if !validBackupName.MatchString(name) {
		writeJSONError(w, http.StatusBadRequest, "Nome file backup non valido")
		return
	}
	fullPath := filepath.Join(s.Opts.BackupDir, name)
	if _, err := os.Stat(fullPath); err != nil {
		writeJSONError(w, http.StatusNotFound, "Backup non trovato")
		return
	}
	s.logAudit(audit.SeverityInfo, "BACKUP_DOWNLOAD", backupActor(r), name, audit.ClientIP(r), "Snapshot DB download")
	streamSQLiteFile(w, fullPath, name)
}

func (s *Service) handleDelete(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !validBackupName.MatchString(name) {
		writeJSONError(w, http.StatusBadRequest, "Nome file backup non valido")
		return
	}
	fullPath := filepath.Join(s.Opts.BackupDir, name)
	if err := os.Remove(fullPath); err != nil {
		if os.IsNotExist(err) {
			writeJSONError(w, http.StatusNotFound, "Backup non trovato")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "Errore eliminazione backup")
		return
	}
	s.logAudit(audit.SeverityWarn, "BACKUP_DELETE", backupActor(r), name, audit.ClientIP(r), "Local snapshot deleted")
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *Service) handleRestoreFile(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !validBackupName.MatchString(name) {
		writeJSONError(w, http.StatusBadRequest, "Nome file backup non valido")
		return
	}
	fullPath := filepath.Join(s.Opts.BackupDir, name)
	if _, err := os.Stat(fullPath); err != nil {
		writeJSONError(w, http.StatusNotFound, "Backup non trovato")
		return
	}

	var sessToken string
	if c, err := r.Cookie(auth.SessionCookieName); err == nil {
		sessToken = c.Value
	}

	safety, tables, err := s.RestoreFromFile(r.Context(), fullPath, sessToken)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	log.Printf("backup: restored from snapshot %s (tables=%d, safety=%s)", name, tables, safety.Name)
	s.logAudit(audit.SeverityWarn, "BACKUP_RESTORE", backupActor(r), name, audit.ClientIP(r),
		fmt.Sprintf("Snapshot restored (tables=%d, safety=%s)", tables, safety.Name))
	writeJSON(w, http.StatusOK, map[string]any{
		"status":          "restored",
		"restored_from":   name,
		"safety_backup":   safety.Name,
		"tables_restored": tables,
	})
}

func (s *Service) handleRestoreUpload(w http.ResponseWriter, r *http.Request) {
	const maxUploadBytes = 500 << 20 // 500 MB (supports full DB + attachments .zip)
	rc := http.NewResponseController(w)
	_ = rc.SetReadDeadline(time.Now().Add(10 * time.Minute))
	_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Minute))

	r.Body = http.MaxBytesReader(w, r.Body, maxUploadBytes)
	mr, err := r.MultipartReader()
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "Richiesta upload multipart non valida")
		return
	}

	tmpPath, origFilename, passphrase, status, errMsg := s.streamUploadedBackupPart(mr, maxUploadBytes)
	if errMsg != "" {
		writeJSONError(w, status, errMsg)
		return
	}
	defer os.Remove(tmpPath)

	var sessToken string
	if c, err := r.Cookie(auth.SessionCookieName); err == nil {
		sessToken = c.Value
	}

	restorePath := tmpPath
	if isEncryptedBackupFile(tmpPath) {
		if passphrase == "" {
			passphrase = s.LoadCloudConfig().EncryptionPassphrase
		}
		decFile, err := os.CreateTemp(s.tempWorkDir(), ".avledger_upload_dec_*.zip")
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore file temporaneo decifratura")
			return
		}
		decPath := decFile.Name()
		_ = decFile.Close()
		defer os.Remove(decPath)

		if err := decryptFileStreaming(tmpPath, decPath, passphrase); err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		restorePath = decPath
	}

	if isZipArchiveFile(restorePath) {
		res, err := s.RestoreFromZip(r.Context(), restorePath, sessToken)
		if err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		log.Printf("backup: restored FULL ZIP %q (tables=%d, attachments=%d, safety=%s)",
			origFilename, res.TablesRestored, res.AttachmentsRestored, res.SafetyBackup.Name)
		s.logAudit(audit.SeverityWarn, "BACKUP_RESTORE", backupActor(r), origFilename, audit.ClientIP(r),
			fmt.Sprintf("Full ZIP restored (tables=%d, attachments=%d, safety=%s)", res.TablesRestored, res.AttachmentsRestored, res.SafetyBackup.Name))
		writeJSON(w, http.StatusOK, map[string]any{
			"status":               "restored",
			"format":               "zip",
			"restored_from":        origFilename,
			"safety_backup":        res.SafetyBackup.Name,
			"tables_restored":      res.TablesRestored,
			"attachments_restored": res.AttachmentsRestored,
		})
		return
	}

	safety, tables, err := s.RestoreFromFile(r.Context(), restorePath, sessToken)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	log.Printf("backup: restored from uploaded DB file %q (tables=%d, safety=%s)", origFilename, tables, safety.Name)
	s.logAudit(audit.SeverityWarn, "BACKUP_RESTORE", backupActor(r), origFilename, audit.ClientIP(r),
		fmt.Sprintf("Uploaded DB restored (tables=%d, safety=%s)", tables, safety.Name))
	writeJSON(w, http.StatusOK, map[string]any{
		"status":               "restored",
		"format":               "db",
		"restored_from":        origFilename,
		"safety_backup":        safety.Name,
		"tables_restored":      tables,
		"attachments_restored": 0,
	})
}

func validateSQLiteBackup(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return fmt.Errorf("impossibile leggere il file di backup")
	}
	magic := make([]byte, 16)
	n, err := io.ReadFull(f, magic)
	f.Close()
	if err != nil || n < 16 || string(magic) != "SQLite format 3\x00" {
		return fmt.Errorf("file non valido: non è un database SQLite 3")
	}

	checkDB, err := sql.Open("sqlite", path)
	if err != nil {
		return fmt.Errorf("impossibile aprire il database di backup: %w", err)
	}
	defer checkDB.Close()

	var integrity string
	if err := checkDB.QueryRow("PRAGMA integrity_check").Scan(&integrity); err != nil || strings.ToLower(integrity) != "ok" {
		return fmt.Errorf("controllo integrità SQLite fallito (%s)", integrity)
	}

	for _, reqTable := range []string{"users", "logbook_entries"} {
		var name string
		err := checkDB.QueryRow("SELECT name FROM sqlite_master WHERE type='table' AND name = ?", reqTable).Scan(&name)
		if err != nil {
			return fmt.Errorf("database non compatibile con AVLedger (tabella %q mancante)", reqTable)
		}
	}

	var adminCount int
	if err := checkDB.QueryRow("SELECT COUNT(*) FROM users WHERE is_admin = 1").Scan(&adminCount); err != nil || adminCount < 1 {
		return fmt.Errorf("il backup non contiene alcun account amministratore")
	}
	return nil
}

// RestoreFromFile validates sourcePath, creates a pre-restore safety snapshot,
// and atomically restores all AVLedger tables inside the live WAL database.
func (s *Service) RestoreFromFile(ctx context.Context, sourcePath, keepSessionToken string) (BackupInfo, int, error) {
	if err := validateSQLiteBackup(sourcePath); err != nil {
		return BackupInfo{}, 0, err
	}

	// Always save an automatic pre-restore safety snapshot first
	safety, err := s.CreateSnapshot("pre_restore")
	if err != nil {
		return BackupInfo{}, 0, fmt.Errorf("impossibile creare snapshot di sicurezza pre-ripristino: %w", err)
	}

	absSource, err := filepath.Abs(sourcePath)
	if err != nil {
		absSource = sourcePath
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	committed := false
	defer func() {
		if committed && s.Auth != nil {
			s.Auth.ReloadInstanceModules()
		}
	}()

	conn, err := s.DB.Conn(ctx)
	if err != nil {
		return safety, 0, fmt.Errorf("connessione DB fallita: %w", err)
	}
	defer conn.Close()

	// Remember live cloud backup & admin notification configs so restoring a backup keeps instance secrets intact
	var keepCloudCfg string
	hasKeepCloudCfg := false
	if err := conn.QueryRowContext(ctx,
		"SELECT value FROM main.app_settings WHERE key = ?", appSettingCloudConfigKey,
	).Scan(&keepCloudCfg); err == nil && strings.TrimSpace(keepCloudCfg) != "" {
		hasKeepCloudCfg = true
	}
	var keepAdminNotifyCfg string
	hasKeepAdminNotifyCfg := false
	if err := conn.QueryRowContext(ctx,
		"SELECT value FROM main.app_settings WHERE key = ?", appSettingAdminNotifyConfigKey,
	).Scan(&keepAdminNotifyCfg); err == nil && strings.TrimSpace(keepAdminNotifyCfg) != "" {
		hasKeepAdminNotifyCfg = true
	}

	// Remember current admin session (full metadata) so the admin stays logged in after restore if user still exists
	var (
		keepID         string
		keepUserID     int64
		keepUA         string
		keepIP         string
		keepLastSeen   int64
		keepExp        int64
		keepCreatedAt  int64
		hasKeepSession bool
	)
	if keepSessionToken != "" {
		if err := conn.QueryRowContext(ctx,
			`SELECT COALESCE(id, ''), user_id, COALESCE(user_agent, ''), COALESCE(ip_address, ''),
			        COALESCE(last_seen_at, 0), expires_at, COALESCE(created_at, 0)
			 FROM main.sessions WHERE token = ?`,
			keepSessionToken,
		).Scan(&keepID, &keepUserID, &keepUA, &keepIP, &keepLastSeen, &keepExp, &keepCreatedAt); err == nil {
			if keepCreatedAt == 0 {
				keepCreatedAt = time.Now().Unix()
			}
			hasKeepSession = true
		}
	}

	// Foreign keys and ATTACH must be configured outside of a transaction in SQLite
	if _, err := conn.ExecContext(ctx, "PRAGMA foreign_keys = OFF"); err != nil {
		return safety, 0, fmt.Errorf("disabilitazione foreign_keys fallita: %w", err)
	}
	defer func() {
		_, _ = conn.ExecContext(context.Background(), "PRAGMA foreign_keys = ON")
	}()

	escaped := strings.ReplaceAll(absSource, "'", "''")
	if _, err := conn.ExecContext(ctx, fmt.Sprintf("ATTACH DATABASE '%s' AS restore_src", escaped)); err != nil {
		return safety, 0, fmt.Errorf("attach backup fallito: %w", err)
	}
	defer func() {
		_, _ = conn.ExecContext(context.Background(), "DETACH DATABASE restore_src")
	}()

	mainTables, err := listSchemaTables(ctx, conn, "main")
	if err != nil {
		return safety, 0, fmt.Errorf("lettura schema locale fallita: %w", err)
	}
	srcTablesList, err := listSchemaTables(ctx, conn, "restore_src")
	if err != nil {
		return safety, 0, fmt.Errorf("lettura schema backup fallita: %w", err)
	}
	srcTables := make(map[string]bool, len(srcTablesList))
	for _, tbl := range srcTablesList {
		srcTables[tbl] = true
	}

	// Precompute column intersections before starting the write transaction
	tableCols := make(map[string][]string, len(mainTables))
	for _, tbl := range mainTables {
		if !srcTables[tbl] {
			continue
		}
		mCols, err := listTableColumns(ctx, conn, "main", tbl)
		if err != nil {
			return safety, 0, err
		}
		sCols, err := listTableColumns(ctx, conn, "restore_src", tbl)
		if err != nil {
			return safety, 0, err
		}
		sSet := make(map[string]bool, len(sCols))
		for _, c := range sCols {
			sSet[c] = true
		}
		var common []string
		for _, c := range mCols {
			if sSet[c] {
				common = append(common, quoteIdent(c))
			}
		}
		tableCols[tbl] = common
	}

	if _, err := conn.ExecContext(ctx, "BEGIN IMMEDIATE"); err != nil {
		return safety, 0, fmt.Errorf("inizio transazione restore fallito: %w", err)
	}
	defer func() {
		if !committed {
			_, _ = conn.ExecContext(context.Background(), "ROLLBACK")
		}
	}()

	restoredCount := 0
	for _, tbl := range mainTables {
		qTbl := quoteIdent(tbl)
		if _, err := conn.ExecContext(ctx, fmt.Sprintf("DELETE FROM main.%s", qTbl)); err != nil {
			return safety, 0, fmt.Errorf("pulizia tabella %s fallita: %w", tbl, err)
		}
		cols := tableCols[tbl]
		if len(cols) == 0 {
			continue
		}
		colList := strings.Join(cols, ", ")
		q := fmt.Sprintf("INSERT INTO main.%s (%s) SELECT %s FROM restore_src.%s", qTbl, colList, colList, qTbl)
		if _, err := conn.ExecContext(ctx, q); err != nil {
			return safety, 0, fmt.Errorf("ripristino tabella %s fallito: %w", tbl, err)
		}
		restoredCount++
	}

	// Restore AUTOINCREMENT counters if sqlite_sequence exists in both DBs
	var hasMainSeq, hasSrcSeq int
	_ = conn.QueryRowContext(ctx, "SELECT COUNT(*) FROM main.sqlite_master WHERE type='table' AND name='sqlite_sequence'").Scan(&hasMainSeq)
	_ = conn.QueryRowContext(ctx, "SELECT COUNT(*) FROM restore_src.sqlite_master WHERE type='table' AND name='sqlite_sequence'").Scan(&hasSrcSeq)
	if hasMainSeq > 0 && hasSrcSeq > 0 {
		_, _ = conn.ExecContext(ctx, "DELETE FROM main.sqlite_sequence")
		_, _ = conn.ExecContext(ctx, "INSERT INTO main.sqlite_sequence (name, seq) SELECT name, seq FROM restore_src.sqlite_sequence")
	}

	// Preserve current admin session if their user still exists in the restored database
	if hasKeepSession {
		var exists int
		if err := conn.QueryRowContext(ctx, "SELECT COUNT(*) FROM main.users WHERE id = ?", keepUserID).Scan(&exists); err == nil && exists > 0 {
			if _, err := conn.ExecContext(ctx,
				`INSERT OR REPLACE INTO main.sessions (token, id, user_id, user_agent, ip_address, last_seen_at, expires_at, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
				keepSessionToken, keepID, keepUserID, keepUA, keepIP, keepLastSeen, keepExp, keepCreatedAt,
			); err != nil {
				return safety, 0, fmt.Errorf("ripristino sessione admin fallito: %w", err)
			}
		}
	}

	// Preserve live cloud backup & admin notification configs across restore
	if hasKeepCloudCfg {
		_, _ = conn.ExecContext(ctx, `
			INSERT INTO main.app_settings (key, value, updated_at)
			VALUES (?, ?, CURRENT_TIMESTAMP)
			ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
			appSettingCloudConfigKey, keepCloudCfg,
		)
	}
	if hasKeepAdminNotifyCfg {
		_, _ = conn.ExecContext(ctx, `
			INSERT INTO main.app_settings (key, value, updated_at)
			VALUES (?, ?, CURRENT_TIMESTAMP)
			ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
			appSettingAdminNotifyConfigKey, keepAdminNotifyCfg,
		)
	}

	if _, err := conn.ExecContext(ctx, "COMMIT"); err != nil {
		return safety, 0, fmt.Errorf("commit restore fallito: %w", err)
	}
	committed = true

	_, _ = conn.ExecContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)")
	return safety, restoredCount, nil
}

func quoteIdent(ident string) string {
	return `"` + strings.ReplaceAll(ident, `"`, `""`) + `"`
}

func listSchemaTables(ctx context.Context, conn *sql.Conn, schema string) ([]string, error) {
	rows, err := conn.QueryContext(ctx, fmt.Sprintf(
		"SELECT name FROM %s.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%%' ORDER BY name",
		schema,
	))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var tables []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err == nil {
			tables = append(tables, name)
		}
	}
	return tables, nil
}

func listTableColumns(ctx context.Context, conn *sql.Conn, schema, table string) ([]string, error) {
	rows, err := conn.QueryContext(ctx, fmt.Sprintf("PRAGMA %s.table_info(%s)", schema, quoteIdent(table)))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var cols []string
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull, pk int
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk); err == nil {
			cols = append(cols, name)
		}
	}
	return cols, nil
}

func streamSQLiteFile(w http.ResponseWriter, path, downloadName string) {
	f, err := os.Open(path)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore apertura file backup")
		return
	}
	defer f.Close()

	st, err := f.Stat()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore lettura dimensione backup")
		return
	}

	w.Header().Set("Content-Type", "application/x-sqlite3")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, downloadName))
	w.Header().Set("Content-Length", strconv.FormatInt(st.Size(), 10))
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, f)
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
