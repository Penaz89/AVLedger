package hub

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"

	"avledger/internal/auth"
	"avledger/internal/certs"
	"avledger/internal/logbook"
	"avledger/internal/notes"
	"avledger/internal/orgs"
	"avledger/internal/roster"
	"avledger/internal/search"
	"avledger/internal/tooling"
)

type AppModule struct {
	ID          string `json:"id"`
	Code        string `json:"code"`
	Name        string `json:"name"`
	Route       string `json:"route"`
	Status      string `json:"status"` // "ACTIVE" or "PLANNED"
	Category    string `json:"category"`
	Description string `json:"description"`
	MetricLabel string `json:"metric_label,omitempty"`
	MetricValue string `json:"metric_value,omitempty"`
}

type Service struct {
	DB      *sql.DB
	Auth    *auth.Service
	Logbook *logbook.Service
	Notes   *notes.Service
	Certs   *certs.Service
	Tooling *tooling.Service
	Roster  *roster.Service
	Orgs    *orgs.Service
}

func NewService(db *sql.DB, authSvc *auth.Service, lbSvc *logbook.Service, notesSvc *notes.Service, certsSvc *certs.Service, toolSvc *tooling.Service, rosterSvc *roster.Service, orgsSvc *orgs.Service) *Service {
	return &Service{DB: db, Auth: authSvc, Logbook: lbSvc, Notes: notesSvc, Certs: certsSvc, Tooling: toolSvc, Roster: rosterSvc, Orgs: orgsSvc}
}

func (s *Service) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/hub/overview", s.Auth.RequireAuth(s.handleOverview))
	mux.HandleFunc("GET /api/hub/search", s.Auth.RequireAuth(s.handleSearch))
}

func (s *Service) handleOverview(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	modOn := func(id string) bool {
		if s.Auth == nil {
			return true
		}
		return s.Auth.IsModuleEnabledForUser(u, id)
	}

	var stats logbook.Stats
	recent := []logbook.Entry{}
	if modOn("logbook") {
		var err error
		stats, err = s.Logbook.ComputeStats(u.ID)
		if err != nil {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusInternalServerError)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "Errore caricamento hub"})
			return
		}

		// Recent 5 logbook entries for Hub live feed
		rows, err := s.DB.Query(`
			SELECT id, user_id, entry_date, aircraft_type, reg_marks, task_detail,
			       category, job_type, ata, work_order, duration, verified_by,
			       task_type, privilege, station, notes, created_at, updated_at
			FROM logbook_entries
			WHERE user_id = ?
			ORDER BY entry_date DESC, id DESC
			LIMIT 5`, u.ID)

		if err == nil {
			for rows.Next() {
				var e logbook.Entry
				if rows.Scan(
					&e.ID, &e.UserID, &e.Date, &e.AircraftType, &e.RegMarks, &e.TaskDetail,
					&e.Category, &e.JobType, &e.ATA, &e.WorkOrder, &e.Duration, &e.VerifiedBy,
					&e.TaskType, &e.Privilege, &e.Station, &e.Notes, &e.CreatedAt, &e.UpdatedAt,
				) == nil {
					recent = append(recent, e)
				}
			}
			rows.Close()
		}
	}

	allModules := []AppModule{
		{
			ID:          "logbook",
			Code:        "MOD-01",
			Name:        "LOGBOOK",
			Route:       "logbook",
			Status:      "ACTIVE",
			Category:    "PART-66",
			Description: "Maintenance Experience Record conforme modello EASA con ATA 100 Quick Ref, Flotta e Assessors integrati ed export PDF ufficiale.",
		},
		{
			ID:          "tools",
			Code:        "MOD-02",
			Name:        "UTILITIES",
			Route:       "tools",
			Status:      "ACTIVE",
			Category:    "FIELD UTILITIES",
			Description: "Calcolatori avionici da linea: Torque & Crowfoot, conversioni pressione/fuel/pollici, compensazione N₂, Hardware/Drill AN/NAS e Avionics AWG/Ohm.",
		},
		{
			ID:          "mel",
			Code:        "MOD-03",
			Name:        "MEL & DD",
			Route:       "mel",
			Status:      "ACTIVE",
			Category:    "MEL / DD",
			Description: "Calcolatore rapido scadenze MEL (Cat A/B/C/D) e Deferred Defects (60 giorni standard o custom) con orologio UTC.",
		},
		{
			ID:          "notes",
			Code:        "MOD-04",
			Name:        "NOTES & REF",
			Route:       "notes",
			Status:      "ACTIVE",
			Category:    "SHIFT / REF",
			Description: "Appunti di turno, riferimenti AMM/FIM/IPC, Part Number ricorrenti e bozze veloci convertibili in task del Logbook.",
		},
		{
			ID:          "certs",
			Code:        "MOD-05",
			Name:        "CERTS & CURRENCY",
			Route:       "certs",
			Status:      "ACTIVE",
			Category:    "COMPLIANCE",
			Description: "Scadenziario licenze, corsi ricorrenti (HF/EWIS/FTS), badge e monitor recency EASA 6 mesi su 24 live dal Logbook.",
		},
		{
			ID:          "tooling",
			Code:        "MOD-06",
			Name:        "TOOLING",
			Route:       "tooling",
			Status:      "ACTIVE",
			Category:    "CALIBRATION",
			Description: "Registro strumenti tarati (dinamometriche, manometri, multimetri) con S/N, scadenze calibrazione e copia rapida per Work Order.",
		},
		{
			ID:          "roster",
			Code:        "MOD-07",
			Name:        "ROSTER",
			Route:       "roster",
			Status:      "ACTIVE",
			Category:    "SHIFTS / ROTA",
			Description: "Calendario turni in stile Supershift con tap-to-paint, rotazioni automatiche fino a 2 anni, straordinari, ferie, statistiche ed export .ics.",
		},
		{
			ID:          "orgs",
			Code:        "MOD-08",
			Name:        "ORG / TEAM",
			Route:       "orgs",
			Status:      "ACTIVE",
			Category:    "GUILDS / SHARED",
			Description: "Organizzazioni e team compagnia con codici invito, moderatori, membri multi-compagnia e bacheca Notes & Ref condivisa.",
		},
	}

	modules := make([]AppModule, 0, len(allModules))
	for _, m := range allModules {
		if modOn(m.ID) {
			modules = append(modules, m)
		}
	}

	var notesStats notes.Stats
	if s.Notes != nil && modOn("notes") {
		notesStats, _ = s.Notes.ComputeStats(u.ID)
	}
	var certsSummary certs.Summary
	if s.Certs != nil && modOn("certs") {
		certsSummary, _, _ = s.Certs.ComputeSummary(u.ID)
	}
	var toolingSummary tooling.Summary
	if s.Tooling != nil && modOn("tooling") {
		toolingSummary, _, _ = s.Tooling.ComputeSummary(u.ID)
	}
	var rosterSummary roster.HubSummary
	if s.Roster != nil && modOn("roster") {
		rosterSummary, _ = s.Roster.ComputeHubSummary(u.ID)
	}
	var orgsSummary orgs.HubSummary
	if s.Orgs != nil && modOn("orgs") {
		orgsSummary, _ = s.Orgs.ComputeSummary(u.ID)
	}

	instDisabled := []string{}
	if s.Auth != nil {
		instDisabled = s.Auth.InstanceDisabledModules()
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"modules":                   modules,
		"instance_disabled_modules": instDisabled,
		"user_disabled_modules":     u.DisabledModules,
		"logbook":                   stats,
		"notes":                     notesStats,
		"certs":                     certsSummary,
		"tooling":                   toolingSummary,
		"roster":                    rosterSummary,
		"orgs":                      orgsSummary,
		"recent":                    recent,
	})
}

type searchLogbookItem struct {
	ID           int64   `json:"id"`
	Date         string  `json:"date"`
	AircraftType string  `json:"aircraft_type"`
	RegMarks     string  `json:"reg_marks"`
	ATA          string  `json:"ata"`
	WorkOrder    string  `json:"work_order"`
	TaskDetail   string  `json:"task_detail"`
	Category     string  `json:"category"`
	Duration     float64 `json:"duration"`
}

type searchNoteItem struct {
	ID                int64  `json:"id"`
	Kind              string `json:"kind"`
	Title             string `json:"title"`
	ReferenceCode     string `json:"reference_code"`
	ATA               string `json:"ata"`
	RegMarks          string `json:"reg_marks"`
	OrgID             *int64 `json:"org_id"`
	OrgCode           string `json:"org_code,omitempty"`
	OrgName           string `json:"org_name,omitempty"`
	Pinned            bool   `json:"pinned"`
	MatchedAttachment string `json:"matched_attachment,omitempty"`
}

type searchToolItem struct {
	ID           int64  `json:"id"`
	Category     string `json:"category"`
	Name         string `json:"name"`
	PartNumber   string `json:"part_number"`
	SerialNumber string `json:"serial_number"`
	ToolID       string `json:"tool_id"`
	CalDue       string `json:"cal_due"`
	Location     string `json:"location"`
	OrgID             *int64 `json:"org_id"`
	OrgCode           string `json:"org_code,omitempty"`
	OrgName           string `json:"org_name,omitempty"`
	MatchedAttachment string `json:"matched_attachment,omitempty"`
}

type searchCertItem struct {
	ID                int64  `json:"id"`
	Category          string `json:"category"`
	Name              string `json:"name"`
	CertNumber        string `json:"cert_number"`
	Issuer            string `json:"issuer"`
	ExpiryDate        string `json:"expiry_date"`
	MatchedAttachment string `json:"matched_attachment,omitempty"`
}

type searchRosterItem struct {
	ID        int64   `json:"id"`
	ShiftDate string  `json:"shift_date"`
	ShiftCode string  `json:"shift_code"`
	ShiftName string  `json:"shift_name"`
	Color     string  `json:"color"`
	Hours     float64 `json:"hours"`
	Notes     string  `json:"notes"`
}

func (s *Service) handleSearch(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	q := strings.TrimSpace(r.URL.Query().Get("q"))

	lbItems := []searchLogbookItem{}
	noteItems := []searchNoteItem{}
	toolItems := []searchToolItem{}
	certItems := []searchCertItem{}
	rosterItems := []searchRosterItem{}

	modOn := func(id string) bool {
		if s.Auth == nil {
			return true
		}
		return s.Auth.IsModuleEnabledForUser(u, id)
	}

	if tokens := search.Parse(q); len(tokens) > 0 {
		// 1. Logbook entries (user-owned)
		if modOn("logbook") {
			lbWhere, lbArgs := search.BuildSQLWhere(tokens, []string{
				"task_detail", "reg_marks", "aircraft_type", "work_order", "verified_by", "station", "notes",
			}, "ata")
			lbParams := append([]any{u.ID}, lbArgs...)
			if rows, err := s.DB.Query(`
				SELECT id, entry_date, aircraft_type, reg_marks, ata, work_order, task_detail, category, duration
				FROM logbook_entries
				WHERE user_id = ?
				  AND `+lbWhere+`
				ORDER BY entry_date DESC, id DESC
				LIMIT 6`,
				lbParams...,
			); err == nil {
				for rows.Next() {
					var it searchLogbookItem
					if rows.Scan(&it.ID, &it.Date, &it.AircraftType, &it.RegMarks, &it.ATA, &it.WorkOrder, &it.TaskDetail, &it.Category, &it.Duration) == nil {
						lbItems = append(lbItems, it)
					}
				}
				rows.Close()
			}
		}

		// 2. Notes & Ref (personal + accessible orgs, including attachment filenames)
		if modOn("notes") {
			attAnyWhere, attAnyArgs := search.BuildAnyTokenSQL(tokens, "na.orig_name")
			attAllWhere, attAllArgs := search.BuildSQLWhere(tokens, []string{"na.orig_name"}, "")
			noteWhere, noteArgs := search.BuildSQLWhere(tokens, []string{
				"n.title", "n.body", "n.reference_code", "n.reg_marks", "n.aircraft_type",
				"COALESCE(o.name, '')", "COALESCE(o.code, '')",
			}, "n.ata", `EXISTS (SELECT 1 FROM note_attachments na WHERE na.note_id = n.id AND na.orig_name LIKE ? ESCAPE '\')`)
			noteParams := make([]any, 0, len(attAnyArgs)+len(attAllArgs)+2+len(noteArgs))
			noteParams = append(noteParams, attAnyArgs...)
			noteParams = append(noteParams, attAllArgs...)
			noteParams = append(noteParams, u.ID, u.ID)
			noteParams = append(noteParams, noteArgs...)
			if rows, err := s.DB.Query(`
				SELECT n.id, n.kind, n.title, n.reference_code, n.ata, n.reg_marks,
				       n.org_id, COALESCE(o.code, ''), COALESCE(o.name, ''), n.pinned,
				       COALESCE((
				           SELECT na.orig_name
				           FROM note_attachments na
				           WHERE na.note_id = n.id AND `+attAnyWhere+`
				           ORDER BY CASE WHEN `+attAllWhere+` THEN 0 ELSE 1 END, na.id ASC
				           LIMIT 1
				       ), '')
				FROM user_notes n
				LEFT JOIN organizations o ON o.id = n.org_id
				LEFT JOIN organization_members mym ON mym.org_id = n.org_id AND mym.user_id = ?
				WHERE ((n.org_id IS NULL AND n.user_id = ?) OR (n.org_id IS NOT NULL AND mym.user_id IS NOT NULL))
				  AND `+noteWhere+`
				ORDER BY n.pinned DESC, n.updated_at DESC, n.id DESC
				LIMIT 6`,
				noteParams...,
			); err == nil {
				for rows.Next() {
					var it searchNoteItem
					var orgID sql.NullInt64
					if rows.Scan(&it.ID, &it.Kind, &it.Title, &it.ReferenceCode, &it.ATA, &it.RegMarks, &orgID, &it.OrgCode, &it.OrgName, &it.Pinned, &it.MatchedAttachment) == nil {
						if orgID.Valid {
							v := orgID.Int64
							it.OrgID = &v
						}
						noteItems = append(noteItems, it)
					}
				}
				rows.Close()
			}
		}

		// 3. Tooling (personal + accessible orgs, including attachment filenames)
		if modOn("tooling") {
			tAttAnyWhere, tAttAnyArgs := search.BuildAnyTokenSQL(tokens, "ta.orig_name")
			tAttAllWhere, tAttAllArgs := search.BuildSQLWhere(tokens, []string{"ta.orig_name"}, "")
			toolWhere, toolArgs := search.BuildSQLWhere(tokens, []string{
				"t.name", "t.part_number", "t.serial_number", "t.tool_id", "t.location", "t.measure_range", "t.notes",
				"COALESCE(o.name, '')", "COALESCE(o.code, '')",
			}, "", `EXISTS (SELECT 1 FROM tool_attachments ta WHERE ta.tool_id = t.id AND ta.orig_name LIKE ? ESCAPE '\')`)
			toolParams := make([]any, 0, len(tAttAnyArgs)+len(tAttAllArgs)+2+len(toolArgs))
			toolParams = append(toolParams, tAttAnyArgs...)
			toolParams = append(toolParams, tAttAllArgs...)
			toolParams = append(toolParams, u.ID, u.ID)
			toolParams = append(toolParams, toolArgs...)
			if rows, err := s.DB.Query(`
				SELECT t.id, t.category, t.name, t.part_number, t.serial_number, t.tool_id, t.cal_due, t.location,
				       t.org_id, COALESCE(o.code, ''), COALESCE(o.name, ''),
				       COALESCE((
				           SELECT ta.orig_name
				           FROM tool_attachments ta
				           WHERE ta.tool_id = t.id AND `+tAttAnyWhere+`
				           ORDER BY CASE WHEN `+tAttAllWhere+` THEN 0 ELSE 1 END, ta.id ASC
				           LIMIT 1
				       ), '')
				FROM user_tools t
				LEFT JOIN organizations o ON o.id = t.org_id
				LEFT JOIN organization_members mym ON mym.org_id = t.org_id AND mym.user_id = ?
				WHERE ((t.org_id IS NULL AND t.user_id = ?) OR (t.org_id IS NOT NULL AND mym.user_id IS NOT NULL))
				  AND `+toolWhere+`
				ORDER BY t.cal_due ASC, t.name ASC
				LIMIT 6`,
				toolParams...,
			); err == nil {
				for rows.Next() {
					var it searchToolItem
					var orgID sql.NullInt64
					if rows.Scan(&it.ID, &it.Category, &it.Name, &it.PartNumber, &it.SerialNumber, &it.ToolID, &it.CalDue, &it.Location, &orgID, &it.OrgCode, &it.OrgName, &it.MatchedAttachment) == nil {
						if orgID.Valid {
							v := orgID.Int64
							it.OrgID = &v
						}
						toolItems = append(toolItems, it)
					}
				}
				rows.Close()
			}
		}

		// 4. Certs & Currency (user-owned, including attachment filenames)
		if modOn("certs") {
			cAttAnyWhere, cAttAnyArgs := search.BuildAnyTokenSQL(tokens, "ca.orig_name")
			cAttAllWhere, cAttAllArgs := search.BuildSQLWhere(tokens, []string{"ca.orig_name"}, "")
			certWhere, certArgs := search.BuildSQLWhere(tokens, []string{
				"c.name", "c.cert_number", "c.issuer", "c.category", "c.notes",
			}, "", `EXISTS (SELECT 1 FROM cert_attachments ca WHERE ca.cert_id = c.id AND ca.orig_name LIKE ? ESCAPE '\')`)
			certParams := make([]any, 0, len(cAttAnyArgs)+len(cAttAllArgs)+1+len(certArgs))
			certParams = append(certParams, cAttAnyArgs...)
			certParams = append(certParams, cAttAllArgs...)
			certParams = append(certParams, u.ID)
			certParams = append(certParams, certArgs...)
			if rows, err := s.DB.Query(`
				SELECT c.id, c.category, c.name, c.cert_number, c.issuer, c.expiry_date,
				       COALESCE((
				           SELECT ca.orig_name
				           FROM cert_attachments ca
				           WHERE ca.cert_id = c.id AND `+cAttAnyWhere+`
				           ORDER BY CASE WHEN `+cAttAllWhere+` THEN 0 ELSE 1 END, ca.id ASC
				           LIMIT 1
				       ), '')
				FROM user_certs c
				WHERE c.user_id = ?
				  AND `+certWhere+`
				ORDER BY c.expiry_date ASC, c.name ASC
				LIMIT 6`,
				certParams...,
			); err == nil {
				for rows.Next() {
					var it searchCertItem
					if rows.Scan(&it.ID, &it.Category, &it.Name, &it.CertNumber, &it.Issuer, &it.ExpiryDate, &it.MatchedAttachment) == nil {
						certItems = append(certItems, it)
					}
				}
				rows.Close()
			}
		}

		// 5. Roster shifts (user-owned)
		if modOn("roster") {
			rosWhere, rosArgs := search.BuildSQLWhere(tokens, []string{
				"shift_code", "shift_name", "notes", "shift_date",
			}, "")
			rosParams := append([]any{u.ID}, rosArgs...)
			if rows, err := s.DB.Query(`
				SELECT id, shift_date, shift_code, shift_name, color, hours, notes
				FROM user_roster_days
				WHERE user_id = ?
				  AND `+rosWhere+`
				ORDER BY shift_date DESC, slot ASC, id DESC
				LIMIT 6`,
				rosParams...,
			); err == nil {
				for rows.Next() {
					var it searchRosterItem
					if rows.Scan(&it.ID, &it.ShiftDate, &it.ShiftCode, &it.ShiftName, &it.Color, &it.Hours, &it.Notes) == nil {
						rosterItems = append(rosterItems, it)
					}
				}
				rows.Close()
			}
		}
	}

	total := len(lbItems) + len(noteItems) + len(toolItems) + len(certItems) + len(rosterItems)
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"q":       q,
		"total":   total,
		"logbook": lbItems,
		"notes":   noteItems,
		"tooling": toolItems,
		"certs":   certItems,
		"roster":  rosterItems,
	})
}
