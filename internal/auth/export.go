package auth

import (
	"archive/zip"
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode"
)

type personalExportPayload struct {
	Schema        string                `json:"schema"`
	App           string                `json:"app"`
	AppVersion    string                `json:"app_version,omitempty"`
	ExportedAtUTC string                `json:"exported_at_utc"`
	IncludeShared bool                  `json:"include_shared"`
	Counts        personalExportCounts  `json:"counts"`
	Profile       personalExportProfile `json:"profile"`
	Organizations []exportOrg           `json:"organizations"`
	Logbook       exportLogbookBlock    `json:"logbook"`
	Notes         []exportNote          `json:"notes"`
	Certs         []exportCert          `json:"certs"`
	Tooling       []exportTool          `json:"tooling"`
	Roster        exportRosterBlock     `json:"roster"`
}

type personalExportCounts struct {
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
	Organizations    int `json:"organizations"`
}

type personalExportProfile struct {
	Username        string `json:"username"`
	FullName        string `json:"full_name"`
	LicenceNumber   string `json:"licence_number"`
	DefaultCategory string `json:"default_category"`
	DefaultAircraft string `json:"default_aircraft"`
	DefaultJobType  string `json:"default_job_type"`
	Organization    string `json:"organization"`
	CreatedAt       string `json:"created_at"`
}

type exportOrg struct {
	ID          int64  `json:"id"`
	Name        string `json:"name"`
	Code        string `json:"code"`
	Description string `json:"description"`
	Role        string `json:"role"`
	JoinedAt    string `json:"joined_at"`
}

type exportLogbookBlock struct {
	Entries   []exportLogbookEntry `json:"entries"`
	Aircraft  []exportAircraft     `json:"aircraft"`
	Assessors []exportAssessor     `json:"assessors"`
}

type exportLogbookEntry struct {
	ID           int64   `json:"id"`
	Date         string  `json:"date"`
	AircraftType string  `json:"aircraft_type"`
	RegMarks     string  `json:"reg_marks"`
	TaskDetail   string  `json:"task_detail"`
	Category     string  `json:"category"`
	JobType      string  `json:"job_type"`
	ATA          string  `json:"ata"`
	WorkOrder    string  `json:"work_order"`
	Duration     float64 `json:"duration"`
	VerifiedBy   string  `json:"verified_by"`
	TaskType     string  `json:"task_type"`
	Privilege    string  `json:"privilege"`
	Station      string  `json:"station"`
	Notes        string  `json:"notes"`
	CreatedAt    string  `json:"created_at"`
	UpdatedAt    string  `json:"updated_at"`
}

type exportAircraft struct {
	ID            int64  `json:"id"`
	Label         string `json:"label"`
	AircraftModel string `json:"aircraft_model"`
	EngineType    string `json:"engine_type"`
	CreatedAt     string `json:"created_at"`
}

type exportAssessor struct {
	ID         int64  `json:"id"`
	Label      string `json:"label"`
	FullName   string `json:"full_name"`
	AuthNumber string `json:"auth_number"`
	CreatedAt  string `json:"created_at"`
}

type exportNoteAttachment struct {
	ID         int64  `json:"id"`
	OrigName   string `json:"orig_name"`
	MimeType   string `json:"mime_type"`
	SizeBytes  int64  `json:"size_bytes"`
	BundlePath string `json:"bundle_path,omitempty"`
	CreatedAt  string `json:"created_at"`
}

type exportNote struct {
	ID            int64                  `json:"id"`
	Scope         string                 `json:"scope"` // "personal" | "shared"
	OrgCode       string                 `json:"org_code,omitempty"`
	OrgName       string                 `json:"org_name,omitempty"`
	Author        string                 `json:"author,omitempty"`
	Kind          string                 `json:"kind"`
	Title         string                 `json:"title"`
	Body          string                 `json:"body"`
	AircraftType  string                 `json:"aircraft_type"`
	RegMarks      string                 `json:"reg_marks"`
	ATA           string                 `json:"ata"`
	ReferenceCode string                 `json:"reference_code"`
	Pinned        bool                   `json:"pinned"`
	Attachments   []exportNoteAttachment `json:"attachments,omitempty"`
	CreatedAt     string                 `json:"created_at"`
	UpdatedAt     string                 `json:"updated_at"`
}

type exportCert struct {
	ID          int64                  `json:"id"`
	Category    string                 `json:"category"`
	Name        string                 `json:"name"`
	CertNumber  string                 `json:"cert_number"`
	Issuer      string                 `json:"issuer"`
	IssueDate   string                 `json:"issue_date"`
	ExpiryDate  string                 `json:"expiry_date"`
	WarnDays    int                    `json:"warn_days"`
	Notes       string                 `json:"notes"`
	Attachments []exportNoteAttachment `json:"attachments,omitempty"`
	CreatedAt   string                 `json:"created_at"`
	UpdatedAt   string                 `json:"updated_at"`
}

type exportTool struct {
	ID           int64                  `json:"id"`
	Scope        string                 `json:"scope"` // "personal" | "shared"
	OrgCode      string                 `json:"org_code,omitempty"`
	OrgName      string                 `json:"org_name,omitempty"`
	Author       string                 `json:"author,omitempty"`
	Category     string                 `json:"category"`
	Name         string                 `json:"name"`
	PartNumber   string                 `json:"part_number"`
	SerialNumber string                 `json:"serial_number"`
	ToolID       string                 `json:"tool_id"`
	MeasureRange string                 `json:"measure_range"`
	CalDate      string                 `json:"cal_date"`
	CalDue       string                 `json:"cal_due"`
	WarnDays     int                    `json:"warn_days"`
	Location     string                 `json:"location"`
	Notes        string                 `json:"notes"`
	Attachments  []exportNoteAttachment `json:"attachments,omitempty"`
	CreatedAt    string                 `json:"created_at"`
	UpdatedAt    string                 `json:"updated_at"`
}

type exportRosterBlock struct {
	ShiftTypes []exportShiftType `json:"shift_types"`
	Days       []exportRosterDay `json:"days"`
}

type exportShiftType struct {
	ID         int64   `json:"id"`
	Code       string  `json:"code"`
	Name       string  `json:"name"`
	Category   string  `json:"category"`
	Color      string  `json:"color"`
	StartTime  string  `json:"start_time"`
	EndTime    string  `json:"end_time"`
	Hours      float64 `json:"hours"`
	HourlyRate float64 `json:"hourly_rate"`
	SortOrder  int     `json:"sort_order"`
}

type exportRosterDay struct {
	ID            int64   `json:"id"`
	ShiftDate     string  `json:"shift_date"`
	Slot          int     `json:"slot"`
	ShiftCode     string  `json:"shift_code"`
	ShiftName     string  `json:"shift_name"`
	Category      string  `json:"category"`
	Color         string  `json:"color"`
	StartTime     string  `json:"start_time"`
	EndTime       string  `json:"end_time"`
	Hours         float64 `json:"hours"`
	OvertimeHours float64 `json:"overtime_hours"`
	HourlyRate    float64 `json:"hourly_rate"`
	Notes         string  `json:"notes"`
	UpdatedAt     string  `json:"updated_at"`
}

type bundledAttachmentFile struct {
	BundlePath string
	DiskPath   string
}

var safeFileTokenRe = regexp.MustCompile(`[^a-zA-Z0-9_-]+`)

func sanitizeBundleFilePart(raw string) string {
	s := filepath.Base(strings.ReplaceAll(raw, "\\", "/"))
	var b strings.Builder
	for _, r := range s {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '.' || r == '-' || r == '_' {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	out := strings.Trim(b.String(), "._")
	if out == "" {
		return "file"
	}
	if len(out) > 64 {
		ext := filepath.Ext(out)
		if len(ext) > 10 {
			ext = ""
		}
		out = out[:64-len(ext)] + ext
	}
	return out
}

func (s *Service) buildPersonalExport(u *User, includeShared bool, withBundlePaths bool) (personalExportPayload, []bundledAttachmentFile, error) {
	payload := personalExportPayload{
		Schema:        "avledger.personal-export.v1",
		App:           "AVLedger",
		AppVersion:    s.AppVersion,
		ExportedAtUTC: time.Now().UTC().Format(time.RFC3339),
		IncludeShared: includeShared,
		Profile: personalExportProfile{
			Username:        u.Username,
			FullName:        u.FullName,
			LicenceNumber:   u.LicenceNumber,
			DefaultCategory: u.DefaultCategory,
			DefaultAircraft: u.DefaultAircraft,
			DefaultJobType:  u.DefaultJobType,
			Organization:    u.Organization,
			CreatedAt:       u.CreatedAt,
		},
		Organizations: []exportOrg{},
		Logbook: exportLogbookBlock{
			Entries:   []exportLogbookEntry{},
			Aircraft:  []exportAircraft{},
			Assessors: []exportAssessor{},
		},
		Notes:   []exportNote{},
		Certs:   []exportCert{},
		Tooling: []exportTool{},
		Roster: exportRosterBlock{
			ShiftTypes: []exportShiftType{},
			Days:       []exportRosterDay{},
		},
	}

	// 1. Organizations (membership only — never expose invite_code)
	if rows, err := s.DB.Query(`
		SELECT o.id, o.name, o.code, o.description, m.role, m.joined_at
		FROM organization_members m
		JOIN organizations o ON o.id = m.org_id
		WHERE m.user_id = ?
		ORDER BY o.name ASC`, u.ID); err != nil {
		return payload, nil, fmt.Errorf("errore export organizzazioni: %w", err)
	} else {
		for rows.Next() {
			var it exportOrg
			if err := rows.Scan(&it.ID, &it.Name, &it.Code, &it.Description, &it.Role, &it.JoinedAt); err == nil {
				payload.Organizations = append(payload.Organizations, it)
			}
		}
		rows.Close()
	}

	// 2. Logbook entries
	if rows, err := s.DB.Query(`
		SELECT id, entry_date, aircraft_type, reg_marks, task_detail, category, job_type,
		       ata, work_order, duration, verified_by, task_type, privilege, station, notes,
		       created_at, updated_at
		FROM logbook_entries
		WHERE user_id = ?
		ORDER BY entry_date ASC, id ASC`, u.ID); err != nil {
		return payload, nil, fmt.Errorf("errore export logbook: %w", err)
	} else {
		for rows.Next() {
			var e exportLogbookEntry
			if err := rows.Scan(
				&e.ID, &e.Date, &e.AircraftType, &e.RegMarks, &e.TaskDetail, &e.Category, &e.JobType,
				&e.ATA, &e.WorkOrder, &e.Duration, &e.VerifiedBy, &e.TaskType, &e.Privilege, &e.Station, &e.Notes,
				&e.CreatedAt, &e.UpdatedAt,
			); err == nil {
				payload.Logbook.Entries = append(payload.Logbook.Entries, e)
			}
		}
		rows.Close()
	}

	// 3. Saved Aircraft Fleet
	if rows, err := s.DB.Query(`
		SELECT id, label, aircraft_model, engine_type, created_at
		FROM user_aircraft
		WHERE user_id = ?
		ORDER BY label ASC`, u.ID); err != nil {
		return payload, nil, fmt.Errorf("errore export aeromobili: %w", err)
	} else {
		for rows.Next() {
			var a exportAircraft
			if err := rows.Scan(&a.ID, &a.Label, &a.AircraftModel, &a.EngineType, &a.CreatedAt); err == nil {
				payload.Logbook.Aircraft = append(payload.Logbook.Aircraft, a)
			}
		}
		rows.Close()
	}

	// 4. Saved Assessors
	if rows, err := s.DB.Query(`
		SELECT id, label, full_name, auth_number, created_at
		FROM user_assessors
		WHERE user_id = ?
		ORDER BY label ASC`, u.ID); err != nil {
		return payload, nil, fmt.Errorf("errore export assessors: %w", err)
	} else {
		for rows.Next() {
			var as exportAssessor
			if err := rows.Scan(&as.ID, &as.Label, &as.FullName, &as.AuthNumber, &as.CreatedAt); err == nil {
				payload.Logbook.Assessors = append(payload.Logbook.Assessors, as)
			}
		}
		rows.Close()
	}

	// 5. Notes & Ref (personal + user's own contributions; optionally all org-shared notes)
	notesWhere := "n.user_id = ?"
	notesArgs := []any{u.ID}
	if includeShared {
		notesWhere = "(n.user_id = ? OR n.org_id IN (SELECT org_id FROM organization_members WHERE user_id = ?))"
		notesArgs = append(notesArgs, u.ID)
	}
	noteIDs := []int64{}
	if rows, err := s.DB.Query(`
		SELECT n.id, n.org_id, COALESCE(o.code, ''), COALESCE(o.name, ''),
		       COALESCE(NULLIF(au.full_name, ''), au.username, ''),
		       n.kind, n.title, n.body, n.aircraft_type, n.reg_marks, n.ata, n.reference_code,
		       n.pinned, n.created_at, n.updated_at
		FROM user_notes n
		LEFT JOIN organizations o ON o.id = n.org_id
		LEFT JOIN users au ON au.id = n.user_id
		WHERE `+notesWhere+`
		ORDER BY n.pinned DESC, n.updated_at DESC, n.id DESC`, notesArgs...); err != nil {
		return payload, nil, fmt.Errorf("errore export note: %w", err)
	} else {
		for rows.Next() {
			var nt exportNote
			var orgID sql.NullInt64
			var pinnedInt int
			if err := rows.Scan(
				&nt.ID, &orgID, &nt.OrgCode, &nt.OrgName, &nt.Author,
				&nt.Kind, &nt.Title, &nt.Body, &nt.AircraftType, &nt.RegMarks, &nt.ATA, &nt.ReferenceCode,
				&pinnedInt, &nt.CreatedAt, &nt.UpdatedAt,
			); err == nil {
				nt.Pinned = pinnedInt != 0
				if orgID.Valid && orgID.Int64 > 0 {
					nt.Scope = "shared"
				} else {
					nt.Scope = "personal"
					nt.Author = ""
				}
				payload.Notes = append(payload.Notes, nt)
				noteIDs = append(noteIDs, nt.ID)
			}
		}
		rows.Close()
	}

	// 5b. Note Attachments metadata (+ binary file map for ZIP bundle)
	var bundledFiles []bundledAttachmentFile
	totalAtts := 0
	if len(noteIDs) > 0 {
		placeholders := make([]string, len(noteIDs))
		attArgs := make([]any, len(noteIDs))
		for i, id := range noteIDs {
			placeholders[i] = "?"
			attArgs[i] = id
		}
		attQuery := fmt.Sprintf(`
			SELECT id, note_id, orig_name, stored_name, mime_type, size_bytes, created_at
			FROM note_attachments
			WHERE note_id IN (%s)
			ORDER BY id ASC`, strings.Join(placeholders, ","))
		if rows, err := s.DB.Query(attQuery, attArgs...); err == nil {
			byNote := map[int64][]exportNoteAttachment{}
			for rows.Next() {
				var a exportNoteAttachment
				var noteID int64
				var storedName string
				if rows.Scan(&a.ID, &noteID, &a.OrigName, &storedName, &a.MimeType, &a.SizeBytes, &a.CreatedAt) == nil {
					if withBundlePaths && s.AttachmentsDir != "" && storedName != "" && filepath.Base(storedName) == storedName {
						diskPath := filepath.Join(s.AttachmentsDir, storedName)
						if st, err := os.Stat(diskPath); err == nil && !st.IsDir() {
							a.BundlePath = fmt.Sprintf("attachments/%d_%s", a.ID, sanitizeBundleFilePart(a.OrigName))
							bundledFiles = append(bundledFiles, bundledAttachmentFile{
								BundlePath: a.BundlePath,
								DiskPath:   diskPath,
							})
						}
					}
					byNote[noteID] = append(byNote[noteID], a)
					totalAtts++
				}
			}
			rows.Close()
			for i := range payload.Notes {
				if list, ok := byNote[payload.Notes[i].ID]; ok {
					payload.Notes[i].Attachments = list
				}
			}
		}
	}

	// 6. Certs & Currency
	certIDs := []int64{}
	if rows, err := s.DB.Query(`
		SELECT id, category, name, cert_number, issuer, issue_date, expiry_date, warn_days, notes,
		       created_at, updated_at
		FROM user_certs
		WHERE user_id = ?
		ORDER BY expiry_date ASC, id ASC`, u.ID); err != nil {
		return payload, nil, fmt.Errorf("errore export certificati: %w", err)
	} else {
		for rows.Next() {
			var c exportCert
			if err := rows.Scan(
				&c.ID, &c.Category, &c.Name, &c.CertNumber, &c.Issuer,
				&c.IssueDate, &c.ExpiryDate, &c.WarnDays, &c.Notes,
				&c.CreatedAt, &c.UpdatedAt,
			); err == nil {
				payload.Certs = append(payload.Certs, c)
				certIDs = append(certIDs, c.ID)
			}
		}
		rows.Close()
	}

	// 6b. Cert Attachments metadata (+ binary file map for ZIP bundle)
	totalCertAtts := 0
	if len(certIDs) > 0 {
		placeholders := make([]string, len(certIDs))
		attArgs := make([]any, len(certIDs))
		for i, id := range certIDs {
			placeholders[i] = "?"
			attArgs[i] = id
		}
		attQuery := fmt.Sprintf(`
			SELECT id, cert_id, orig_name, stored_name, mime_type, size_bytes, created_at
			FROM cert_attachments
			WHERE cert_id IN (%s)
			ORDER BY id ASC`, strings.Join(placeholders, ","))
		if rows, err := s.DB.Query(attQuery, attArgs...); err == nil {
			byCert := map[int64][]exportNoteAttachment{}
			for rows.Next() {
				var a exportNoteAttachment
				var certID int64
				var storedName string
				if rows.Scan(&a.ID, &certID, &a.OrigName, &storedName, &a.MimeType, &a.SizeBytes, &a.CreatedAt) == nil {
					if withBundlePaths && s.AttachmentsDir != "" && storedName != "" && filepath.Base(storedName) == storedName {
						diskPath := filepath.Join(s.AttachmentsDir, storedName)
						if st, err := os.Stat(diskPath); err == nil && !st.IsDir() {
							a.BundlePath = fmt.Sprintf("attachments/cert_%d_%s", a.ID, sanitizeBundleFilePart(a.OrigName))
							bundledFiles = append(bundledFiles, bundledAttachmentFile{
								BundlePath: a.BundlePath,
								DiskPath:   diskPath,
							})
						}
					}
					byCert[certID] = append(byCert[certID], a)
					totalCertAtts++
				}
			}
			rows.Close()
			for i := range payload.Certs {
				if list, ok := byCert[payload.Certs[i].ID]; ok {
					payload.Certs[i].Attachments = list
				}
			}
		}
	}

	// 7. Tooling (personal + user's own contributions; optionally all org-shared tools)
	toolsWhere := "t.user_id = ?"
	toolsArgs := []any{u.ID}
	if includeShared {
		toolsWhere = "(t.user_id = ? OR t.org_id IN (SELECT org_id FROM organization_members WHERE user_id = ?))"
		toolsArgs = append(toolsArgs, u.ID)
	}
	toolIDs := []int64{}
	if rows, err := s.DB.Query(`
		SELECT t.id, t.org_id, COALESCE(o.code, ''), COALESCE(o.name, ''),
		       COALESCE(NULLIF(au.full_name, ''), au.username, ''),
		       t.category, t.name, t.part_number, t.serial_number, t.tool_id, t.measure_range,
		       t.cal_date, t.cal_due, t.warn_days, t.location, t.notes, t.created_at, t.updated_at
		FROM user_tools t
		LEFT JOIN organizations o ON o.id = t.org_id
		LEFT JOIN users au ON au.id = t.user_id
		WHERE `+toolsWhere+`
		ORDER BY t.cal_due ASC, t.id ASC`, toolsArgs...); err != nil {
		return payload, nil, fmt.Errorf("errore export tooling: %w", err)
	} else {
		for rows.Next() {
			var tl exportTool
			var orgID sql.NullInt64
			if err := rows.Scan(
				&tl.ID, &orgID, &tl.OrgCode, &tl.OrgName, &tl.Author,
				&tl.Category, &tl.Name, &tl.PartNumber, &tl.SerialNumber, &tl.ToolID, &tl.MeasureRange,
				&tl.CalDate, &tl.CalDue, &tl.WarnDays, &tl.Location, &tl.Notes, &tl.CreatedAt, &tl.UpdatedAt,
			); err == nil {
				if orgID.Valid && orgID.Int64 > 0 {
					tl.Scope = "shared"
				} else {
					tl.Scope = "personal"
					tl.Author = ""
				}
				payload.Tooling = append(payload.Tooling, tl)
				toolIDs = append(toolIDs, tl.ID)
			}
		}
		rows.Close()
	}

	// 7b. Tool Attachments metadata (+ binary file map for ZIP bundle)
	totalToolAtts := 0
	if len(toolIDs) > 0 {
		placeholders := make([]string, len(toolIDs))
		attArgs := make([]any, len(toolIDs))
		for i, id := range toolIDs {
			placeholders[i] = "?"
			attArgs[i] = id
		}
		attQuery := fmt.Sprintf(`
			SELECT id, tool_id, orig_name, stored_name, mime_type, size_bytes, created_at
			FROM tool_attachments
			WHERE tool_id IN (%s)
			ORDER BY id ASC`, strings.Join(placeholders, ","))
		if rows, err := s.DB.Query(attQuery, attArgs...); err == nil {
			byTool := map[int64][]exportNoteAttachment{}
			for rows.Next() {
				var a exportNoteAttachment
				var toolID int64
				var storedName string
				if rows.Scan(&a.ID, &toolID, &a.OrigName, &storedName, &a.MimeType, &a.SizeBytes, &a.CreatedAt) == nil {
					if withBundlePaths && s.AttachmentsDir != "" && storedName != "" && filepath.Base(storedName) == storedName {
						diskPath := filepath.Join(s.AttachmentsDir, storedName)
						if st, err := os.Stat(diskPath); err == nil && !st.IsDir() {
							a.BundlePath = fmt.Sprintf("attachments/tool_%d_%s", a.ID, sanitizeBundleFilePart(a.OrigName))
							bundledFiles = append(bundledFiles, bundledAttachmentFile{
								BundlePath: a.BundlePath,
								DiskPath:   diskPath,
							})
						}
					}
					byTool[toolID] = append(byTool[toolID], a)
					totalToolAtts++
				}
			}
			rows.Close()
			for i := range payload.Tooling {
				if list, ok := byTool[payload.Tooling[i].ID]; ok {
					payload.Tooling[i].Attachments = list
				}
			}
		}
	}

	// 8. Roster shift types & scheduled days
	if rows, err := s.DB.Query(`
		SELECT id, code, name, category, color, start_time, end_time, hours, hourly_rate, sort_order
		FROM user_shift_types
		WHERE user_id = ?
		ORDER BY sort_order ASC, id ASC`, u.ID); err != nil {
		return payload, nil, fmt.Errorf("errore export tipi turno: %w", err)
	} else {
		for rows.Next() {
			var st exportShiftType
			if err := rows.Scan(
				&st.ID, &st.Code, &st.Name, &st.Category, &st.Color,
				&st.StartTime, &st.EndTime, &st.Hours, &st.HourlyRate, &st.SortOrder,
			); err == nil {
				payload.Roster.ShiftTypes = append(payload.Roster.ShiftTypes, st)
			}
		}
		rows.Close()
	}

	if rows, err := s.DB.Query(`
		SELECT id, shift_date, slot, shift_code, shift_name, category, color,
		       start_time, end_time, hours, overtime_hours, hourly_rate, notes, updated_at
		FROM user_roster_days
		WHERE user_id = ?
		ORDER BY shift_date ASC, slot ASC, id ASC`, u.ID); err != nil {
		return payload, nil, fmt.Errorf("errore export calendario roster: %w", err)
	} else {
		for rows.Next() {
			var d exportRosterDay
			if err := rows.Scan(
				&d.ID, &d.ShiftDate, &d.Slot, &d.ShiftCode, &d.ShiftName, &d.Category, &d.Color,
				&d.StartTime, &d.EndTime, &d.Hours, &d.OvertimeHours, &d.HourlyRate, &d.Notes, &d.UpdatedAt,
			); err == nil {
				payload.Roster.Days = append(payload.Roster.Days, d)
			}
		}
		rows.Close()
	}

	payload.Counts = personalExportCounts{
		LogbookEntries:   len(payload.Logbook.Entries),
		Aircraft:         len(payload.Logbook.Aircraft),
		Assessors:        len(payload.Logbook.Assessors),
		Notes:            len(payload.Notes),
		NoteAttachments:  totalAtts,
		Certs:            len(payload.Certs),
		CertAttachments:  totalCertAtts,
		Tooling:          len(payload.Tooling),
		ToolAttachments:  totalToolAtts,
		RosterShiftTypes: len(payload.Roster.ShiftTypes),
		RosterDays:       len(payload.Roster.Days),
		Organizations:    len(payload.Organizations),
	}

	return payload, bundledFiles, nil
}

// handlePersonalExportJSON streams a complete, portable, human-readable JSON archive
// of all data belonging to the authenticated user (anti-lock-in).
// Pass ?include_shared=1 to also include Notes & Tooling shared within the user's organizations.
func (s *Service) handlePersonalExportJSON(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	q := r.URL.Query()
	includeShared := q.Get("include_shared") == "1" || strings.EqualFold(q.Get("include_shared"), "true")

	payload, _, err := s.buildPersonalExport(u, includeShared, false)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	out, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore serializzazione JSON")
		return
	}

	safeUser := safeFileTokenRe.ReplaceAllString(u.Username, "_")
	if safeUser == "" {
		safeUser = "user"
	}
	filename := fmt.Sprintf("AVLedger_Export_%s_%s.json", safeUser, time.Now().Format("2006-01-02"))

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(out)
}

// handlePersonalExportBundle streams a portable ZIP migration bundle containing
// avledger_export.json plus all binary photo/PDF note attachments.
func (s *Service) handlePersonalExportBundle(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	q := r.URL.Query()
	includeShared := q.Get("include_shared") == "1" || strings.EqualFold(q.Get("include_shared"), "true")

	payload, files, err := s.buildPersonalExport(u, includeShared, true)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	jsonBytes, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore serializzazione JSON")
		return
	}

	safeUser := safeFileTokenRe.ReplaceAllString(u.Username, "_")
	if safeUser == "" {
		safeUser = "user"
	}
	filename := fmt.Sprintf("AVLedger_Migration_%s_%s.zip", safeUser, time.Now().Format("2006-01-02"))

	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
	w.WriteHeader(http.StatusOK)

	zw := zip.NewWriter(w)
	defer zw.Close()

	// 1. Write avledger_export.json (Deflate compressed)
	jh := &zip.FileHeader{
		Name:     "avledger_export.json",
		Method:   zip.Deflate,
		Modified: time.Now(),
	}
	if jw, err := zw.CreateHeader(jh); err == nil {
		_, _ = io.Copy(jw, bytes.NewReader(jsonBytes))
	}

	// 2. Stream each binary attachment (Store method — JPG/PNG/WebP/PDF are already compressed)
	seenPaths := map[string]struct{}{}
	for _, bf := range files {
		if bf.BundlePath == "" {
			continue
		}
		if _, dup := seenPaths[bf.BundlePath]; dup {
			continue
		}
		seenPaths[bf.BundlePath] = struct{}{}

		f, err := os.Open(bf.DiskPath)
		if err != nil {
			continue
		}
		st, statErr := f.Stat()
		if statErr != nil || st.IsDir() {
			f.Close()
			continue
		}
		fh := &zip.FileHeader{
			Name:     bf.BundlePath,
			Method:   zip.Store,
			Modified: st.ModTime(),
		}
		if fw, err := zw.CreateHeader(fh); err == nil {
			_, _ = io.Copy(fw, f)
		}
		f.Close()
	}
}
