package auth

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
)

const (
	maxMigrationUploadBytes     = 150 << 20 // 150 MB compressed upload cap
	maxMigrationJSONBytes       = 25 << 20  // 25 MB JSON manifest cap
	maxMigrationTotalAttBytes   = 200 << 20 // 200 MB total extracted attachments cap
	maxMigrationAttachmentCount = 500
	maxAttachmentsPerNoteImport = 10
	defaultImportAttMaxBytes    = 10 << 20 // 10 MB per attachment
)

var noteLinkIDRe = regexp.MustCompile(`\(note:(\d+)\)`)

type migrationCounts struct {
	LogbookEntries   int `json:"logbook_entries"`
	Aircraft         int `json:"aircraft"`
	Assessors        int `json:"assessors"`
	Notes            int `json:"notes"`
	NoteAttachments  int `json:"note_attachments"`
	Certs            int `json:"certs"`
	CertAttachments  int `json:"cert_attachments"`
	Tooling          int `json:"tooling"`
	ToolAttachments  int `json:"tool_attachments"`
	RosterShiftTypes int `json:"roster_shift_types"`
	RosterDays       int `json:"roster_days"`
}

type parsedMigrationArchive struct {
	Format             string
	Payload            personalExportPayload
	ZipReader          *zip.ReadCloser
	ZipAttachments     map[string]*zip.File // cleaned bundle_path -> *zip.File
	TempPath           string
	BundledAttachments int
}

func (p *parsedMigrationArchive) Close() {
	if p == nil {
		return
	}
	if p.ZipReader != nil {
		_ = p.ZipReader.Close()
	}
	if p.TempPath != "" {
		_ = os.Remove(p.TempPath)
	}
}

func (s *Service) maxImportAttachmentBytes() int64 {
	if s.MaxAttachmentBytes > 0 {
		return s.MaxAttachmentBytes
	}
	return defaultImportAttMaxBytes
}

func detectImportAllowedMime(data []byte) (mime string, ext string, ok bool) {
	if bytes.HasPrefix(data, []byte("%PDF-")) {
		return "application/pdf", ".pdf", true
	}
	if len(data) >= 12 && bytes.HasPrefix(data, []byte("RIFF")) && bytes.Equal(data[8:12], []byte("WEBP")) {
		return "image/webp", ".webp", true
	}
	switch http.DetectContentType(data) {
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

func sanitizeImportOrigName(raw, fallbackExt string) string {
	s := filepath.Base(strings.ReplaceAll(raw, "\\", "/"))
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
		clean = strings.TrimSpace(string(runes[:120-len([]rune(ext))])) + ext
	}
	return clean
}

func cleanZipBundlePath(raw string) (string, bool) {
	s := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	s = strings.TrimPrefix(s, "./")
	s = path.Clean(s)
	if s == "" || s == "." || strings.HasPrefix(s, "/") || strings.HasPrefix(s, "..") || strings.Contains(s, "/../") {
		return "", false
	}
	return s, true
}

func parseUploadedMigration(w http.ResponseWriter, r *http.Request) (*parsedMigrationArchive, int, string) {
	r.Body = http.MaxBytesReader(w, r.Body, maxMigrationUploadBytes)
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return nil, http.StatusRequestEntityTooLarge, "Archivio troppo grande (max 150 MB)"
		}
		return nil, http.StatusBadRequest, "Richiesta upload non valida"
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}

	file, _, err := r.FormFile("file")
	if err != nil {
		return nil, http.StatusBadRequest, "Nessun file ricevuto"
	}
	defer file.Close()

	tmpFile, err := os.CreateTemp("", "avledger_mig_*")
	if err != nil {
		return nil, http.StatusInternalServerError, "Impossibile creare file temporaneo"
	}
	tmpPath := tmpFile.Name()
	cleanupTmp := true
	defer func() {
		_ = tmpFile.Close()
		if cleanupTmp {
			_ = os.Remove(tmpPath)
		}
	}()

	written, err := io.Copy(tmpFile, io.LimitReader(file, maxMigrationUploadBytes+1))
	if err != nil {
		return nil, http.StatusBadRequest, "Errore lettura file caricato"
	}
	if written == 0 {
		return nil, http.StatusBadRequest, "Il file è vuoto"
	}
	if written > maxMigrationUploadBytes {
		return nil, http.StatusRequestEntityTooLarge, "Archivio troppo grande (max 150 MB)"
	}
	if _, err := tmpFile.Seek(0, io.SeekStart); err != nil {
		return nil, http.StatusInternalServerError, "Errore lettura archivio"
	}

	magic := make([]byte, 4)
	nMagic, _ := io.ReadFull(tmpFile, magic)
	_ = tmpFile.Close()

	isZip := nMagic >= 4 && magic[0] == 'P' && magic[1] == 'K' && (magic[2] == 3 || magic[2] == 5)

	res := &parsedMigrationArchive{
		TempPath:       tmpPath,
		ZipAttachments: map[string]*zip.File{},
	}

	var jsonRaw []byte
	if isZip {
		res.Format = "zip"
		zr, err := zip.OpenReader(tmpPath)
		if err != nil {
			return nil, http.StatusBadRequest, "File ZIP non valido o danneggiato"
		}
		res.ZipReader = zr

		var jsonEntry *zip.File
		for _, zf := range zr.File {
			if zf.FileInfo().IsDir() {
				continue
			}
			cleanName, ok := cleanZipBundlePath(zf.Name)
			if !ok {
				continue
			}
			if cleanName == "avledger_export.json" {
				jsonEntry = zf
				continue
			}
			if strings.HasPrefix(cleanName, "attachments/") {
				if len(res.ZipAttachments) < maxMigrationAttachmentCount {
					res.ZipAttachments[cleanName] = zf
				}
			}
		}
		if jsonEntry == nil {
			res.Close()
			return nil, http.StatusBadRequest, "Archivio ZIP non riconosciuto: manca avledger_export.json"
		}
		rc, err := jsonEntry.Open()
		if err != nil {
			res.Close()
			return nil, http.StatusBadRequest, "Impossibile leggere avledger_export.json dallo ZIP"
		}
		jsonRaw, err = io.ReadAll(io.LimitReader(rc, maxMigrationJSONBytes+1))
		_ = rc.Close()
		if err != nil || int64(len(jsonRaw)) > maxMigrationJSONBytes {
			res.Close()
			return nil, http.StatusBadRequest, "File avledger_export.json non valido o troppo grande"
		}
		res.BundledAttachments = len(res.ZipAttachments)
	} else {
		res.Format = "json"
		f, err := os.Open(tmpPath)
		if err != nil {
			return nil, http.StatusInternalServerError, "Errore apertura file JSON"
		}
		jsonRaw, err = io.ReadAll(io.LimitReader(f, maxMigrationJSONBytes+1))
		_ = f.Close()
		if err != nil || int64(len(jsonRaw)) > maxMigrationJSONBytes {
			return nil, http.StatusBadRequest, "File JSON non valido o troppo grande"
		}
	}

	if err := json.Unmarshal(jsonRaw, &res.Payload); err != nil {
		res.Close()
		return nil, http.StatusBadRequest, "Formato JSON non valido: carica un export AVLedger (.zip o .json)"
	}
	if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(res.Payload.Schema)), "avledger.personal-export.") ||
		!strings.EqualFold(strings.TrimSpace(res.Payload.App), "AVLedger") {
		res.Close()
		return nil, http.StatusBadRequest, "Questo file non è un backup personale AVLedger valido"
	}

	cleanupTmp = false
	return res, 0, ""
}

func (s *Service) handlePersonalImportPreview(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	if strings.EqualFold(u.Username, "demo") {
		writeJSONError(w, http.StatusForbidden, "L'account demo non può importare pacchetti di migrazione")
		return
	}

	arch, status, errMsg := parseUploadedMigration(w, r)
	if errMsg != "" {
		writeJSONError(w, status, errMsg)
		return
	}
	defer arch.Close()

	attMetaCount := 0
	for _, nt := range arch.Payload.Notes {
		attMetaCount += len(nt.Attachments)
	}
	certAttMetaCount := 0
	for _, c := range arch.Payload.Certs {
		certAttMetaCount += len(c.Attachments)
	}
	toolAttMetaCount := 0
	for _, tl := range arch.Payload.Tooling {
		toolAttMetaCount += len(tl.Attachments)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"format":              arch.Format,
		"schema":              arch.Payload.Schema,
		"app_version":         arch.Payload.AppVersion,
		"exported_at_utc":     arch.Payload.ExportedAtUTC,
		"include_shared":      arch.Payload.IncludeShared,
		"profile":             arch.Payload.Profile,
		"bundled_attachments": arch.BundledAttachments,
		"counts": migrationCounts{
			LogbookEntries:   len(arch.Payload.Logbook.Entries),
			Aircraft:         len(arch.Payload.Logbook.Aircraft),
			Assessors:        len(arch.Payload.Logbook.Assessors),
			Notes:            len(arch.Payload.Notes),
			NoteAttachments:  attMetaCount,
			Certs:            len(arch.Payload.Certs),
			CertAttachments:  certAttMetaCount,
			Tooling:          len(arch.Payload.Tooling),
			ToolAttachments:  toolAttMetaCount,
			RosterShiftTypes: len(arch.Payload.Roster.ShiftTypes),
			RosterDays:       len(arch.Payload.Roster.Days),
		},
	})
}

func (s *Service) handlePersonalImport(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	if strings.EqualFold(u.Username, "demo") {
		writeJSONError(w, http.StatusForbidden, "L'account demo non può importare pacchetti di migrazione")
		return
	}

	arch, status, errMsg := parseUploadedMigration(w, r)
	if errMsg != "" {
		writeJSONError(w, status, errMsg)
		return
	}
	defer arch.Close()

	mode := strings.ToLower(strings.TrimSpace(r.FormValue("mode")))
	if mode != "replace" {
		mode = "merge"
	}
	restoreProfile := true
	if rawRP := strings.TrimSpace(r.FormValue("restore_profile")); rawRP != "" {
		restoreProfile = rawRP == "1" || strings.EqualFold(rawRP, "true")
	}

	tx, err := s.DB.Begin()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore apertura transazione database")
		return
	}

	var writtenFiles []string
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback()
			for _, p := range writtenFiles {
				_ = os.Remove(p)
			}
		}
	}()

	if mode == "replace" {
		cleanStmts := []string{
			`DELETE FROM logbook_entries WHERE user_id = ?`,
			`DELETE FROM user_aircraft WHERE user_id = ?`,
			`DELETE FROM user_assessors WHERE user_id = ?`,
			`DELETE FROM user_notes WHERE user_id = ? AND org_id IS NULL`,
			`DELETE FROM user_certs WHERE user_id = ?`,
			`DELETE FROM user_tools WHERE user_id = ? AND org_id IS NULL`,
			`DELETE FROM user_roster_days WHERE user_id = ?`,
			`DELETE FROM user_shift_types WHERE user_id = ?`,
		}
		for _, stmt := range cleanStmts {
			if _, err := tx.Exec(stmt, u.ID); err != nil {
				writeJSONError(w, http.StatusInternalServerError, "Errore pulizia dati personali precedenti")
				return
			}
		}
	}

	var imported, skipped migrationCounts
	now := time.Now().Format("2006-01-02 15:04:05")
	p := arch.Payload

	// 1. Optional profile defaults restore (never modifies username/password/role)
	if restoreProfile {
		fn := strings.TrimSpace(p.Profile.FullName)
		lic := strings.TrimSpace(p.Profile.LicenceNumber)
		org := strings.TrimSpace(p.Profile.Organization)
		defAc := strings.TrimSpace(p.Profile.DefaultAircraft)
		defCat := strings.TrimSpace(p.Profile.DefaultCategory)
		defJob := strings.TrimSpace(p.Profile.DefaultJobType)

		if mode == "merge" {
			if fn == "" {
				fn = u.FullName
			}
			if lic == "" {
				lic = u.LicenceNumber
			}
			if org == "" {
				org = u.Organization
			}
			if defAc == "" {
				defAc = u.DefaultAircraft
			}
			if defCat == "" {
				defCat = u.DefaultCategory
			}
			if defJob == "" {
				defJob = u.DefaultJobType
			}
		}
		if defCat == "" {
			defCat = "B1.1"
		}
		if defJob == "" {
			defJob = "Line"
		}
		if _, err := tx.Exec(`
			UPDATE users
			SET full_name = ?, licence_number = ?, organization = ?,
			    default_aircraft = ?, default_category = ?, default_job_type = ?
			WHERE id = ?`,
			fn, lic, org, defAc, defCat, defJob, u.ID,
		); err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore ripristino profilo")
			return
		}
	}

	// 2. Aircraft fleet
	for _, a := range p.Logbook.Aircraft {
		lbl := strings.TrimSpace(a.Label)
		if lbl == "" {
			continue
		}
		createdAt := nonEmptyOr(a.CreatedAt, now)
		res, err := tx.Exec(`
			INSERT OR IGNORE INTO user_aircraft (user_id, label, aircraft_model, engine_type, created_at)
			VALUES (?, ?, ?, ?, ?)`,
			u.ID, lbl, strings.TrimSpace(a.AircraftModel), strings.TrimSpace(a.EngineType), createdAt,
		)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore importazione aeromobili")
			return
		}
		if n, _ := res.RowsAffected(); n > 0 {
			imported.Aircraft++
		} else {
			skipped.Aircraft++
		}
	}

	// 3. Assessors
	for _, as := range p.Logbook.Assessors {
		lbl := strings.TrimSpace(as.Label)
		if lbl == "" {
			continue
		}
		createdAt := nonEmptyOr(as.CreatedAt, now)
		res, err := tx.Exec(`
			INSERT OR IGNORE INTO user_assessors (user_id, label, full_name, auth_number, created_at)
			VALUES (?, ?, ?, ?, ?)`,
			u.ID, lbl, strings.TrimSpace(as.FullName), strings.TrimSpace(as.AuthNumber), createdAt,
		)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore importazione assessors")
			return
		}
		if n, _ := res.RowsAffected(); n > 0 {
			imported.Assessors++
		} else {
			skipped.Assessors++
		}
	}

	// 4. Logbook entries
	existingLB := map[string]struct{}{}
	if mode == "merge" {
		if rows, err := tx.Query(`
			SELECT entry_date, LOWER(reg_marks), LOWER(ata), LOWER(work_order), LOWER(task_detail)
			FROM logbook_entries WHERE user_id = ?`, u.ID); err == nil {
			for rows.Next() {
				var d, reg, ata, wo, det string
				if rows.Scan(&d, &reg, &ata, &wo, &det) == nil {
					existingLB[lbKey(d, reg, ata, wo, det)] = struct{}{}
				}
			}
			rows.Close()
		}
	}
	for _, e := range p.Logbook.Entries {
		d := strings.TrimSpace(e.Date)
		det := strings.TrimSpace(e.TaskDetail)
		if d == "" || det == "" {
			continue
		}
		k := lbKey(d, e.RegMarks, e.ATA, e.WorkOrder, det)
		if _, dup := existingLB[k]; dup {
			skipped.LogbookEntries++
			continue
		}
		createdAt := nonEmptyOr(e.CreatedAt, now)
		updatedAt := nonEmptyOr(e.UpdatedAt, createdAt)
		if _, err := tx.Exec(`
			INSERT INTO logbook_entries (
				user_id, entry_date, aircraft_type, reg_marks, task_detail, category, job_type,
				ata, work_order, duration, verified_by, task_type, privilege, station, notes,
				created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			u.ID, d, strings.TrimSpace(e.AircraftType), strings.ToUpper(strings.TrimSpace(e.RegMarks)),
			det, strings.TrimSpace(e.Category), strings.TrimSpace(e.JobType), strings.TrimSpace(e.ATA),
			strings.TrimSpace(e.WorkOrder), e.Duration, strings.TrimSpace(e.VerifiedBy),
			strings.TrimSpace(e.TaskType), strings.TrimSpace(e.Privilege),
			strings.ToUpper(strings.TrimSpace(e.Station)), strings.TrimSpace(e.Notes),
			createdAt, updatedAt,
		); err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore importazione voci Logbook")
			return
		}
		existingLB[k] = struct{}{}
		imported.LogbookEntries++
	}

	// 5. Notes & Ref (imported as Personal org_id = NULL) + ID remapping for inter-note links & attachments
	existingNotes := map[string]int64{}
	var existingStarterID int64
	if mode == "merge" {
		if rows, err := tx.Query(`
			SELECT id, UPPER(kind), LOWER(title), LOWER(reference_code)
			FROM user_notes WHERE user_id = ? AND org_id IS NULL`, u.ID); err == nil {
			for rows.Next() {
				var id int64
				var kind, title, ref string
				if rows.Scan(&id, &kind, &title, &ref) == nil {
					existingNotes[noteKey(kind, title, ref)] = id
					if kind == "REF" && ref == "markdown" {
						existingStarterID = id
					}
				}
			}
			rows.Close()
		}
	}

	noteIDMap := map[int64]int64{}
	type insertedNoteRec struct {
		newID int64
		body  string
	}
	var insertedNotes []insertedNoteRec

	for _, nt := range p.Notes {
		title := strings.TrimSpace(nt.Title)
		if title == "" {
			continue
		}
		kind := strings.ToUpper(strings.TrimSpace(nt.Kind))
		switch kind {
		case "NOTE", "REF", "PN", "DRAFT":
		default:
			kind = "NOTE"
		}
		ref := strings.TrimSpace(nt.ReferenceCode)

		if mode == "merge" {
			if existingStarterID > 0 && kind == "REF" && strings.EqualFold(ref, "MARKDOWN") {
				if nt.ID > 0 {
					noteIDMap[nt.ID] = existingStarterID
				}
				skipped.Notes++
				continue
			}
			if existID, dup := existingNotes[noteKey(kind, title, ref)]; dup {
				if nt.ID > 0 {
					noteIDMap[nt.ID] = existID
				}
				skipped.Notes++
				continue
			}
		}

		pinnedInt := 0
		if nt.Pinned {
			pinnedInt = 1
		}
		createdAt := nonEmptyOr(nt.CreatedAt, now)
		updatedAt := nonEmptyOr(nt.UpdatedAt, createdAt)
		body := strings.TrimSpace(nt.Body)

		res, err := tx.Exec(`
			INSERT INTO user_notes (
				user_id, org_id, kind, title, body, aircraft_type, reg_marks,
				ata, reference_code, pinned, created_at, updated_at
			) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			u.ID, kind, title, body, strings.TrimSpace(nt.AircraftType),
			strings.ToUpper(strings.TrimSpace(nt.RegMarks)), strings.TrimSpace(nt.ATA),
			ref, pinnedInt, createdAt, updatedAt,
		)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore importazione note")
			return
		}
		newID, _ := res.LastInsertId()
		if nt.ID > 0 {
			noteIDMap[nt.ID] = newID
		}
		existingNotes[noteKey(kind, title, ref)] = newID
		insertedNotes = append(insertedNotes, insertedNoteRec{newID: newID, body: body})
		imported.Notes++
	}

	// 5b. Remap inter-note hyperlinks [Label](note:OLD_ID) -> [Label](note:NEW_ID)
	if len(noteIDMap) > 0 {
		for _, rec := range insertedNotes {
			if !strings.Contains(rec.body, "(note:") {
				continue
			}
			updatedBody := noteLinkIDRe.ReplaceAllStringFunc(rec.body, func(match string) string {
				sub := noteLinkIDRe.FindStringSubmatch(match)
				if len(sub) != 2 {
					return match
				}
				oldID, err := strconv.ParseInt(sub[1], 10, 64)
				if err != nil {
					return match
				}
				if mapped, ok := noteIDMap[oldID]; ok && mapped > 0 {
					return fmt.Sprintf("(note:%d)", mapped)
				}
				return match
			})
			if updatedBody != rec.body {
				_, _ = tx.Exec(`UPDATE user_notes SET body = ? WHERE id = ?`, updatedBody, rec.newID)
			}
		}
	}

	// 5c. Restore bundled Note Attachments (photos & PDFs from ZIP)
	var totalExtractedBytes int64
	totalExtractedCount := 0
	restoreAttachments := func(table, fkCol, filePrefix string, targetID int64, atts []exportNoteAttachment, impCounter, skipCounter *int) error {
		if arch.Format != "zip" || s.AttachmentsDir == "" || len(arch.ZipAttachments) == 0 || len(atts) == 0 || targetID <= 0 {
			return nil
		}
		if err := os.MkdirAll(s.AttachmentsDir, 0o750); err != nil {
			return fmt.Errorf("Impossibile inizializzare directory allegati")
		}
		maxAttBytes := s.maxImportAttachmentBytes()

		var curCount int
		_ = tx.QueryRow(fmt.Sprintf(`SELECT COUNT(*) FROM %s WHERE %s = ?`, table, fkCol), targetID).Scan(&curCount)

		existingAtts := map[string]struct{}{}
		if curCount > 0 {
			if rows, err := tx.Query(fmt.Sprintf(`SELECT LOWER(orig_name), size_bytes FROM %s WHERE %s = ?`, table, fkCol), targetID); err == nil {
				for rows.Next() {
					var on string
					var sz int64
					if rows.Scan(&on, &sz) == nil {
						existingAtts[fmt.Sprintf("%s|%d", on, sz)] = struct{}{}
					}
				}
				rows.Close()
			}
		}

		for _, att := range atts {
			if att.BundlePath == "" {
				*skipCounter++
				continue
			}
			cleanBP, ok := cleanZipBundlePath(att.BundlePath)
			if !ok {
				*skipCounter++
				continue
			}
			zf, found := arch.ZipAttachments[cleanBP]
			if !found {
				*skipCounter++
				continue
			}
			if curCount >= maxAttachmentsPerNoteImport || totalExtractedCount >= maxMigrationAttachmentCount {
				*skipCounter++
				continue
			}

			rc, err := zf.Open()
			if err != nil {
				*skipCounter++
				continue
			}
			data, readErr := io.ReadAll(io.LimitReader(rc, maxAttBytes+1))
			_ = rc.Close()
			if readErr != nil || len(data) == 0 || int64(len(data)) > maxAttBytes {
				*skipCounter++
				continue
			}
			if totalExtractedBytes+int64(len(data)) > maxMigrationTotalAttBytes {
				*skipCounter++
				continue
			}

			mimeType, ext, allowed := detectImportAllowedMime(data)
			if !allowed {
				*skipCounter++
				continue
			}

			origName := sanitizeImportOrigName(att.OrigName, ext)
			attKey := fmt.Sprintf("%s|%d", strings.ToLower(origName), len(data))
			if _, dup := existingAtts[attKey]; dup {
				*skipCounter++
				continue
			}

			randBuf := make([]byte, 12)
			if _, err := rand.Read(randBuf); err != nil {
				return fmt.Errorf("Errore generazione ID allegato")
			}
			storedName := fmt.Sprintf("%s%d_%s%s", filePrefix, targetID, hex.EncodeToString(randBuf), ext)
			finalPath := filepath.Join(s.AttachmentsDir, storedName)
			tmpPath := finalPath + ".tmp"

			if err := os.WriteFile(tmpPath, data, 0o640); err != nil {
				return fmt.Errorf("Errore scrittura file allegato")
			}
			if err := os.Rename(tmpPath, finalPath); err != nil {
				_ = os.Remove(tmpPath)
				return fmt.Errorf("Errore salvataggio file allegato")
			}
			writtenFiles = append(writtenFiles, finalPath)

			createdAt := nonEmptyOr(att.CreatedAt, now)
			if _, err := tx.Exec(fmt.Sprintf(`
				INSERT INTO %s (%s, user_id, orig_name, stored_name, mime_type, size_bytes, created_at)
				VALUES (?, ?, ?, ?, ?, ?, ?)`, table, fkCol),
				targetID, u.ID, origName, storedName, mimeType, int64(len(data)), createdAt,
			); err != nil {
				return fmt.Errorf("Errore salvataggio metadati allegato")
			}

			existingAtts[attKey] = struct{}{}
			curCount++
			totalExtractedCount++
			totalExtractedBytes += int64(len(data))
			*impCounter++
		}
		return nil
	}

	for _, nt := range p.Notes {
		if err := restoreAttachments("note_attachments", "note_id", "n", noteIDMap[nt.ID], nt.Attachments, &imported.NoteAttachments, &skipped.NoteAttachments); err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}

	// 6. Certs & Currency (+ bundled Cert Attachments)
	existingCerts := map[string]int64{}
	if mode == "merge" {
		if rows, err := tx.Query(`
			SELECT id, UPPER(category), LOWER(name), LOWER(cert_number), expiry_date
			FROM user_certs WHERE user_id = ?`, u.ID); err == nil {
			for rows.Next() {
				var id int64
				var cat, name, num, exp string
				if rows.Scan(&id, &cat, &name, &num, &exp) == nil {
					existingCerts[certKey(cat, name, num, exp)] = id
				}
			}
			rows.Close()
		}
	}
	for _, c := range p.Certs {
		name := strings.TrimSpace(c.Name)
		exp := strings.TrimSpace(c.ExpiryDate)
		if name == "" || exp == "" {
			continue
		}
		cat := strings.ToUpper(strings.TrimSpace(c.Category))
		if cat == "" {
			cat = "TRAINING"
		}
		k := certKey(cat, name, c.CertNumber, exp)
		var targetCertID int64
		if existID, dup := existingCerts[k]; dup {
			skipped.Certs++
			targetCertID = existID
		} else {
			warnDays := c.WarnDays
			if warnDays <= 0 {
				warnDays = 60
			}
			createdAt := nonEmptyOr(c.CreatedAt, now)
			updatedAt := nonEmptyOr(c.UpdatedAt, createdAt)
			res, err := tx.Exec(`
				INSERT INTO user_certs (
					user_id, category, name, cert_number, issuer, issue_date, expiry_date, warn_days, notes,
					created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				u.ID, cat, name, strings.TrimSpace(c.CertNumber), strings.TrimSpace(c.Issuer),
				strings.TrimSpace(c.IssueDate), exp, warnDays, strings.TrimSpace(c.Notes),
				createdAt, updatedAt,
			)
			if err != nil {
				writeJSONError(w, http.StatusInternalServerError, "Errore importazione certificati")
				return
			}
			targetCertID, _ = res.LastInsertId()
			existingCerts[k] = targetCertID
			imported.Certs++
		}
		if err := restoreAttachments("cert_attachments", "cert_id", "c", targetCertID, c.Attachments, &imported.CertAttachments, &skipped.CertAttachments); err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}

	// 7. Tooling (always imported as personal org_id = NULL) + bundled Tool Attachments
	existingTools := map[string]int64{}
	if mode == "merge" {
		if rows, err := tx.Query(`
			SELECT id, UPPER(category), LOWER(name), LOWER(serial_number), LOWER(tool_id)
			FROM user_tools WHERE user_id = ? AND org_id IS NULL`, u.ID); err == nil {
			for rows.Next() {
				var id int64
				var cat, name, sn, tid string
				if rows.Scan(&id, &cat, &name, &sn, &tid) == nil {
					existingTools[toolKey(cat, name, sn, tid)] = id
				}
			}
			rows.Close()
		}
	}
	for _, tl := range p.Tooling {
		name := strings.TrimSpace(tl.Name)
		calDue := strings.TrimSpace(tl.CalDue)
		if name == "" || calDue == "" {
			continue
		}
		cat := strings.ToUpper(strings.TrimSpace(tl.Category))
		if cat == "" {
			cat = "TORQUE"
		}
		k := toolKey(cat, name, tl.SerialNumber, tl.ToolID)
		var targetToolID int64
		if existID, dup := existingTools[k]; dup {
			skipped.Tooling++
			targetToolID = existID
		} else {
			warnDays := tl.WarnDays
			if warnDays <= 0 {
				warnDays = 30
			}
			createdAt := nonEmptyOr(tl.CreatedAt, now)
			updatedAt := nonEmptyOr(tl.UpdatedAt, createdAt)
			res, err := tx.Exec(`
				INSERT INTO user_tools (
					user_id, org_id, category, name, part_number, serial_number, tool_id, measure_range,
					cal_date, cal_due, warn_days, location, notes, created_at, updated_at
				) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				u.ID, cat, name, strings.TrimSpace(tl.PartNumber), strings.TrimSpace(tl.SerialNumber),
				strings.TrimSpace(tl.ToolID), strings.TrimSpace(tl.MeasureRange), strings.TrimSpace(tl.CalDate),
				calDue, warnDays, strings.TrimSpace(tl.Location), strings.TrimSpace(tl.Notes),
				createdAt, updatedAt,
			)
			if err != nil {
				writeJSONError(w, http.StatusInternalServerError, "Errore importazione tooling")
				return
			}
			targetToolID, _ = res.LastInsertId()
			existingTools[k] = targetToolID
			imported.Tooling++
		}
		if err := restoreAttachments("tool_attachments", "tool_id", "t", targetToolID, tl.Attachments, &imported.ToolAttachments, &skipped.ToolAttachments); err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}

	// 8. Roster shift types
	shiftCodeToID := map[string]int64{}
	if mode == "merge" {
		if rows, err := tx.Query(`SELECT id, UPPER(code) FROM user_shift_types WHERE user_id = ?`, u.ID); err == nil {
			for rows.Next() {
				var id int64
				var code string
				if rows.Scan(&id, &code) == nil {
					shiftCodeToID[code] = id
				}
			}
			rows.Close()
		}
	}
	for _, st := range p.Roster.ShiftTypes {
		code := strings.ToUpper(strings.TrimSpace(st.Code))
		name := strings.TrimSpace(st.Name)
		if code == "" || name == "" {
			continue
		}
		if _, exists := shiftCodeToID[code]; exists {
			skipped.RosterShiftTypes++
			continue
		}
		cat := strings.ToUpper(strings.TrimSpace(st.Category))
		if cat == "" {
			cat = "WORK"
		}
		color := strings.TrimSpace(st.Color)
		if color == "" {
			color = "#38C5DC"
		}
		res, err := tx.Exec(`
			INSERT OR IGNORE INTO user_shift_types (
				user_id, code, name, category, color, start_time, end_time, hours, hourly_rate, sort_order, created_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			u.ID, code, name, cat, color, strings.TrimSpace(st.StartTime), strings.TrimSpace(st.EndTime),
			st.Hours, st.HourlyRate, st.SortOrder, now,
		)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore importazione tipi turno")
			return
		}
		if n, _ := res.RowsAffected(); n > 0 {
			id, _ := res.LastInsertId()
			shiftCodeToID[code] = id
			imported.RosterShiftTypes++
		} else {
			skipped.RosterShiftTypes++
		}
	}

	// 9. Roster days (multi-shift slot safe)
	existingDays := map[string]struct{}{}
	maxSlotByDate := map[string]int{}
	if mode == "merge" {
		if rows, err := tx.Query(`
			SELECT shift_date, slot, UPPER(shift_code), start_time, end_time, hours
			FROM user_roster_days WHERE user_id = ?`, u.ID); err == nil {
			for rows.Next() {
				var dt, sc, st, et string
				var slot int
				var hrs float64
				if rows.Scan(&dt, &slot, &sc, &st, &et, &hrs) == nil {
					existingDays[rosterDayKey(dt, sc, st, et, hrs)] = struct{}{}
					if cur, ok := maxSlotByDate[dt]; !ok || slot > cur {
						maxSlotByDate[dt] = slot
					}
				}
			}
			rows.Close()
		}
	}
	for _, d := range p.Roster.Days {
		dt := strings.TrimSpace(d.ShiftDate)
		sc := strings.ToUpper(strings.TrimSpace(d.ShiftCode))
		if dt == "" || sc == "" {
			continue
		}
		k := rosterDayKey(dt, sc, d.StartTime, d.EndTime, d.Hours)
		if _, dup := existingDays[k]; dup {
			skipped.RosterDays++
			continue
		}

		slot := 0
		if cur, ok := maxSlotByDate[dt]; ok {
			slot = cur + 1
		}
		maxSlotByDate[dt] = slot

		var stIDArg any = nil
		if sid, ok := shiftCodeToID[sc]; ok && sid > 0 {
			stIDArg = sid
		}
		cat := strings.ToUpper(strings.TrimSpace(d.Category))
		if cat == "" {
			cat = "WORK"
		}
		color := strings.TrimSpace(d.Color)
		if color == "" {
			color = "#38C5DC"
		}
		updatedAt := nonEmptyOr(d.UpdatedAt, now)

		if _, err := tx.Exec(`
			INSERT INTO user_roster_days (
				user_id, shift_date, slot, shift_type_id, shift_code, shift_name, category, color,
				start_time, end_time, hours, overtime_hours, hourly_rate, notes, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			u.ID, dt, slot, stIDArg, sc, strings.TrimSpace(d.ShiftName), cat, color,
			strings.TrimSpace(d.StartTime), strings.TrimSpace(d.EndTime), d.Hours,
			d.OvertimeHours, d.HourlyRate, strings.TrimSpace(d.Notes), updatedAt,
		); err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore importazione calendario roster")
			return
		}
		existingDays[k] = struct{}{}
		imported.RosterDays++
	}

	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio migrazione")
		return
	}
	committed = true

	if mode == "replace" && s.OnUserDeleted != nil {
		go s.OnUserDeleted()
	}

	freshUser, _ := s.GetUserBySession(r)
	writeJSON(w, http.StatusOK, map[string]any{
		"status":   "imported",
		"mode":     mode,
		"format":   arch.Format,
		"imported": imported,
		"skipped":  skipped,
		"user":     freshUser,
	})
}

func nonEmptyOr(v, fallback string) string {
	s := strings.TrimSpace(v)
	if s != "" {
		return s
	}
	return fallback
}

func lbKey(date, reg, ata, wo, detail string) string {
	return fmt.Sprintf("%s|%s|%s|%s|%s",
		strings.TrimSpace(date),
		strings.ToLower(strings.TrimSpace(reg)),
		strings.ToLower(strings.TrimSpace(ata)),
		strings.ToLower(strings.TrimSpace(wo)),
		strings.ToLower(strings.TrimSpace(detail)),
	)
}

func noteKey(kind, title, ref string) string {
	return fmt.Sprintf("%s|%s|%s",
		strings.ToUpper(strings.TrimSpace(kind)),
		strings.ToLower(strings.TrimSpace(title)),
		strings.ToLower(strings.TrimSpace(ref)),
	)
}

func certKey(cat, name, num, exp string) string {
	return fmt.Sprintf("%s|%s|%s|%s",
		strings.ToUpper(strings.TrimSpace(cat)),
		strings.ToLower(strings.TrimSpace(name)),
		strings.ToLower(strings.TrimSpace(num)),
		strings.TrimSpace(exp),
	)
}

func toolKey(cat, name, sn, tid string) string {
	return fmt.Sprintf("%s|%s|%s|%s",
		strings.ToUpper(strings.TrimSpace(cat)),
		strings.ToLower(strings.TrimSpace(name)),
		strings.ToLower(strings.TrimSpace(sn)),
		strings.ToLower(strings.TrimSpace(tid)),
	)
}

func rosterDayKey(dt, sc, st, et string, hrs float64) string {
	return fmt.Sprintf("%s|%s|%s|%s|%.2f",
		strings.TrimSpace(dt),
		strings.ToUpper(strings.TrimSpace(sc)),
		strings.TrimSpace(st),
		strings.TrimSpace(et),
		hrs,
	)
}
