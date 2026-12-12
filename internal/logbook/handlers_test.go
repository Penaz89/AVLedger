package logbook_test

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"avledger/internal/auth"
	"avledger/internal/certs"
	"avledger/internal/db"
	"avledger/internal/hub"
	"avledger/internal/logbook"
	"avledger/internal/notes"
	"avledger/internal/orgs"
	"avledger/internal/roster"
	"avledger/internal/tooling"
)

func setupTestServer(t *testing.T) (*httptest.Server, *http.Cookie) {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "test.db")
	conn, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { conn.Close() })

	authSvc := auth.NewService(conn, false)
	authSvc.SeedAdmin("admin", "admin")
	lbSvc := logbook.NewService(conn, authSvc)
	notesSvc := notes.NewService(conn, authSvc)
	certsSvc := certs.NewService(conn, authSvc)
	toolSvc := tooling.NewService(conn, authSvc)
	rosterSvc := roster.NewService(conn, authSvc)
	orgsSvc := orgs.NewService(conn, authSvc)
	hubSvc := hub.NewService(conn, authSvc, lbSvc, notesSvc, certsSvc, toolSvc, rosterSvc, orgsSvc)

	mux := http.NewServeMux()
	authSvc.RegisterRoutes(mux)
	lbSvc.RegisterRoutes(mux)
	hubSvc.RegisterRoutes(mux)

	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	// Login as admin
	loginBody := `{"username":"admin","password":"admin"}`
	resp, err := http.Post(srv.URL+"/api/auth/login", "application/json", strings.NewReader(loginBody))
	if err != nil {
		t.Fatalf("login failed: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on login, got %d", resp.StatusCode)
	}
	if len(resp.Cookies()) == 0 {
		t.Fatalf("expected session cookie")
	}
	return srv, resp.Cookies()[0]
}

func TestLogbookCRUDAndExports(t *testing.T) {
	srv, cookie := setupTestServer(t)

	doReq := func(method, path string, body string) *http.Response {
		req, err := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
		if err != nil {
			t.Fatalf("new req: %v", err)
		}
		req.AddCookie(cookie)
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("%s %s: %v", method, path, err)
		}
		return resp
	}

	// 1. Update Engineer Profile
	resp := doReq("PUT", "/api/auth/profile", `{"full_name":"Mario Rossi","licence_number":"IT.66.99999","default_category":"B1.1","default_aircraft":"A319-100 (CFM56)"}`)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("profile update expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// 2. Create entry
	createPayload := `{
		"date": "2026-11-08",
		"aircraft_type": "A319-100 (CFM56)",
		"reg_marks": "ec-mtd",
		"task_detail": "REMOVAL OF A WIRELESS IN-FLIGHT ENTERTAINMENT SYSTEM",
		"category": "B1.1",
		"job_type": "Line",
		"ata": "23",
		"work_order": "381011201",
		"duration": 10,
		"verified_by": "Mario Rossi - IT.145.XXX.XX"
	}`
	resp = doReq("POST", "/api/logbook/entries", createPayload)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create expected 201, got %d", resp.StatusCode)
	}
	var created struct {
		Entry logbook.Entry `json:"entry"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&created); err != nil {
		t.Fatalf("decode created: %v", err)
	}
	resp.Body.Close()

	if created.Entry.ID <= 0 || created.Entry.RegMarks != "EC-MTD" {
		t.Fatalf("unexpected created entry: %+v", created.Entry)
	}

	// 3. List with filter
	resp = doReq("GET", "/api/logbook/entries?ata=23&q=WIRELESS", "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("list expected 200, got %d", resp.StatusCode)
	}
	var listRes struct {
		Entries []logbook.Entry `json:"entries"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&listRes)
	resp.Body.Close()
	if len(listRes.Entries) != 1 {
		t.Fatalf("expected 1 filtered entry, got %d", len(listRes.Entries))
	}

	// 4. Update entry
	updatePayload := `{
		"date": "2026-11-08",
		"aircraft_type": "A319-100 (CFM56)",
		"reg_marks": "EC-MTD",
		"task_detail": "UPDATED TASK DETAIL IAW AMM 23-30",
		"category": "B1.1",
		"job_type": "Line",
		"ata": "23",
		"work_order": "381011201",
		"duration": 4.5,
		"verified_by": "Mario Rossi - IT.145.XXX.XX"
	}`
	resp = doReq("PUT", "/api/logbook/entries/"+strconv.FormatInt(created.Entry.ID, 10), updatePayload)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("update expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// 5. Hub overview & Stats
	resp = doReq("GET", "/api/hub/overview", "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("hub overview expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// 6. Export PDF (uses profile full_name & licence_number by default)
	resp = doReq("GET", "/api/logbook/export/pdf", "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("export pdf expected 200, got %d", resp.StatusCode)
	}
	if ct := resp.Header.Get("Content-Type"); ct != "application/pdf" {
		t.Fatalf("expected application/pdf, got %s", ct)
	}
	var pdfBuf bytes.Buffer
	_, _ = pdfBuf.ReadFrom(resp.Body)
	resp.Body.Close()
	if !bytes.HasPrefix(pdfBuf.Bytes(), []byte("%PDF-1.4")) {
		t.Fatalf("invalid PDF bytes")
	}
	if !bytes.Contains(pdfBuf.Bytes(), []byte("Mario Rossi")) || !bytes.Contains(pdfBuf.Bytes(), []byte("IT.66.99999")) {
		t.Fatalf("expected profile name & licence in exported PDF")
	}

	// 7. Export CSV
	resp = doReq("GET", "/api/logbook/export/csv", "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("export csv expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// 8. Delete entry
	resp = doReq("DELETE", "/api/logbook/entries/"+strconv.FormatInt(created.Entry.ID, 10), "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("delete expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// Verify empty after delete
	resp = doReq("GET", "/api/logbook/entries", "")
	var afterDel struct {
		Entries []logbook.Entry `json:"entries"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&afterDel)
	resp.Body.Close()
	if len(afterDel.Entries) != 0 {
		t.Fatalf("expected 0 entries after delete, got %d", len(afterDel.Entries))
	}

	// 9. Aircraft Fleet CRUD
	resp = doReq("POST", "/api/logbook/aircraft", `{"aircraft_model":"Airbus A320-200","engine_type":"CFM56-5B"}`)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create aircraft expected 201, got %d", resp.StatusCode)
	}
	var acCreated struct {
		Aircraft logbook.AircraftItem `json:"aircraft"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&acCreated)
	resp.Body.Close()
	if acCreated.Aircraft.Label != "Airbus A320-200 (CFM56-5B)" {
		t.Fatalf("unexpected aircraft label: %q", acCreated.Aircraft.Label)
	}

	// Duplicate aircraft should return 409
	resp = doReq("POST", "/api/logbook/aircraft", `{"aircraft_model":"Airbus A320-200","engine_type":"CFM56-5B"}`)
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("duplicate aircraft expected 409, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// Update aircraft
	resp = doReq("PUT", "/api/logbook/aircraft/"+strconv.FormatInt(acCreated.Aircraft.ID, 10), `{"aircraft_model":"Airbus A320neo","engine_type":"LEAP-1A"}`)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("update aircraft expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// List aircraft
	resp = doReq("GET", "/api/logbook/aircraft", "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("list aircraft expected 200, got %d", resp.StatusCode)
	}
	var acList struct {
		Aircraft []logbook.AircraftItem `json:"aircraft"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&acList)
	resp.Body.Close()
	if len(acList.Aircraft) != 1 || acList.Aircraft[0].Label != "Airbus A320neo (LEAP-1A)" {
		t.Fatalf("unexpected aircraft list: %+v", acList.Aircraft)
	}

	// Delete aircraft
	resp = doReq("DELETE", "/api/logbook/aircraft/"+strconv.FormatInt(acCreated.Aircraft.ID, 10), "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("delete aircraft expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// 10. Assessors CRUD
	resp = doReq("POST", "/api/logbook/assessors", `{"full_name":"Mario Rossi","auth_number":"IT.145.XXX.XX"}`)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create assessor expected 201, got %d", resp.StatusCode)
	}
	var asCreated struct {
		Assessor logbook.AssessorItem `json:"assessor"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&asCreated)
	resp.Body.Close()
	if asCreated.Assessor.Label != "Mario Rossi - IT.145.XXX.XX" {
		t.Fatalf("unexpected assessor label: %q", asCreated.Assessor.Label)
	}

	// Duplicate assessor -> 409
	resp = doReq("POST", "/api/logbook/assessors", `{"full_name":"Mario Rossi","auth_number":"IT.145.XXX.XX"}`)
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("duplicate assessor expected 409, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// Update assessor
	resp = doReq("PUT", "/api/logbook/assessors/"+strconv.FormatInt(asCreated.Assessor.ID, 10), `{"full_name":"Mario Rossi","auth_number":"IT.145.999.01"}`)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("update assessor expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// List assessors
	resp = doReq("GET", "/api/logbook/assessors", "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("list assessors expected 200, got %d", resp.StatusCode)
	}
	var asList struct {
		Assessors []logbook.AssessorItem `json:"assessors"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&asList)
	resp.Body.Close()
	if len(asList.Assessors) != 1 || asList.Assessors[0].Label != "Mario Rossi - IT.145.999.01" {
		t.Fatalf("unexpected assessors list: %+v", asList.Assessors)
	}

	// Delete assessor
	resp = doReq("DELETE", "/api/logbook/assessors/"+strconv.FormatInt(asCreated.Assessor.ID, 10), "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("delete assessor expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()
}

func TestLogbookCSVImport(t *testing.T) {
	srv, cookie := setupTestServer(t)

	uploadCSV := func(content string, skipDupes, syncLists string) (int, map[string]any) {
		var body bytes.Buffer
		w := multipart.NewWriter(&body)
		part, err := w.CreateFormFile("file", "backup.csv")
		if err != nil {
			t.Fatalf("create form file: %v", err)
		}
		_, _ = part.Write([]byte(content))
		_ = w.WriteField("skip_duplicates", skipDupes)
		_ = w.WriteField("sync_lists", syncLists)
		_ = w.Close()

		req, err := http.NewRequest("POST", srv.URL+"/api/logbook/import/csv", &body)
		if err != nil {
			t.Fatalf("new req: %v", err)
		}
		req.AddCookie(cookie)
		req.Header.Set("Content-Type", w.FormDataContentType())

		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("do upload: %v", err)
		}
		defer resp.Body.Close()

		var out map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&out)
		return resp.StatusCode, out
	}

	// Italian Excel style CSV (semicolon, DD/MM/YYYY, comma decimals, BOM)
	sampleCSV := "\ufeffDate;Aircraft / Engine Type;Reg Marks;Task Detail;Category;Job Type;ATA;Work Order Number;Duration (Hours);Verified By (Auth / AML)\n" +
		"08/11/2026;Airbus A320-200 (CFM56-5B);EC-MTD;REPLACEMENT OF VHF ANTENNA IAW AMM 23-12-00;B1.1;Line;23;381011201;2,5;Mario Rossi - IT.145.XXX.XX\n" +
		"2026-11-09;Airbus A320-200 (CFM56-5B);EC-MTD;DAILY CHECK IAW AMM 05-20-00;B1.1;Line;05;381011202;1.5;Mario Rossi - IT.145.XXX.XX\n"

	code, res := uploadCSV(sampleCSV, "true", "true")
	if code != http.StatusOK {
		t.Fatalf("import expected 200, got %d: %+v", code, res)
	}
	if int(res["imported"].(float64)) != 2 || int(res["aircraft_added"].(float64)) != 1 || int(res["assessors_added"].(float64)) != 1 {
		t.Fatalf("unexpected first import result: %+v", res)
	}

	// Second import of identical CSV should skip both duplicates
	code, res2 := uploadCSV(sampleCSV, "true", "true")
	if code != http.StatusOK {
		t.Fatalf("re-import expected 200, got %d: %+v", code, res2)
	}
	if int(res2["imported"].(float64)) != 0 || int(res2["skipped_duplicates"].(float64)) != 2 {
		t.Fatalf("expected 0 imported and 2 skipped duplicates, got: %+v", res2)
	}
}

func TestPDFEngineResolutionAndFleetPropagation(t *testing.T) {
	srv, cookie := setupTestServer(t)

	doReq := func(method, path, body string) *http.Response {
		req, err := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
		if err != nil {
			t.Fatalf("new req: %v", err)
		}
		req.AddCookie(cookie)
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("do %s %s: %v", method, path, err)
		}
		return resp
	}

	// 1. Create an entry with bare aircraft model (no engine)
	resp := doReq("POST", "/api/logbook/entries", `{
		"date": "2026-12-05",
		"aircraft_type": "Airbus A320-200",
		"reg_marks": "I-TEST",
		"task_detail": "DAILY CHECK IAW AMM 05-20-00",
		"category": "B1.1",
		"job_type": "Line",
		"ata": "05",
		"duration": 1.5
	}`)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create entry expected 201, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// 2. Add fleet aircraft with engine type
	resp = doReq("POST", "/api/logbook/aircraft", `{"aircraft_model":"Airbus A320-200","engine_type":"CFM56-5B"}`)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create aircraft expected 201, got %d", resp.StatusCode)
	}
	var acRes struct {
		Aircraft struct {
			ID int64 `json:"id"`
		} `json:"aircraft"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&acRes)
	resp.Body.Close()

	// 3. Export PDF -> should include both "Airbus A320-200" AND "(CFM56-5B)"
	resp = doReq("GET", "/api/logbook/export/pdf", "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("export pdf expected 200, got %d", resp.StatusCode)
	}
	var pdfBuf bytes.Buffer
	_, _ = pdfBuf.ReadFrom(resp.Body)
	resp.Body.Close()
	pdfStr := pdfBuf.String()
	if !strings.Contains(pdfStr, "Airbus A320-200") || !strings.Contains(pdfStr, "CFM56-5B") {
		t.Fatalf("expected PDF to contain both aircraft model and engine CFM56-5B")
	}

	// 4. Update fleet aircraft engine -> verify entry & PDF reflect new engine
	resp = doReq("PUT", "/api/logbook/aircraft/"+strconv.FormatInt(acRes.Aircraft.ID, 10), `{"aircraft_model":"Airbus A320-200","engine_type":"V2527-A5"}`)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("update aircraft expected 200, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	resp = doReq("GET", "/api/logbook/export/pdf", "")
	pdfBuf.Reset()
	_, _ = pdfBuf.ReadFrom(resp.Body)
	resp.Body.Close()
	if !strings.Contains(pdfBuf.String(), "V2527-A5") {
		t.Fatalf("expected updated PDF to contain V2527-A5 engine")
	}
}

func TestLogbookAMOSExperienceReportImport(t *testing.T) {
	srv, cookie := setupTestServer(t)

	postMultipart := func(endpoint, content string, fields map[string]string) (int, map[string]any) {
		var body bytes.Buffer
		w := multipart.NewWriter(&body)
		part, err := w.CreateFormFile("file", "amos_experience.csv")
		if err != nil {
			t.Fatalf("create form file: %v", err)
		}
		_, _ = part.Write([]byte(content))
		for k, v := range fields {
			_ = w.WriteField(k, v)
		}
		_ = w.Close()

		req, err := http.NewRequest("POST", srv.URL+endpoint, &body)
		if err != nil {
			t.Fatalf("new req: %v", err)
		}
		req.AddCookie(cookie)
		req.Header.Set("Content-Type", w.FormDataContentType())

		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("do %s: %v", endpoint, err)
		}
		defer resp.Body.Close()

		var out map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&out)
		return resp.StatusCode, out
	}

	// Synthetic multi-page AMOS Experience Report CSV (anonymized test data)
	amosCSV := "" +
		"Experience Report,08.Dec.2026,Page 1 / 2, 15:25 ,MRX\r\n" +
		"Mario Rossi (MRX) - From 08.11.2026 To 08.12.2026\r\n" +
		"Total Hours:     07:30,Workorder Hours:     07:30,Taskcard Hours:     00:00\r\n" +
		"Component Maintenance Hours:     00:00,Jobcard Hours:     00:00\r\n" +
		"Cust. Requirement Hours:     00:00\r\n" +
		"User Id,WO / Task-No.,Description,AC,AC Type,ATA Chapter,Duration,Date,Scope,Skill\r\n" +
		"MRX,990000101,\"HYD QUANTITY INDICATOR STUCK ON SVC PANEL\n\nFROM TLB 10001\",AAA,A32X,29-16,01:00,08.12.2026,,\r\n" +
		"MRX,990000102,\"- FOR TRAINING PURPOSE - \nENG 2 FUEL FILTER CLOG ALERT\",AAA,A32X,73-00,02:00,06.12.2026,,\r\n" +
		"produced by,AMOS,www.swiss-as.com\r\n" +
		"Experience Report,08.Dec.2026,Page 2 / 2, 15:25 ,MRX\r\n" +
		"Mario Rossi (MRX) - From 08.11.2026 To 08.12.2026\r\n" +
		"User Id,WO / Task-No.,Description,AC,AC Type,ATA Chapter,Duration,Date,Scope,Skill\r\n" +
		"MRX,990000103,CPT RESTRAINT ASSY WORN OUT,BBB,A32X,25-11,00:30,10.11.2026,LINE,B1.1\r\n" +
		"MRX,990000104,RH UPPER SEAL OF PRECOOLER REPLACED,CCC,A32X,36-11,04:00,08.Nov.2026,,AVIONICS\r\n" +
		"produced by,AMOS,www.swiss-as.com\r\n"

	// 1. Preview with AMOS options (skip_training=true, reg_prefix=I-, replace A32X)
	opts := map[string]string{
		"skip_duplicates":        "true",
		"sync_lists":             "true",
		"skip_training":          "true",
		"default_category":       "B1.1",
		"default_job_type":       "Line",
		"default_privilege":      "Performed",
		"default_station":        "FCO",
		"aircraft_override":      "Airbus A320-200 (CFM56-5B)",
		"aircraft_override_mode": "replace",
		"reg_prefix":             "I-",
	}
	code, prev := postMultipart("/api/logbook/import/preview", amosCSV, opts)
	if code != http.StatusOK {
		t.Fatalf("preview expected 200, got %d: %+v", code, prev)
	}
	if prev["detected_format"] != "amos" {
		t.Fatalf("expected detected_format=amos, got %v", prev["detected_format"])
	}
	if int(prev["ready_count"].(float64)) != 3 {
		t.Fatalf("expected ready_count=3 (1 training skipped), got %+v", prev)
	}
	if prev["ready_hours"].(float64) != 5.5 {
		t.Fatalf("expected ready_hours=5.5 (1:00 + 0:30 + 4:00), got %v", prev["ready_hours"])
	}
	if int(prev["skipped_training"].(float64)) != 1 || int(prev["training_rows_found"].(float64)) != 1 {
		t.Fatalf("expected 1 training row found & skipped, got %+v", prev)
	}
	if int(prev["errors"].(float64)) != 0 {
		t.Fatalf("expected 0 errors (all AMOS banners/footers skipped), got %+v", prev)
	}
	if prev["has_short_regs"] != true {
		t.Fatalf("expected has_short_regs=true for 3-letter AMOS AC codes")
	}

	// Verify preview did NOT write to DB
	reqList, _ := http.NewRequest("GET", srv.URL+"/api/logbook/entries", nil)
	reqList.AddCookie(cookie)
	respList, _ := http.DefaultClient.Do(reqList)
	var listBefore struct {
		Total int `json:"total"`
	}
	_ = json.NewDecoder(respList.Body).Decode(&listBefore)
	respList.Body.Close()
	if listBefore.Total != 0 {
		t.Fatalf("preview must not modify DB, got %d entries", listBefore.Total)
	}

	// 2. Execute actual import
	code, imp := postMultipart("/api/logbook/import/csv", amosCSV, opts)
	if code != http.StatusOK {
		t.Fatalf("import expected 200, got %d: %+v", code, imp)
	}
	if int(imp["imported"].(float64)) != 3 || int(imp["skipped_training"].(float64)) != 1 || imp["total_hours"].(float64) != 5.5 {
		t.Fatalf("unexpected AMOS import result: %+v", imp)
	}

	// Verify stored entries have cleaned newlines, I- prefix, replaced AC type, mapped AVIONICS->B2, HH:MM->hours
	reqList2, _ := http.NewRequest("GET", srv.URL+"/api/logbook/entries?sort=date_desc", nil)
	reqList2.AddCookie(cookie)
	respList2, _ := http.DefaultClient.Do(reqList2)
	var listAfter struct {
		Entries []logbook.Entry `json:"entries"`
	}
	_ = json.NewDecoder(respList2.Body).Decode(&listAfter)
	respList2.Body.Close()
	if len(listAfter.Entries) != 3 {
		t.Fatalf("expected 3 imported entries, got %d", len(listAfter.Entries))
	}
	first := listAfter.Entries[0]
	if first.Date != "2026-12-08" || first.RegMarks != "I-AAA" || first.AircraftType != "Airbus A320-200 (CFM56-5B)" || first.ATA != "29-16" || first.WorkOrder != "990000101" || first.Duration != 1.0 || first.Category != "B1.1" || first.JobType != "Line" || first.Station != "FCO" || first.Privilege != "Performed" {
		t.Fatalf("unexpected first AMOS entry: %+v", first)
	}
	if strings.Contains(first.TaskDetail, "\n") || !strings.Contains(first.TaskDetail, "FROM TLB 10001") {
		t.Fatalf("expected cleaned single-line task detail, got %q", first.TaskDetail)
	}
	last := listAfter.Entries[2]
	if last.Date != "2026-11-08" || last.RegMarks != "I-CCC" || last.Category != "B2" || last.Duration != 4.0 {
		t.Fatalf("expected AVIONICS->B2 and 08.Nov.2026->2026-11-08, got %+v", last)
	}

	// 3. Re-import identical AMOS CSV -> 0 imported, 3 skipped duplicates
	code, imp2 := postMultipart("/api/logbook/import/csv", amosCSV, opts)
	if code != http.StatusOK {
		t.Fatalf("re-import expected 200, got %d: %+v", code, imp2)
	}
	if int(imp2["imported"].(float64)) != 0 || int(imp2["skipped_duplicates"].(float64)) != 3 {
		t.Fatalf("expected 0 imported and 3 skipped duplicates on re-import, got %+v", imp2)
	}
}

func TestLogbookBulkDelete(t *testing.T) {
	srv, cookie := setupTestServer(t)

	doReq := func(method, path, body string) *http.Response {
		req, err := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
		if err != nil {
			t.Fatalf("new req: %v", err)
		}
		req.AddCookie(cookie)
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("do %s %s: %v", method, path, err)
		}
		return resp
	}

	// Create 3 entries
	ids := make([]int64, 0, 3)
	for i := 1; i <= 3; i++ {
		resp := doReq("POST", "/api/logbook/entries", `{"date":"2026-12-0`+strconv.Itoa(i)+`","task_detail":"BULK TEST TASK `+strconv.Itoa(i)+`","duration":1.5}`)
		if resp.StatusCode != http.StatusCreated {
			t.Fatalf("create %d expected 201, got %d", i, resp.StatusCode)
		}
		var out struct {
			Entry struct {
				ID int64 `json:"id"`
			} `json:"entry"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&out)
		resp.Body.Close()
		ids = append(ids, out.Entry.ID)
	}

	// Empty ids -> 400
	resp := doReq("POST", "/api/logbook/entries/bulk-delete", `{"ids":[]}`)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("empty bulk-delete expected 400, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// Bulk delete first 2 entries (including a duplicate id and non-existent id)
	payload := `{"ids":[` + strconv.FormatInt(ids[0], 10) + `,` + strconv.FormatInt(ids[1], 10) + `,` + strconv.FormatInt(ids[0], 10) + `,999999]}`
	resp = doReq("POST", "/api/logbook/entries/bulk-delete", payload)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bulk-delete expected 200, got %d", resp.StatusCode)
	}
	var delRes struct {
		Status  string `json:"status"`
		Deleted int64  `json:"deleted"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&delRes)
	resp.Body.Close()
	if delRes.Deleted != 2 {
		t.Fatalf("expected deleted=2, got %+v", delRes)
	}

	// Verify only 3rd entry remains
	resp = doReq("GET", "/api/logbook/entries", "")
	var listRes struct {
		Entries []logbook.Entry `json:"entries"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&listRes)
	resp.Body.Close()
	if len(listRes.Entries) != 1 || listRes.Entries[0].ID != ids[2] {
		t.Fatalf("expected only entry %d to remain, got %+v", ids[2], listRes.Entries)
	}
}
