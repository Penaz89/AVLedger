package backup

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"avledger/internal/auth"
	"avledger/internal/db"
)

func TestStreamingEncryptDecryptAndTamperDetection(t *testing.T) {
	tmp := t.TempDir()
	srcPath := filepath.Join(tmp, "plain.bin")
	encPath := filepath.Join(tmp, "plain.bin.enc")
	decPath := filepath.Join(tmp, "dec.bin")

	// 210 KB spans 4 chunks (64 KB each) + partial final chunk
	plain := make([]byte, 210*1024+137)
	if _, err := rand.Read(plain); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(srcPath, plain, 0o600); err != nil {
		t.Fatal(err)
	}

	if err := encryptFileStreaming(srcPath, encPath, "my-strong-passphrase-123"); err != nil {
		t.Fatalf("encryptFileStreaming: %v", err)
	}
	if !isEncryptedBackupFile(encPath) {
		t.Fatalf("expected isEncryptedBackupFile=true")
	}

	// 1. Valid decrypt matches exact original bytes
	if err := decryptFileStreaming(encPath, decPath, "my-strong-passphrase-123"); err != nil {
		t.Fatalf("decryptFileStreaming: %v", err)
	}
	got, err := os.ReadFile(decPath)
	if err != nil || !bytes.Equal(got, plain) {
		t.Fatalf("decrypted bytes mismatch: err=%v len=%d/%d", err, len(got), len(plain))
	}

	// 2. Wrong passphrase fails cleanly
	if err := decryptFileStreaming(encPath, decPath+".bad", "wrong-passphrase"); err == nil {
		t.Fatalf("expected error on wrong passphrase")
	}

	// 3. Bit flip tampering fails GCM auth
	tamperedBytes, _ := os.ReadFile(encPath)
	tamperedBytes[len(tamperedBytes)/2] ^= 0x01
	tamperedPath := filepath.Join(tmp, "tampered.enc")
	_ = os.WriteFile(tamperedPath, tamperedBytes, 0o600)
	if err := decryptFileStreaming(tamperedPath, decPath+".tamp", "my-strong-passphrase-123"); err == nil {
		t.Fatalf("expected error on tampered ciphertext")
	}

	// 4. Truncated ciphertext (missing final block) fails
	truncPath := filepath.Join(tmp, "trunc.enc")
	_ = os.WriteFile(truncPath, tamperedBytes[:100], 0o600)
	if err := decryptFileStreaming(truncPath, decPath+".trunc", "my-strong-passphrase-123"); err == nil {
		t.Fatalf("expected error on truncated ciphertext")
	}

	// 5. Trailing garbage bytes after final authenticated block fails
	extraPath := filepath.Join(tmp, "extra.enc")
	origEnc, _ := os.ReadFile(encPath)
	_ = os.WriteFile(extraPath, append(origEnc, 0x00), 0o600)
	if err := decryptFileStreaming(extraPath, decPath+".extra", "my-strong-passphrase-123"); err == nil {
		t.Fatalf("expected error on trailing bytes after final chunk")
	}

	// 6. Edge sizes: 0 bytes and exact 64 KB chunk multiple
	for _, sz := range []int{0, encChunkSize, encChunkSize * 2} {
		edgeSrc := filepath.Join(tmp, fmt.Sprintf("edge_%d.bin", sz))
		edgeEnc := filepath.Join(tmp, fmt.Sprintf("edge_%d.enc", sz))
		edgeDec := filepath.Join(tmp, fmt.Sprintf("edge_%d.dec", sz))
		data := make([]byte, sz)
		if sz > 0 {
			_, _ = rand.Read(data)
		}
		_ = os.WriteFile(edgeSrc, data, 0o600)
		if err := encryptFileStreaming(edgeSrc, edgeEnc, "edge-pass"); err != nil {
			t.Fatalf("encrypt edge %d: %v", sz, err)
		}
		if err := decryptFileStreaming(edgeEnc, edgeDec, "edge-pass"); err != nil {
			t.Fatalf("decrypt edge %d: %v", sz, err)
		}
		out, err := os.ReadFile(edgeDec)
		if err != nil || !bytes.Equal(out, data) {
			t.Fatalf("edge %d roundtrip mismatch", sz)
		}
	}
}

func TestS3HostNormalization(t *testing.T) {
	cases := []struct {
		endpoint string
		wantHost string
	}{
		{"https://S3.Example.COM:443", "s3.example.com"},
		{"http://s3.local:80/sub", "s3.local"},
		{"http://Garage:3900", "garage:3900"},
		{"http://minio:9000", "minio:9000"},
		{"https://acc.r2.cloudflarestorage.com", "acc.r2.cloudflarestorage.com"},
		{"http://[::1]:9000", "[::1]:9000"},
		{"http://[::1]:80", "[::1]"},
	}
	for _, tc := range cases {
		cl, err := newS3Client(S3Config{
			Endpoint:  tc.endpoint,
			Bucket:    "bkt",
			AccessKey: "ak",
			SecretKey: "sk",
		}, nil)
		if err != nil {
			t.Fatalf("newS3Client(%q): %v", tc.endpoint, err)
		}
		if cl.baseURL.Host != tc.wantHost {
			t.Fatalf("endpoint %q: got host %q, want %q", tc.endpoint, cl.baseURL.Host, tc.wantHost)
		}
	}
}

func TestCleanStaleTempFiles(t *testing.T) {
	tmp := t.TempDir()
	bdir := filepath.Join(tmp, "backups")
	_ = os.MkdirAll(bdir, 0o755)

	oldTmp1 := filepath.Join(bdir, ".avledger_cloud_zip_stale.zip")
	oldTmp2 := filepath.Join(bdir, ".tmp_123_avledger_manual.db")
	freshTmp := filepath.Join(bdir, ".avledger_cloud_zip_fresh.zip")
	validSnap := filepath.Join(bdir, "avledger_manual_2026-12-24_120000.db")
	for _, p := range []string{oldTmp1, oldTmp2, freshTmp, validSnap} {
		_ = os.WriteFile(p, []byte("x"), 0o600)
	}
	staleTime := time.Now().Add(-2 * time.Hour)
	_ = os.Chtimes(oldTmp1, staleTime, staleTime)
	_ = os.Chtimes(oldTmp2, staleTime, staleTime)
	_ = os.Chtimes(validSnap, staleTime, staleTime)

	svc := &Service{Opts: Options{BackupDir: bdir}}
	removed := svc.cleanStaleTempFiles()
	if removed != 2 {
		t.Fatalf("expected 2 stale temp files removed, got %d", removed)
	}
	if _, err := os.Stat(freshTmp); err != nil {
		t.Fatalf("fresh temp file should not be removed: %v", err)
	}
	if _, err := os.Stat(validSnap); err != nil {
		t.Fatalf("valid snapshot should not be removed: %v", err)
	}
}

type mockS3Obj struct {
	data    []byte
	modTime time.Time
}

func startMockS3Server(t *testing.T, wantBucket, wantAK string) (*httptest.Server, *sync.Mutex, map[string]mockS3Obj) {
	t.Helper()
	var mu sync.Mutex
	store := map[string]mockS3Obj{}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authHdr := r.Header.Get("Authorization")
		if !strings.HasPrefix(authHdr, "AWS4-HMAC-SHA256 Credential="+wantAK+"/") ||
			r.Header.Get("X-Amz-Date") == "" ||
			r.Header.Get("X-Amz-Content-Sha256") == "" {
			http.Error(w, `<Error><Code>AccessDenied</Code><Message>Missing SigV4 headers</Message></Error>`, http.StatusForbidden)
			return
		}

		trimmed := strings.TrimPrefix(r.URL.Path, "/")
		parts := strings.SplitN(trimmed, "/", 2)
		if len(parts) == 0 || parts[0] != wantBucket {
			http.Error(w, `<Error><Code>NoSuchBucket</Code><Message>Bucket not found</Message></Error>`, http.StatusNotFound)
			return
		}
		key := ""
		if len(parts) == 2 {
			key = parts[1]
		}

		switch r.Method {
		case http.MethodGet:
			if key == "" && r.URL.Query().Get("list-type") == "2" {
				prefix := r.URL.Query().Get("prefix")
				mu.Lock()
				keys := make([]string, 0, len(store))
				for k := range store {
					if strings.HasPrefix(k, prefix) {
						keys = append(keys, k)
					}
				}
				sort.Strings(keys)
				type item struct {
					Key          string `xml:"Key"`
					LastModified string `xml:"LastModified"`
					Size         int64  `xml:"Size"`
				}
				var res struct {
					XMLName  xml.Name `xml:"ListBucketResult"`
					Contents []item   `xml:"Contents"`
				}
				for _, k := range keys {
					obj := store[k]
					res.Contents = append(res.Contents, item{
						Key:          k,
						LastModified: obj.modTime.UTC().Format(time.RFC3339),
						Size:         int64(len(obj.data)),
					})
				}
				mu.Unlock()
				w.Header().Set("Content-Type", "application/xml")
				_ = xml.NewEncoder(w).Encode(res)
				return
			}
			mu.Lock()
			obj, ok := store[key]
			mu.Unlock()
			if !ok {
				http.Error(w, `<Error><Code>NoSuchKey</Code></Error>`, http.StatusNotFound)
				return
			}
			w.Header().Set("Content-Length", fmt.Sprintf("%d", len(obj.data)))
			_, _ = w.Write(obj.data)

		case http.MethodPut:
			body, err := io.ReadAll(r.Body)
			if err != nil {
				http.Error(w, "read err", http.StatusInternalServerError)
				return
			}
			sum := sha256.Sum256(body)
			gotHash := hex.EncodeToString(sum[:])
			if r.Header.Get("X-Amz-Content-Sha256") != gotHash {
				http.Error(w, `<Error><Code>XAmzContentSHA256Mismatch</Code></Error>`, http.StatusBadRequest)
				return
			}
			mu.Lock()
			store[key] = mockS3Obj{data: body, modTime: time.Now().UTC()}
			mu.Unlock()
			w.WriteHeader(http.StatusOK)

		case http.MethodDelete:
			mu.Lock()
			delete(store, key)
			mu.Unlock()
			w.WriteHeader(http.StatusNoContent)

		default:
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		}
	}))
	return srv, &mu, store
}

func TestS3CloudBackupEndToEndEncryptedAndRestore(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "avledger.db")
	backupDir := filepath.Join(tmp, "backups")
	attDir := filepath.Join(tmp, "attachments")
	_ = os.MkdirAll(attDir, 0o750)

	s3Srv, s3Mu, s3Store := startMockS3Server(t, "avledger-bkt", "AKIA_TEST_KEY")
	defer s3Srv.Close()

	conn, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer conn.Close()

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin123")

	svc := NewService(conn, authSvc, Options{
		DBPath:         dbPath,
		BackupDir:      backupDir,
		AttachmentsDir: attDir,
		AppVersion:     "4.5.2",
		IntervalHours:  24,
		RetentionDays:  7,
	})
	svc.S3HTTPClient = s3Srv.Client()

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	svc.RegisterRoutes(mux)

	// Login as admin
	loginReq := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{"username":"admin","password":"admin123"}`))
	loginRec := httptest.NewRecorder()
	mux.ServeHTTP(loginRec, loginReq)
	var adminCk *http.Cookie
	for _, c := range loginRec.Result().Cookies() {
		if c.Name == auth.SessionCookieName {
			adminCk = c
		}
	}
	if adminCk == nil {
		t.Fatalf("missing admin cookie")
	}

	// Seed note + PDF attachment
	pdfBytes := []byte("%PDF-1.4\n% cloud test pdf\n%%EOF\n")
	_, _ = conn.Exec(`INSERT INTO user_notes (id, user_id, kind, title, body) VALUES (42, 1, 'NOTE', 'Cloud Note', 'hello cloud')`)
	_, _ = conn.Exec(`INSERT INTO note_attachments (note_id, user_id, orig_name, stored_name, mime_type, size_bytes) VALUES (42, 1, 'wire.pdf', 'n42_cloud.pdf', 'application/pdf', ?)`, len(pdfBytes))
	_ = os.WriteFile(filepath.Join(attDir, "n42_cloud.pdf"), pdfBytes, 0o640)

	// 1. Save S3 cloud config with AES-256 encryption and retention=2
	cfgJSON := fmt.Sprintf(`{
		"enabled": true,
		"endpoint": %q,
		"bucket": "avledger-bkt",
		"region": "auto",
		"access_key": "AKIA_TEST_KEY",
		"secret_key": "super-secret-s3-key",
		"prefix": "prod/",
		"interval_hours": 24,
		"retention_count": 2,
		"encryption_passphrase": "vault-password-2026"
	}`, s3Srv.URL)

	saveReq := httptest.NewRequest(http.MethodPut, "/api/admin/backups/cloud", strings.NewReader(cfgJSON))
	saveReq.AddCookie(adminCk)
	saveRec := httptest.NewRecorder()
	mux.ServeHTTP(saveRec, saveReq)
	if saveRec.Code != http.StatusOK {
		t.Fatalf("save cloud config failed: %d %s", saveRec.Code, saveRec.Body.String())
	}
	// Verify API response NEVER leaks secret_key or encryption_passphrase
	if strings.Contains(saveRec.Body.String(), "super-secret-s3-key") || strings.Contains(saveRec.Body.String(), "vault-password-2026") {
		t.Fatalf("cloud config response leaked secrets: %s", saveRec.Body.String())
	}

	// 2. Test connection
	testReq := httptest.NewRequest(http.MethodPost, "/api/admin/backups/cloud/test", strings.NewReader(`{}`))
	testReq.AddCookie(adminCk)
	testRec := httptest.NewRecorder()
	mux.ServeHTTP(testRec, testReq)
	if testRec.Code != http.StatusOK {
		t.Fatalf("cloud test failed: %d %s", testRec.Code, testRec.Body.String())
	}

	// Seed 2 older backups in mock S3 so retention=2 prunes the oldest when we upload a new one
	s3Mu.Lock()
	s3Store["prod/avledger_full_2026-01-01_010000.zip.enc"] = mockS3Obj{data: []byte("old1"), modTime: time.Now().Add(-72 * time.Hour)}
	s3Store["prod/avledger_full_2026-01-02_010000.zip.enc"] = mockS3Obj{data: []byte("old2"), modTime: time.Now().Add(-48 * time.Hour)}
	s3Mu.Unlock()

	// 3. Run cloud backup now -> uploads encrypted .zip.enc & prunes oldest (leaving 2)
	runReq := httptest.NewRequest(http.MethodPost, "/api/admin/backups/cloud/run", nil)
	runReq.AddCookie(adminCk)
	runRec := httptest.NewRecorder()
	mux.ServeHTTP(runRec, runReq)
	if runRec.Code != http.StatusOK {
		t.Fatalf("cloud run failed: %d %s", runRec.Code, runRec.Body.String())
	}
	var runRes CloudUploadResult
	if err := json.Unmarshal(runRec.Body.Bytes(), &runRes); err != nil {
		t.Fatalf("decode run result: %v", err)
	}
	if !runRes.Encrypted || !strings.HasSuffix(runRes.Key, ".zip.enc") || runRes.Pruned != 1 {
		t.Fatalf("unexpected cloud run result: %+v", runRes)
	}

	// Verify decrypted archive's avledger.db does NOT contain cloud_backup_config secrets
	// in SQL rows NOR in raw SQLite file bytes (PRAGMA secure_delete = ON)!
	s3Mu.Lock()
	encArchiveBytes := append([]byte(nil), s3Store[runRes.Key].data...)
	remainingCount := len(s3Store)
	s3Mu.Unlock()
	if remainingCount != 2 {
		t.Fatalf("expected 2 objects remaining after retention=2 pruning, got %d", remainingCount)
	}
	encTmp := filepath.Join(tmp, "verify.zip.enc")
	decTmp := filepath.Join(tmp, "verify.zip")
	_ = os.WriteFile(encTmp, encArchiveBytes, 0o600)
	if err := decryptFileStreaming(encTmp, decTmp, "vault-password-2026"); err != nil {
		t.Fatalf("decrypt uploaded cloud backup: %v", err)
	}
	zr, err := zip.OpenReader(decTmp)
	if err != nil {
		t.Fatalf("open decrypted zip: %v", err)
	}
	for _, zf := range zr.File {
		if zf.Name == "avledger.db" {
			rc, _ := zf.Open()
			dbTmp := filepath.Join(tmp, "inspect_exported.db")
			f, _ := os.Create(dbTmp)
			_, _ = io.Copy(f, rc)
			_ = f.Close()
			_ = rc.Close()
			inspDB, _ := sql.Open("sqlite", dbTmp)
			var cnt int
			_ = inspDB.QueryRow("SELECT COUNT(*) FROM app_settings WHERE key = ?", appSettingCloudConfigKey).Scan(&cnt)
			_ = inspDB.Close()
			if cnt != 0 {
				t.Fatalf("exported cloud backup leaked cloud_backup_config into avledger.db!")
			}
			rawDBBytes, _ := os.ReadFile(dbTmp)
			if bytes.Contains(rawDBBytes, []byte("super-secret-s3-key")) || bytes.Contains(rawDBBytes, []byte("vault-password-2026")) {
				t.Fatalf("exported avledger.db raw bytes still contain plaintext S3 secrets (secure_delete failed)!")
			}
		}
	}
	_ = zr.Close()

	// Verify live .db download and local CreateSnapshot also strip secrets from raw bytes!
	liveReq := httptest.NewRequest(http.MethodGet, "/api/admin/backups/live", nil)
	liveReq.AddCookie(adminCk)
	liveRec := httptest.NewRecorder()
	mux.ServeHTTP(liveRec, liveReq)
	if liveRec.Code != http.StatusOK {
		t.Fatalf("live db download failed: %d", liveRec.Code)
	}
	if bytes.Contains(liveRec.Body.Bytes(), []byte("super-secret-s3-key")) || bytes.Contains(liveRec.Body.Bytes(), []byte("vault-password-2026")) {
		t.Fatalf("live .db download leaked plaintext S3 secrets!")
	}
	snapInfo, err := svc.CreateSnapshot("manual")
	if err != nil {
		t.Fatalf("CreateSnapshot: %v", err)
	}
	snapBytes, _ := os.ReadFile(filepath.Join(backupDir, snapInfo.Name))
	if bytes.Contains(snapBytes, []byte("super-secret-s3-key")) || bytes.Contains(snapBytes, []byte("vault-password-2026")) {
		t.Fatalf("local snapshot .db leaked plaintext S3 secrets!")
	}

	// 4. Simulate total data loss, then restore directly from Cloud S3!
	_, _ = conn.Exec("DELETE FROM user_notes")
	_ = os.Remove(filepath.Join(attDir, "n42_cloud.pdf"))

	// Wrong passphrase override must fail cleanly (400)
	badRestReq := httptest.NewRequest(http.MethodPost, "/api/admin/backups/cloud/restore",
		strings.NewReader(fmt.Sprintf(`{"key":%q,"passphrase":"wrong"}`, runRes.Key)))
	badRestReq.AddCookie(adminCk)
	badRestRec := httptest.NewRecorder()
	mux.ServeHTTP(badRestRec, badRestReq)
	if badRestRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on wrong cloud restore passphrase, got %d", badRestRec.Code)
	}

	// Restore using saved passphrase (passphrase="")
	restReq := httptest.NewRequest(http.MethodPost, "/api/admin/backups/cloud/restore",
		strings.NewReader(fmt.Sprintf(`{"key":%q}`, runRes.Key)))
	restReq.AddCookie(adminCk)
	restRec := httptest.NewRecorder()
	mux.ServeHTTP(restRec, restReq)
	if restRec.Code != http.StatusOK {
		t.Fatalf("cloud restore failed: %d %s", restRec.Code, restRec.Body.String())
	}

	// Verify note, attachment bytes, AND live cloud_backup_config were all preserved!
	var noteTitle string
	if err := conn.QueryRow("SELECT title FROM user_notes WHERE id = 42").Scan(&noteTitle); err != nil || noteTitle != "Cloud Note" {
		t.Fatalf("restored note missing: err=%v title=%q", err, noteTitle)
	}
	if gotPDF, err := os.ReadFile(filepath.Join(attDir, "n42_cloud.pdf")); err != nil || !bytes.Equal(gotPDF, pdfBytes) {
		t.Fatalf("restored pdf mismatch: err=%v", err)
	}
	if kept := svc.LoadCloudConfig(); kept.SecretKey != "super-secret-s3-key" || kept.EncryptionPassphrase != "vault-password-2026" {
		t.Fatalf("live cloud config was wiped by restore: %+v", kept)
	}

	// 5. Manual upload of encrypted .zip.enc via /api/admin/backups/restore-upload with passphrase field
	var upBody bytes.Buffer
	mw := multipart.NewWriter(&upBody)
	_ = mw.WriteField("passphrase", "vault-password-2026")
	fw, _ := mw.CreateFormFile("file", "avledger_full_2026-12-24_170000.zip.enc")
	_, _ = fw.Write(encArchiveBytes)
	_ = mw.Close()
	upReq := httptest.NewRequest(http.MethodPost, "/api/admin/backups/restore-upload", &upBody)
	upReq.Header.Set("Content-Type", mw.FormDataContentType())
	upReq.AddCookie(adminCk)
	upRec := httptest.NewRecorder()
	mux.ServeHTTP(upRec, upReq)
	if upRec.Code != http.StatusOK {
		t.Fatalf("manual encrypted .zip.enc upload restore failed: %d %s", upRec.Code, upRec.Body.String())
	}

	// 6. Delete remote object via API
	delReq := httptest.NewRequest(http.MethodDelete, "/api/admin/backups/cloud/object",
		strings.NewReader(fmt.Sprintf(`{"key":%q}`, runRes.Key)))
	delReq.AddCookie(adminCk)
	delRec := httptest.NewRecorder()
	mux.ServeHTTP(delRec, delReq)
	if delRec.Code != http.StatusOK {
		t.Fatalf("cloud delete failed: %d %s", delRec.Code, delRec.Body.String())
	}

	// 7. Saving empty prefix ("") and clearing secret key works cleanly
	clrReq := httptest.NewRequest(http.MethodPut, "/api/admin/backups/cloud", strings.NewReader(`{
		"enabled": false,
		"endpoint": "",
		"bucket": "",
		"region": "auto",
		"access_key": "",
		"clear_secret_key": true,
		"clear_passphrase": true,
		"prefix": ""
	}`))
	clrReq.AddCookie(adminCk)
	clrRec := httptest.NewRecorder()
	mux.ServeHTTP(clrRec, clrReq)
	if clrRec.Code != http.StatusOK {
		t.Fatalf("clear cloud config failed: %d %s", clrRec.Code, clrRec.Body.String())
	}
	cleared := svc.LoadCloudConfig()
	if cleared.Prefix != "" || cleared.SecretKey != "" || cleared.EncryptionPassphrase != "" || cleared.isConfigured() {
		t.Fatalf("expected cleared cloud config & empty prefix, got %+v", cleared)
	}
}
