package backup

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"

	"avledger/internal/audit"
	"avledger/internal/auth"
)

const (
	appSettingCloudConfigKey       = "cloud_backup_config"
	appSettingCloudStatusKey       = "cloud_backup_status"
	appSettingAdminNotifyConfigKey = "admin_notify_config"
	appSettingAdminNotifyStatusKey = "admin_notify_status"
)

var validCloudBackupName = regexp.MustCompile(`^avledger_full_[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}\.zip(\.enc)?$`)

type CloudBackupConfig struct {
	Enabled              bool   `json:"enabled"`
	Endpoint             string `json:"endpoint"`
	Bucket               string `json:"bucket"`
	Region               string `json:"region"`
	AccessKey            string `json:"access_key"`
	SecretKey            string `json:"secret_key,omitempty"`
	Prefix               string `json:"prefix"`
	IntervalHours        int    `json:"interval_hours"`
	RetentionCount       int    `json:"retention_count"`
	EncryptionPassphrase string `json:"encryption_passphrase,omitempty"`
}

type CloudBackupPublicConfig struct {
	Enabled        bool   `json:"enabled"`
	Endpoint       string `json:"endpoint"`
	Bucket         string `json:"bucket"`
	Region         string `json:"region"`
	AccessKey      string `json:"access_key"`
	HasSecretKey   bool   `json:"has_secret_key"`
	Prefix         string `json:"prefix"`
	IntervalHours  int    `json:"interval_hours"`
	RetentionCount int    `json:"retention_count"`
	HasPassphrase  bool   `json:"has_passphrase"`
	Configured     bool   `json:"configured"`
}

type CloudBackupStatus struct {
	LastRunAt     string `json:"last_run_at,omitempty"`
	LastSuccessAt string `json:"last_success_at,omitempty"`
	LastError     string `json:"last_error,omitempty"`
	LastKey       string `json:"last_key,omitempty"`
	LastSizeBytes int64  `json:"last_size_bytes,omitempty"`
	LastEncrypted bool   `json:"last_encrypted,omitempty"`
}

type CloudUploadResult struct {
	Key       string            `json:"key"`
	Name      string            `json:"name"`
	SizeBytes int64             `json:"size_bytes"`
	Encrypted bool              `json:"encrypted"`
	Pruned    int               `json:"pruned"`
	Manifest  FullBackupManifest `json:"manifest"`
	Status    CloudBackupStatus `json:"status"`
}

func defaultCloudConfig() CloudBackupConfig {
	return CloudBackupConfig{
		Enabled:        false,
		Region:         "auto",
		Prefix:         "avledger/",
		IntervalHours:  24,
		RetentionCount: 14,
	}
}

func normalizeCloudConfig(cfg CloudBackupConfig) CloudBackupConfig {
	cfg.Endpoint = strings.TrimSpace(cfg.Endpoint)
	cfg.Bucket = strings.Trim(strings.TrimSpace(cfg.Bucket), "/")
	cfg.Region = strings.TrimSpace(cfg.Region)
	if cfg.Region == "" {
		cfg.Region = "auto"
	}
	cfg.AccessKey = strings.TrimSpace(cfg.AccessKey)
	cfg.SecretKey = strings.TrimSpace(cfg.SecretKey)
	cfg.Prefix = normalizeS3Prefix(cfg.Prefix)
	if cfg.IntervalHours <= 0 {
		cfg.IntervalHours = 24
	}
	if cfg.IntervalHours > 24*30 {
		cfg.IntervalHours = 24 * 30
	}
	if cfg.RetentionCount <= 0 {
		cfg.RetentionCount = 14
	}
	if cfg.RetentionCount > 365 {
		cfg.RetentionCount = 365
	}
	return cfg
}

func (c CloudBackupConfig) isConfigured() bool {
	return c.Endpoint != "" && c.Bucket != "" && c.AccessKey != "" && c.SecretKey != ""
}

func (c CloudBackupConfig) toPublic() CloudBackupPublicConfig {
	return CloudBackupPublicConfig{
		Enabled:        c.Enabled,
		Endpoint:       c.Endpoint,
		Bucket:         c.Bucket,
		Region:         c.Region,
		AccessKey:      c.AccessKey,
		HasSecretKey:   c.SecretKey != "",
		Prefix:         c.Prefix,
		IntervalHours:  c.IntervalHours,
		RetentionCount: c.RetentionCount,
		HasPassphrase:  c.EncryptionPassphrase != "",
		Configured:     c.isConfigured(),
	}
}

func (c CloudBackupConfig) toS3Config() S3Config {
	return S3Config{
		Endpoint:  c.Endpoint,
		Bucket:    c.Bucket,
		Region:    c.Region,
		AccessKey: c.AccessKey,
		SecretKey: c.SecretKey,
		Prefix:    c.Prefix,
	}
}

func (s *Service) LoadCloudConfig() CloudBackupConfig {
	cfg := defaultCloudConfig()
	if s.DB == nil {
		return cfg
	}
	var raw string
	if err := s.DB.QueryRow("SELECT value FROM app_settings WHERE key = ?", appSettingCloudConfigKey).Scan(&raw); err != nil || strings.TrimSpace(raw) == "" {
		return cfg
	}
	_ = json.Unmarshal([]byte(raw), &cfg)
	return normalizeCloudConfig(cfg)
}

func (s *Service) SaveCloudConfig(cfg CloudBackupConfig) error {
	cfg = normalizeCloudConfig(cfg)
	b, err := json.Marshal(cfg)
	if err != nil {
		return err
	}
	_, err = s.DB.Exec(`
		INSERT INTO app_settings (key, value, updated_at)
		VALUES (?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
		appSettingCloudConfigKey, string(b),
	)
	return err
}

func (s *Service) LoadCloudStatus() CloudBackupStatus {
	var st CloudBackupStatus
	if s.DB == nil {
		return st
	}
	var raw string
	if err := s.DB.QueryRow("SELECT value FROM app_settings WHERE key = ?", appSettingCloudStatusKey).Scan(&raw); err != nil || strings.TrimSpace(raw) == "" {
		return st
	}
	_ = json.Unmarshal([]byte(raw), &st)
	return st
}

func (s *Service) saveCloudStatus(st CloudBackupStatus) {
	if s.DB == nil {
		return
	}
	b, err := json.Marshal(st)
	if err != nil {
		return
	}
	_, _ = s.DB.Exec(`
		INSERT INTO app_settings (key, value, updated_at)
		VALUES (?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
		appSettingCloudStatusKey, string(b),
	)
}

func (s *Service) newS3Client(cfg CloudBackupConfig) (*s3Client, error) {
	return newS3Client(cfg.toS3Config(), s.S3HTTPClient)
}

func (s *Service) startCloudScheduler(ctx context.Context) {
	checkAndRun := func() {
		cfg := s.LoadCloudConfig()
		if !cfg.Enabled || !cfg.isConfigured() || cfg.IntervalHours <= 0 {
			return
		}
		st := s.LoadCloudStatus()
		interval := time.Duration(cfg.IntervalHours) * time.Hour
		if st.LastSuccessAt != "" {
			if ts, err := time.Parse(time.RFC3339, st.LastSuccessAt); err == nil && time.Since(ts) < interval {
				return
			}
		}
		res, err := s.RunCloudBackup(ctx)
		if err != nil {
			log.Printf("backup(cloud): automatic S3 upload failed: %v", err)
			s.logAudit(audit.SeverityCrit, "CLOUD_UPLOAD_FAIL", "system", "", "", "Scheduled S3 backup failed: "+err.Error())
			return
		}
		log.Printf("backup(cloud): automatic S3 backup uploaded (%s, %d bytes, encrypted=%v, pruned=%d)",
			res.Key, res.SizeBytes, res.Encrypted, res.Pruned)
		s.logAudit(audit.SeverityInfo, "CLOUD_UPLOAD", "system", res.Name, "",
			fmt.Sprintf("Scheduled S3 upload (%d bytes, enc=%v, pruned=%d)", res.SizeBytes, res.Encrypted, res.Pruned))
	}

	go func() {
		select {
		case <-time.After(12 * time.Second):
			checkAndRun()
		case <-ctx.Done():
			return
		}

		ticker := time.NewTicker(1 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				checkAndRun()
			}
		}
	}()
}

// RunCloudBackup creates a full-instance .zip (DB + all referenced attachments), optionally
// encrypts it with AES-256-GCM (.zip.enc), uploads it to the configured S3 bucket, and prunes
// remote backups older than RetentionCount.
func (s *Service) RunCloudBackup(ctx context.Context) (CloudUploadResult, error) {
	s.cloudMu.Lock()
	defer s.cloudMu.Unlock()

	cfg := s.LoadCloudConfig()
	if !cfg.isConfigured() {
		return CloudUploadResult{}, fmt.Errorf("cloud backup non configurato")
	}

	client, err := s.newS3Client(cfg)
	if err != nil {
		return CloudUploadResult{}, err
	}

	nowUTC := time.Now().UTC()
	st := s.LoadCloudStatus()
	st.LastRunAt = nowUTC.Format(time.RFC3339)

	recordFail := func(e error) (CloudUploadResult, error) {
		st.LastError = e.Error()
		s.saveCloudStatus(st)
		return CloudUploadResult{}, e
	}

	tmpZip, err := os.CreateTemp(s.tempWorkDir(), ".avledger_cloud_zip_*.zip")
	if err != nil {
		return recordFail(fmt.Errorf("errore file archivio temporaneo: %w", err))
	}
	zipPath := tmpZip.Name()
	defer os.Remove(zipPath)

	manifest, err := s.WriteFullBackupZip(tmpZip)
	if err != nil {
		_ = tmpZip.Close()
		return recordFail(err)
	}
	if err := tmpZip.Close(); err != nil {
		return recordFail(err)
	}

	uploadPath := zipPath
	ext := ".zip"
	contentType := "application/zip"
	encrypted := false

	if cfg.EncryptionPassphrase != "" {
		encFile, err := os.CreateTemp(s.tempWorkDir(), ".avledger_cloud_enc_*.enc")
		if err != nil {
			return recordFail(fmt.Errorf("errore file cifratura temporaneo: %w", err))
		}
		encPath := encFile.Name()
		_ = encFile.Close()
		defer os.Remove(encPath)

		if err := encryptFileStreaming(zipPath, encPath, cfg.EncryptionPassphrase); err != nil {
			return recordFail(fmt.Errorf("cifratura backup fallita: %w", err))
		}
		uploadPath = encPath
		ext = ".zip.enc"
		contentType = "application/octet-stream"
		encrypted = true
	}

	name := fmt.Sprintf("avledger_full_%s%s", nowUTC.Format("2006-01-02_150405"), ext)
	key := cfg.Prefix + name

	uploadedSize, err := client.PutFile(ctx, key, uploadPath, contentType)
	if err != nil {
		return recordFail(err)
	}

	// Prune old remote backups keeping the newest RetentionCount copies
	pruned := 0
	if cfg.RetentionCount > 0 {
		if list, listErr := client.ListBackups(ctx); listErr == nil && len(list) > cfg.RetentionCount {
			for _, oldObj := range list[cfg.RetentionCount:] {
				if oldObj.Key == key {
					continue
				}
				if client.DeleteObject(ctx, oldObj.Key) == nil {
					pruned++
				}
			}
		}
	}

	st.LastSuccessAt = time.Now().UTC().Format(time.RFC3339)
	st.LastError = ""
	st.LastKey = key
	st.LastSizeBytes = uploadedSize
	st.LastEncrypted = encrypted
	s.saveCloudStatus(st)

	return CloudUploadResult{
		Key:       key,
		Name:      name,
		SizeBytes: uploadedSize,
		Encrypted: encrypted,
		Pruned:    pruned,
		Manifest:  manifest,
		Status:    st,
	}, nil
}

// ── Admin HTTP Handlers for S3 Cloud Backup ──

type cloudConfigPayload struct {
	Enabled              bool   `json:"enabled"`
	Endpoint             string `json:"endpoint"`
	Bucket               string `json:"bucket"`
	Region               string `json:"region"`
	AccessKey            string `json:"access_key"`
	SecretKey            string `json:"secret_key"`
	ClearSecretKey       bool   `json:"clear_secret_key"`
	Prefix               string `json:"prefix"`
	IntervalHours        int    `json:"interval_hours"`
	RetentionCount       int    `json:"retention_count"`
	EncryptionPassphrase string `json:"encryption_passphrase"`
	ClearPassphrase      bool   `json:"clear_passphrase"`
}

func (s *Service) mergeCloudPayload(req cloudConfigPayload) CloudBackupConfig {
	cur := s.LoadCloudConfig()
	next := CloudBackupConfig{
		Enabled:              req.Enabled,
		Endpoint:             req.Endpoint,
		Bucket:               req.Bucket,
		Region:               req.Region,
		AccessKey:            req.AccessKey,
		SecretKey:            strings.TrimSpace(req.SecretKey),
		Prefix:               req.Prefix,
		IntervalHours:        req.IntervalHours,
		RetentionCount:       req.RetentionCount,
		EncryptionPassphrase: req.EncryptionPassphrase,
	}
	if next.SecretKey == "" && !req.ClearSecretKey {
		next.SecretKey = cur.SecretKey
	}
	if next.EncryptionPassphrase == "" && !req.ClearPassphrase {
		next.EncryptionPassphrase = cur.EncryptionPassphrase
	}
	return normalizeCloudConfig(next)
}

func (s *Service) handleCloudGetConfig(w http.ResponseWriter, r *http.Request) {
	cfg := s.LoadCloudConfig()
	st := s.LoadCloudStatus()
	writeJSON(w, http.StatusOK, map[string]any{
		"config": cfg.toPublic(),
		"status": st,
	})
}

func (s *Service) handleCloudSaveConfig(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	var req cloudConfigPayload
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	next := s.mergeCloudPayload(req)

	if next.Enabled {
		if _, err := s.newS3Client(next); err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
	} else if next.Endpoint != "" {
		// Validate endpoint URL format if provided
		if _, err := s.newS3Client(CloudBackupConfig{
			Endpoint:  next.Endpoint,
			Bucket:    nonEmptyFallback(next.Bucket, "test"),
			Region:    next.Region,
			AccessKey: nonEmptyFallback(next.AccessKey, "test"),
			SecretKey: nonEmptyFallback(next.SecretKey, "test"),
		}); err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
	}

	if err := s.SaveCloudConfig(next); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio configurazione cloud")
		return
	}
	s.logAudit(audit.SeverityWarn, "CLOUD_CONFIG", backupActor(r), next.Bucket, audit.ClientIP(r),
		fmt.Sprintf("enabled=%v configured=%v encrypted=%v interval=%dh retain=%d",
			next.Enabled, next.isConfigured(), next.EncryptionPassphrase != "", next.IntervalHours, next.RetentionCount))
	writeJSON(w, http.StatusOK, map[string]any{
		"config": next.toPublic(),
		"status": s.LoadCloudStatus(),
	})
}

func nonEmptyFallback(v, fb string) string {
	if strings.TrimSpace(v) != "" {
		return v
	}
	return fb
}

func (s *Service) handleCloudTest(w http.ResponseWriter, r *http.Request) {
	var req cloudConfigPayload
	if r.Body != nil {
		r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
		_ = json.NewDecoder(r.Body).Decode(&req)
	}

	var cfg CloudBackupConfig
	if strings.TrimSpace(req.Endpoint) != "" || strings.TrimSpace(req.Bucket) != "" || strings.TrimSpace(req.AccessKey) != "" {
		cfg = s.mergeCloudPayload(req)
	} else {
		cfg = s.LoadCloudConfig()
	}

	client, err := s.newS3Client(cfg)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	if err := client.TestConnection(ctx); err != nil {
		writeJSONError(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Service) handleCloudRunNow(w http.ResponseWriter, r *http.Request) {
	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Minute))

	res, err := s.RunCloudBackup(r.Context())
	if err != nil {
		s.logAudit(audit.SeverityCrit, "CLOUD_UPLOAD_FAIL", backupActor(r), "", audit.ClientIP(r), "Manual S3 backup failed: "+err.Error())
		writeJSONError(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	s.logAudit(audit.SeverityInfo, "CLOUD_UPLOAD", backupActor(r), res.Name, audit.ClientIP(r),
		fmt.Sprintf("Manual S3 upload (%d bytes, enc=%v, pruned=%d)", res.SizeBytes, res.Encrypted, res.Pruned))
	writeJSON(w, http.StatusOK, res)
}

func (s *Service) handleCloudList(w http.ResponseWriter, r *http.Request) {
	cfg := s.LoadCloudConfig()
	if !cfg.isConfigured() {
		writeJSON(w, http.StatusOK, map[string]any{"objects": []S3Object{}, "configured": false})
		return
	}
	client, err := s.newS3Client(cfg)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	objs, err := client.ListBackups(ctx)
	if err != nil {
		writeJSONError(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	if objs == nil {
		objs = []S3Object{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"objects": objs, "configured": true})
}

func (s *Service) handleCloudRestore(w http.ResponseWriter, r *http.Request) {
	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Minute))
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)

	var req struct {
		Key        string `json:"key"`
		Passphrase string `json:"passphrase"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	cfg := s.LoadCloudConfig()
	if !cfg.isConfigured() {
		writeJSONError(w, http.StatusBadRequest, "Cloud backup non configurato")
		return
	}
	key := strings.TrimSpace(req.Key)
	name := strings.TrimPrefix(key, cfg.Prefix)
	if !strings.HasPrefix(key, cfg.Prefix) || !validCloudBackupName.MatchString(name) {
		writeJSONError(w, http.StatusBadRequest, "Nome oggetto backup remoto non valido")
		return
	}

	client, err := s.newS3Client(cfg)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	dlFile, err := os.CreateTemp(s.tempWorkDir(), ".avledger_cloud_dl_*.tmp")
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore file temporaneo download")
		return
	}
	dlPath := dlFile.Name()
	_ = dlFile.Close()
	defer os.Remove(dlPath)

	const maxCloudDownloadBytes = 550 << 20
	if _, err := client.GetFile(r.Context(), key, dlPath, maxCloudDownloadBytes); err != nil {
		writeJSONError(w, http.StatusUnprocessableEntity, err.Error())
		return
	}

	zipPath := dlPath
	if isEncryptedBackupFile(dlPath) {
		pass := req.Passphrase
		if pass == "" {
			pass = cfg.EncryptionPassphrase
		}
		decFile, err := os.CreateTemp(s.tempWorkDir(), ".avledger_cloud_dec_*.zip")
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore file temporaneo decifratura")
			return
		}
		decPath := decFile.Name()
		_ = decFile.Close()
		defer os.Remove(decPath)

		if err := decryptFileStreaming(dlPath, decPath, pass); err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		zipPath = decPath
	}

	var sessToken string
	if c, err := r.Cookie(auth.SessionCookieName); err == nil {
		sessToken = c.Value
	}

	res, err := s.RestoreFromZip(r.Context(), zipPath, sessToken)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	log.Printf("backup(cloud): restored %q from S3 (tables=%d, attachments=%d, safety=%s)",
		key, res.TablesRestored, res.AttachmentsRestored, res.SafetyBackup.Name)
	s.logAudit(audit.SeverityWarn, "CLOUD_RESTORE", backupActor(r), name, audit.ClientIP(r),
		fmt.Sprintf("S3 restore complete (tables=%d, attachments=%d, safety=%s)", res.TablesRestored, res.AttachmentsRestored, res.SafetyBackup.Name))
	writeJSON(w, http.StatusOK, map[string]any{
		"status":               "restored",
		"format":               "zip",
		"restored_from":        name,
		"safety_backup":        res.SafetyBackup.Name,
		"tables_restored":      res.TablesRestored,
		"attachments_restored": res.AttachmentsRestored,
	})
}

func (s *Service) handleCloudDeleteObject(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	var req struct {
		Key string `json:"key"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	cfg := s.LoadCloudConfig()
	if !cfg.isConfigured() {
		writeJSONError(w, http.StatusBadRequest, "Cloud backup non configurato")
		return
	}
	key := strings.TrimSpace(req.Key)
	name := strings.TrimPrefix(key, cfg.Prefix)
	if !strings.HasPrefix(key, cfg.Prefix) || !validCloudBackupName.MatchString(name) {
		writeJSONError(w, http.StatusBadRequest, "Nome oggetto backup remoto non valido")
		return
	}
	client, err := s.newS3Client(cfg)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	if err := client.DeleteObject(ctx, key); err != nil {
		writeJSONError(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	s.logAudit(audit.SeverityWarn, "CLOUD_DELETE", backupActor(r), name, audit.ClientIP(r), "Remote S3 backup deleted")
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

// stripCloudSecretsFromSnapshot removes S3 credentials and passphrases from an exported
// SQLite snapshot file with PRAGMA secure_delete = ON so raw database pages never retain
// plaintext cloud keys or passphrases.
func stripCloudSecretsFromSnapshot(snapPath string) error {
	db, err := sql.Open("sqlite", snapPath)
	if err != nil {
		return err
	}
	defer db.Close()
	if _, err := db.Exec("PRAGMA secure_delete = ON"); err != nil {
		return fmt.Errorf("enable secure_delete: %w", err)
	}
	if _, err := db.Exec(
		"DELETE FROM app_settings WHERE key IN (?, ?, ?, ?)",
		appSettingCloudConfigKey, appSettingCloudStatusKey,
		appSettingAdminNotifyConfigKey, appSettingAdminNotifyStatusKey,
	); err != nil {
		if !strings.Contains(strings.ToLower(err.Error()), "no such table") {
			return fmt.Errorf("strip cloud settings: %w", err)
		}
	}
	return db.Close()
}
