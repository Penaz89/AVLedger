package auth_test

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"avledger/internal/auth"
	"avledger/internal/db"
)

func TestPersonalMigrationZipRoundTripCertAndToolAttachments(t *testing.T) {
	srcTmp := t.TempDir()
	srcConn, err := db.Open(filepath.Join(srcTmp, "src.db"))
	if err != nil {
		t.Fatalf("open src db: %v", err)
	}
	defer srcConn.Close()

	srcAttDir := filepath.Join(srcTmp, "attachments")
	_ = os.MkdirAll(srcAttDir, 0o750)
	srcAuth := auth.NewService(srcConn, false)
	srcAuth.AttachmentsDir = srcAttDir
	srcAuth.SeedAdmin("admin", "admin")

	srcMux := http.NewServeMux()
	srcAuth.RegisterRoutes(srcMux)
	srcSrv := httptest.NewServer(srcMux)
	defer srcSrv.Close()

	// Seed a cert + attachment and a tool + attachment for admin
	certPDF := []byte("%PDF-1.4\n%CERT-AML-MIGRATION\n%%EOF\n")
	toolPDF := []byte("%PDF-1.4\n%TOOL-CAL-MIGRATION\n%%EOF\n")
	_ = os.WriteFile(filepath.Join(srcAttDir, "c1_mig.pdf"), certPDF, 0o640)
	_ = os.WriteFile(filepath.Join(srcAttDir, "t1_mig.pdf"), toolPDF, 0o640)

	resC, err := srcConn.Exec(`INSERT INTO user_certs (user_id, category, name, cert_number, expiry_date) VALUES (1, 'LICENCE', 'Part-66 AML', 'IT.66.999', '2030-01-01')`)
	if err != nil {
		t.Fatalf("insert cert: %v", err)
	}
	certID, _ := resC.LastInsertId()
	_, _ = srcConn.Exec(`INSERT INTO cert_attachments (cert_id, user_id, orig_name, stored_name, mime_type, size_bytes) VALUES (?, 1, 'AML_Mig.pdf', 'c1_mig.pdf', 'application/pdf', ?)`, certID, len(certPDF))

	resT, err := srcConn.Exec(`INSERT INTO user_tools (user_id, category, name, serial_number, cal_due) VALUES (1, 'TORQUE', 'Torque 1/4', 'SN-MIG1', '2029-06-01')`)
	if err != nil {
		t.Fatalf("insert tool: %v", err)
	}
	toolID, _ := resT.LastInsertId()
	_, _ = srcConn.Exec(`INSERT INTO tool_attachments (tool_id, user_id, orig_name, stored_name, mime_type, size_bytes) VALUES (?, 1, 'Cal_Mig.pdf', 't1_mig.pdf', 'application/pdf', ?)`, toolID, len(toolPDF))

	// Login to source server & download ZIP migration bundle
	loginResp, err := http.Post(srcSrv.URL+"/api/auth/login", "application/json", strings.NewReader(`{"username":"admin","password":"admin"}`))
	if err != nil || loginResp.StatusCode != http.StatusOK {
		t.Fatalf("src login failed")
	}
	srcCk := loginResp.Cookies()[0]
	loginResp.Body.Close()

	req, _ := http.NewRequest("GET", srcSrv.URL+"/api/auth/export/bundle", nil)
	req.AddCookie(srcCk)
	zipResp, err := http.DefaultClient.Do(req)
	if err != nil || zipResp.StatusCode != http.StatusOK {
		t.Fatalf("export bundle failed: err=%v status=%v", err, zipResp)
	}
	zipBytes, _ := io.ReadAll(zipResp.Body)
	zipResp.Body.Close()

	// Spin up fresh destination server and import ZIP bundle
	dstTmp := t.TempDir()
	dstConn, err := db.Open(filepath.Join(dstTmp, "dst.db"))
	if err != nil {
		t.Fatalf("open dst db: %v", err)
	}
	defer dstConn.Close()

	dstAttDir := filepath.Join(dstTmp, "attachments")
	dstAuth := auth.NewService(dstConn, false)
	dstAuth.AttachmentsDir = dstAttDir
	dstAuth.SeedAdmin("admin", "admin")

	dstMux := http.NewServeMux()
	dstAuth.RegisterRoutes(dstMux)
	dstSrv := httptest.NewServer(dstMux)
	defer dstSrv.Close()

	dstLogin, err := http.Post(dstSrv.URL+"/api/auth/login", "application/json", strings.NewReader(`{"username":"admin","password":"admin"}`))
	if err != nil || dstLogin.StatusCode != http.StatusOK {
		t.Fatalf("dst login failed")
	}
	dstCk := dstLogin.Cookies()[0]
	dstLogin.Body.Close()

	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, _ := mw.CreateFormFile("file", "migration.zip")
	_, _ = fw.Write(zipBytes)
	_ = mw.WriteField("mode", "merge")
	_ = mw.Close()

	impReq, _ := http.NewRequest("POST", dstSrv.URL+"/api/auth/import", &body)
	impReq.AddCookie(dstCk)
	impReq.Header.Set("Content-Type", mw.FormDataContentType())
	impResp, err := http.DefaultClient.Do(impReq)
	if err != nil || impResp.StatusCode != http.StatusOK {
		t.Fatalf("dst import failed: err=%v status=%v", err, impResp)
	}
	var impOut struct {
		Imported struct {
			Certs           int `json:"certs"`
			CertAttachments int `json:"cert_attachments"`
			Tooling         int `json:"tooling"`
			ToolAttachments int `json:"tool_attachments"`
		} `json:"imported"`
	}
	_ = json.NewDecoder(impResp.Body).Decode(&impOut)
	impResp.Body.Close()

	if impOut.Imported.Certs != 1 || impOut.Imported.CertAttachments != 1 || impOut.Imported.Tooling != 1 || impOut.Imported.ToolAttachments != 1 {
		t.Fatalf("unexpected migration import counts: %+v", impOut.Imported)
	}

	// Verify restored binary files on disk match byte-for-byte
	var dstCertStored, dstToolStored string
	if err := dstConn.QueryRow(`SELECT stored_name FROM cert_attachments WHERE orig_name = 'AML_Mig.pdf'`).Scan(&dstCertStored); err != nil {
		t.Fatalf("missing restored cert attachment row: %v", err)
	}
	if err := dstConn.QueryRow(`SELECT stored_name FROM tool_attachments WHERE orig_name = 'Cal_Mig.pdf'`).Scan(&dstToolStored); err != nil {
		t.Fatalf("missing restored tool attachment row: %v", err)
	}
	gotCertBytes, err := os.ReadFile(filepath.Join(dstAttDir, dstCertStored))
	if err != nil || !bytes.Equal(gotCertBytes, certPDF) {
		t.Fatalf("restored cert PDF mismatch: err=%v", err)
	}
	gotToolBytes, err := os.ReadFile(filepath.Join(dstAttDir, dstToolStored))
	if err != nil || !bytes.Equal(gotToolBytes, toolPDF) {
		t.Fatalf("restored tool PDF mismatch: err=%v", err)
	}
}
