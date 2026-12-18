package config

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type Config struct {
	Port                string
	DBPath              string
	CookieSecure        bool
	DefaultAdminUser    string
	DefaultAdminPass    string
	BackupDir           string
	BackupIntervalHours int
	BackupRetentionDays int
	AttachmentsDir      string
	MaxAttachmentMB     int
	DemoEnabled         bool
	DemoResetHours      int
	RegistrationMode    string // "closed" | "invite" | "approval" | "open"
	MaxUsers            int
	AdminEmail          string
	PrivacyURL          string
	PrivacyController   string
	PrivacyHosting      string
}

func envInt(key string, def int) int {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return def
	}
	v, err := strconv.Atoi(raw)
	if err != nil {
		return def
	}
	return v
}

func Load() Config {
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8080"
	}

	dbPath := strings.TrimSpace(os.Getenv("DB_PATH"))
	if dbPath == "" {
		dbPath = "./data/avledger.db"
	}

	cookieSecure := strings.EqualFold(strings.TrimSpace(os.Getenv("COOKIE_SECURE")), "true")

	adminUser := strings.TrimSpace(os.Getenv("DEFAULT_ADMIN_USER"))
	if adminUser == "" {
		adminUser = "admin"
	}

	adminPass := os.Getenv("DEFAULT_ADMIN_PASS")
	if adminPass == "" {
		adminPass = "admin"
	}

	backupDir := strings.TrimSpace(os.Getenv("BACKUP_DIR"))
	if backupDir == "" {
		backupDir = filepath.Join(filepath.Dir(dbPath), "backups")
	}

	backupInterval := envInt("BACKUP_INTERVAL_HOURS", 24)
	if backupInterval < 0 {
		backupInterval = 0
	}
	backupRetention := envInt("BACKUP_RETENTION_DAYS", 14)
	if backupRetention <= 0 {
		backupRetention = 14
	}

	attachmentsDir := strings.TrimSpace(os.Getenv("ATTACHMENTS_DIR"))
	if attachmentsDir == "" {
		attachmentsDir = filepath.Join(filepath.Dir(dbPath), "attachments")
	}
	maxAttachmentMB := envInt("MAX_ATTACHMENT_MB", 10)
	if maxAttachmentMB < 1 {
		maxAttachmentMB = 1
	} else if maxAttachmentMB > 50 {
		maxAttachmentMB = 50
	}

	rawDemo := strings.TrimSpace(os.Getenv("DEMO_ENABLED"))
	demoEnabled := strings.EqualFold(rawDemo, "true") || rawDemo == "1"
	demoResetHours := envInt("DEMO_RESET_HOURS", 24)
	if demoResetHours < 0 {
		demoResetHours = 0
	}

	regMode := strings.ToLower(strings.TrimSpace(os.Getenv("REGISTRATION_MODE")))
	switch regMode {
	case "invite", "approval", "open", "closed":
	default:
		regMode = "closed"
	}
	maxUsers := envInt("MAX_USERS", 0)
	if maxUsers < 0 {
		maxUsers = 0
	}
	adminEmail := strings.TrimSpace(os.Getenv("ADMIN_EMAIL"))
	privacyURL := strings.TrimSpace(os.Getenv("PRIVACY_URL"))
	privacyController := strings.TrimSpace(os.Getenv("PRIVACY_CONTROLLER"))
	privacyHosting := strings.TrimSpace(os.Getenv("PRIVACY_HOSTING"))

	return Config{
		Port:                port,
		DBPath:              dbPath,
		CookieSecure:        cookieSecure,
		DefaultAdminUser:    adminUser,
		DefaultAdminPass:    adminPass,
		BackupDir:           backupDir,
		BackupIntervalHours: backupInterval,
		BackupRetentionDays: backupRetention,
		AttachmentsDir:      attachmentsDir,
		MaxAttachmentMB:     maxAttachmentMB,
		DemoEnabled:         demoEnabled,
		DemoResetHours:      demoResetHours,
		RegistrationMode:    regMode,
		MaxUsers:            maxUsers,
		AdminEmail:          adminEmail,
		PrivacyURL:          privacyURL,
		PrivacyController:   privacyController,
		PrivacyHosting:      privacyHosting,
	}
}
