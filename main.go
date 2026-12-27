package main

import (
	"bytes"
	"context"
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path"
	"strings"
	"syscall"
	"time"

	"avledger/internal/attach"
	"avledger/internal/audit"
	"avledger/internal/auth"
	"avledger/internal/backup"
	"avledger/internal/certs"
	"avledger/internal/config"
	"avledger/internal/db"
	"avledger/internal/demo"
	"avledger/internal/hub"
	"avledger/internal/logbook"
	"avledger/internal/notes"
	"avledger/internal/notify"
	"avledger/internal/orgs"
	"avledger/internal/roster"
	"avledger/internal/tooling"
)

// AppVersion is the single source of truth for UI labels, cache-busting, SW cache version, and /api/health.
// Can also be overridden at build time via: go build -ldflags="-X main.AppVersion=x.y.z"
var AppVersion = "4.9.0"

//go:embed all:web
var webFS embed.FS

func main() {
	cfg := config.Load()

	log.Printf("AVLedger v%s starting (port=%s, db=%s)...", AppVersion, cfg.Port, cfg.DBPath)

	conn, err := db.Open(cfg.DBPath)
	if err != nil {
		log.Fatalf("database init failed: %v", err)
	}
	defer conn.Close()

	auditSvc := audit.NewService(conn)

	authSvc := auth.NewService(conn, cfg.CookieSecure)
	authSvc.Audit = auditSvc
	authSvc.AppVersion = AppVersion
	authSvc.DemoEnabled = cfg.DemoEnabled
	authSvc.DemoResetHours = cfg.DemoResetHours
	authSvc.RegistrationMode = cfg.RegistrationMode
	authSvc.MaxUsers = cfg.MaxUsers
	authSvc.AdminEmail = cfg.AdminEmail
	authSvc.BackupRetentionDays = cfg.BackupRetentionDays
	authSvc.BackupIntervalHours = cfg.BackupIntervalHours
	authSvc.PrivacyURL = cfg.PrivacyURL
	authSvc.PrivacyController = cfg.PrivacyController
	authSvc.PrivacyHosting = cfg.PrivacyHosting
	authSvc.AttachmentsDir = cfg.AttachmentsDir
	authSvc.MaxAttachmentBytes = int64(cfg.MaxAttachmentMB) << 20
	authSvc.SeedAdmin(cfg.DefaultAdminUser, cfg.DefaultAdminPass)
	authSvc.CleanExpiredSessions()

	logbookSvc := logbook.NewService(conn, authSvc)
	notesSvc := notes.NewService(conn, authSvc)
	notesSvc.AttachmentsDir = cfg.AttachmentsDir
	notesSvc.MaxAttachmentBytes = int64(cfg.MaxAttachmentMB) << 20
	certsSvc := certs.NewService(conn, authSvc)
	certsSvc.AttachmentsDir = cfg.AttachmentsDir
	certsSvc.MaxAttachmentBytes = int64(cfg.MaxAttachmentMB) << 20
	toolingSvc := tooling.NewService(conn, authSvc)
	toolingSvc.AttachmentsDir = cfg.AttachmentsDir
	toolingSvc.MaxAttachmentBytes = int64(cfg.MaxAttachmentMB) << 20
	pruneOrphans := func() { attach.PruneOrphanFiles(conn, cfg.AttachmentsDir) }
	pruneOrphans()
	authSvc.OnUserDeleted = pruneOrphans
	rosterSvc := roster.NewService(conn, authSvc)
	orgsSvc := orgs.NewService(conn, authSvc)
	orgsSvc.OnOrgDeleted = pruneOrphans
	hubSvc := hub.NewService(conn, authSvc, logbookSvc, notesSvc, certsSvc, toolingSvc, rosterSvc, orgsSvc)
	backupSvc := backup.NewService(conn, authSvc, backup.Options{
		DBPath:         cfg.DBPath,
		BackupDir:      cfg.BackupDir,
		AttachmentsDir: cfg.AttachmentsDir,
		AppVersion:     AppVersion,
		IntervalHours:  cfg.BackupIntervalHours,
		RetentionDays:  cfg.BackupRetentionDays,
	})
	backupSvc.Audit = auditSvc

	demoSvc := demo.NewService(conn, authSvc, demo.Options{
		Enabled:        cfg.DemoEnabled,
		ResetHours:     cfg.DemoResetHours,
		AttachmentsDir: cfg.AttachmentsDir,
	})
	demoSvc.Audit = auditSvc

	notifySvc := notify.NewService(conn, authSvc, auditSvc)
	auditSvc.OnRecord = notifySvc.HandleAuditEvent

	bgCtx, bgCancel := context.WithCancel(context.Background())
	defer bgCancel()
	auditSvc.Start(bgCtx)
	notifySvc.Start(bgCtx)
	auditSvc.Record(audit.SeverityInfo, audit.CatSystem, "SERVER_START", "system", "", "",
		fmt.Sprintf("AVLedger v%s started (reg=%s, demo=%v)", AppVersion, cfg.RegistrationMode, cfg.DemoEnabled))
	backupSvc.Start(bgCtx)
	demoSvc.Start(bgCtx)
	authSvc.StartSessionCleaner(bgCtx)

	mux := http.NewServeMux()

	// Healthcheck endpoint for Docker / Portainer
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		if err := conn.Ping(); err != nil {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusServiceUnavailable)
			_ = json.NewEncoder(w).Encode(map[string]string{"status": "error", "error": "db unreachable"})
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":            "ok",
			"app":               "AVLedger",
			"version":           AppVersion,
			"demo_enabled":      cfg.DemoEnabled,
			"registration_mode": cfg.RegistrationMode,
		})
	})

	// Module API routes
	authSvc.RegisterRoutes(mux)
	logbookSvc.RegisterRoutes(mux)
	notesSvc.RegisterRoutes(mux)
	certsSvc.RegisterRoutes(mux)
	toolingSvc.RegisterRoutes(mux)
	rosterSvc.RegisterRoutes(mux)
	orgsSvc.RegisterRoutes(mux)
	hubSvc.RegisterRoutes(mux)
	backupSvc.RegisterRoutes(mux)
	demoSvc.RegisterRoutes(mux)
	notifySvc.RegisterRoutes(mux)
	auditSvc.RegisterRoutes(mux, authSvc.RequireAdmin, func(r *http.Request) string {
		if u := auth.CurrentUser(r); u != nil {
			return u.Username
		}
		return ""
	})

	// Embedded frontend static assets + SPA fallback
	staticSub, err := fs.Sub(webFS, "web")
	if err != nil {
		log.Fatalf("embed sub fs: %v", err)
	}
	fileServer := http.FileServer(http.FS(staticSub))

	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusNotFound)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "API route not found"})
			return
		}

		cleanPath := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if cleanPath == "" || cleanPath == "." {
			cleanPath = "index.html"
		}

		if f, err := staticSub.Open(cleanPath); err == nil {
			stat, _ := f.Stat()
			f.Close()
			if stat != nil && !stat.IsDir() {
				ext := path.Ext(cleanPath)
				if !strings.HasPrefix(cleanPath, "vendor/") && (ext == ".html" || ext == ".js") {
					serveVersionedAsset(w, staticSub, cleanPath, ext)
					return
				}
				if ext == ".mjs" || ext == ".js" {
					w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
				} else if ext == ".woff2" {
					w.Header().Set("Content-Type", "font/woff2")
				}
				switch {
				case strings.HasPrefix(cleanPath, "vendor/"):
					w.Header().Set("Cache-Control", "public, max-age=86400")
				case ext == ".css" || ext == ".json":
					w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
				default:
					w.Header().Set("Cache-Control", "no-cache")
				}
				fileServer.ServeHTTP(w, r)
				return
			}
		}

		// Do not return index.html for missing asset files (.js, .css, etc.)
		if path.Ext(cleanPath) != "" {
			http.NotFound(w, r)
			return
		}

		// SPA fallback: serve index.html for client-side routes (/logbook, /tools, /profile, ...)
		serveVersionedAsset(w, staticSub, "index.html", ".html")
	})

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           securityHeaders(auditSvc.Middleware(mux), cfg.CookieSecure),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	// Graceful shutdown for Docker/Portainer SIGTERM
	stopCh := make(chan os.Signal, 1)
	signal.Notify(stopCh, os.Interrupt, syscall.SIGTERM)

	go func() {
		log.Printf("AVLedger listening on http://0.0.0.0:%s", cfg.Port)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("http server error: %v", err)
		}
	}()

	<-stopCh
	log.Println("AVLedger shutting down...")
	bgCancel()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}

func renderVersionedBytes(raw []byte) []byte {
	return bytes.ReplaceAll(raw, []byte("__APP_VERSION__"), []byte(AppVersion))
}

func serveVersionedAsset(w http.ResponseWriter, staticSub fs.FS, cleanPath, ext string) {
	raw, err := fs.ReadFile(staticSub, cleanPath)
	if err != nil {
		http.Error(w, cleanPath+" not found", http.StatusInternalServerError)
		return
	}
	out := renderVersionedBytes(raw)
	if ext == ".js" {
		w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
		if cleanPath == "sw.js" {
			w.Header().Set("Service-Worker-Allowed", "/")
		}
	} else {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
	}
	w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(out)
}

const defaultAppCSP = "default-src 'self'; " +
	"script-src 'self'; " +
	"style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' data: blob:; " +
	"font-src 'self' data:; " +
	"connect-src 'self' blob:; " +
	"worker-src 'self' blob:; " +
	"manifest-src 'self'; " +
	"object-src 'none'; " +
	"frame-src 'none'; " +
	"base-uri 'self'; " +
	"form-action 'self'; " +
	"frame-ancestors 'self'"

func securityHeaders(next http.Handler, httpsOnly bool) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", defaultAppCSP)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "SAMEORIGIN")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Permissions-Policy", "camera=(self), microphone=(), geolocation=(), payment=(), usb=()")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		if httpsOnly {
			h.Set("Strict-Transport-Security", "max-age=31536000")
		}
		next.ServeHTTP(w, r)
	})
}
