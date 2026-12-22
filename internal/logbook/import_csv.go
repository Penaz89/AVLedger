package logbook

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"avledger/internal/auth"
)

const maxCSVUploadBytes = 10 << 20 // 10 MB

type importCSVResult struct {
	Imported          int      `json:"imported"`
	SkippedDuplicates int      `json:"skipped_duplicates"`
	SkippedTraining   int      `json:"skipped_training"`
	SkippedMetaRows   int      `json:"skipped_meta_rows"`
	Errors            int      `json:"errors"`
	ErrorDetails      []string `json:"error_details,omitempty"`
	AircraftAdded     int      `json:"aircraft_added"`
	AssessorsAdded    int      `json:"assessors_added"`
	TotalHours        float64  `json:"total_hours"`
	DetectedFormat    string   `json:"detected_format"`
}

type importReportMeta struct {
	Title      string `json:"title,omitempty"`
	Period     string `json:"period,omitempty"`
	TotalHours string `json:"total_hours,omitempty"`
}

type importPreviewRow struct {
	Line   int    `json:"line"`
	Status string `json:"status"` // "ready" | "duplicate" | "training" | "error"
	Reason string `json:"reason,omitempty"`
	Entry  Entry  `json:"entry"`
}

type importPreviewResult struct {
	DetectedFormat    string             `json:"detected_format"` // "amos" | "avledger" | "generic"
	ReportMeta        importReportMeta   `json:"report_meta"`
	Headers           []string           `json:"headers"`
	HeaderRow         int                `json:"header_row"` // 1-based line number
	Mapping           map[string]int     `json:"mapping"`
	TotalDataRows     int                `json:"total_data_rows"`
	ReadyCount        int                `json:"ready_count"`
	ReadyHours        float64            `json:"ready_hours"`
	SkippedDuplicates int                `json:"skipped_duplicates"`
	SkippedTraining   int                `json:"skipped_training"`
	TrainingRowsFound int                `json:"training_rows_found"`
	SkippedMetaRows   int                `json:"skipped_meta_rows"`
	Errors            int                `json:"errors"`
	ErrorDetails      []string           `json:"error_details,omitempty"`
	DistinctACTypes   []string           `json:"distinct_ac_types"`
	HasShortRegs      bool               `json:"has_short_regs"`
	SampleRows        []importPreviewRow `json:"sample_rows"`
}

type importOptions struct {
	Mapping              map[string]int
	SkipDuplicates       bool
	SyncLists            bool
	SkipTraining         bool
	DefaultCategory      string
	DefaultJobType       string
	DefaultTaskType      string
	DefaultPrivilege     string
	DefaultStation       string
	DefaultVerifiedBy    string
	AircraftOverride     string
	AircraftOverrideMode string // "fallback" | "replace"
	RegPrefix            string
}

type parsedCSVTable struct {
	Records        [][]string
	HeaderIdx      int
	Headers        []string
	ColMap         map[string]int
	DetectedFormat string
	ReportMeta     importReportMeta
}

// win1252Extra maps Windows-1252 bytes 0x80..0x9F to Unicode runes.
var win1252Extra = [32]rune{
	0x20AC, 0x0081, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021,
	0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008D, 0x017D, 0x008F,
	0x0090, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014,
	0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x009D, 0x017E, 0x0178,
}

func ensureUTF8(raw []byte) []byte {
	raw = bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF})
	if utf8.Valid(raw) {
		return raw
	}
	var out bytes.Buffer
	out.Grow(len(raw) + len(raw)/8)
	for _, b := range raw {
		if b < 0x80 {
			out.WriteByte(b)
		} else if b >= 0x80 && b <= 0x9F {
			out.WriteRune(win1252Extra[b-0x80])
		} else {
			out.WriteRune(rune(b))
		}
	}
	return out.Bytes()
}

func detectDelimiter(raw []byte) rune {
	line := raw
	if idx := bytes.IndexAny(raw, "\r\n"); idx >= 0 {
		line = raw[:idx]
	}
	inQuotes := false
	commas, semis, tabs := 0, 0, 0
	for _, b := range line {
		switch b {
		case '"':
			inQuotes = !inQuotes
		case ',':
			if !inQuotes {
				commas++
			}
		case ';':
			if !inQuotes {
				semis++
			}
		case '\t':
			if !inQuotes {
				tabs++
			}
		}
	}
	if semis > commas && semis >= tabs {
		return ';'
	}
	if tabs > commas && tabs > semis {
		return '\t'
	}
	return ','
}

func normalizeHeaderKey(h string) string {
	h = strings.TrimSpace(strings.ToLower(h))
	h = strings.TrimPrefix(h, "\ufeff")
	replacer := strings.NewReplacer(
		"_", " ",
		"-", " ",
		"/", " ",
		"(", " ",
		")", " ",
		".", " ",
		"#", " ",
		":", " ",
	)
	h = replacer.Replace(h)
	return strings.Join(strings.Fields(h), " ")
}

func mapCSVColumns(header []string) map[string]int {
	cols := map[string]int{}
	// First check whether a dedicated AC Type / Aircraft Type column exists,
	// so AMOS's "AC" column (tail/reg short code) maps cleanly to reg_marks.
	hasExplicitACType := false
	hasExplicitReg := false
	for _, raw := range header {
		key := normalizeHeaderKey(raw)
		switch key {
		case "ac type", "a c type", "aircraft type", "aircraft engine type", "aircraft engine":
			hasExplicitACType = true
		case "reg marks", "reg", "registration", "marche", "reg mark", "ac reg", "a c reg", "aircraft reg", "tail", "tail no":
			hasExplicitReg = true
		}
	}

	setIfUnset := func(field string, idx int) {
		if _, exists := cols[field]; !exists {
			cols[field] = idx
		}
	}

	for i, raw := range header {
		key := normalizeHeaderKey(raw)
		switch key {
		case "date", "data", "entry date", "closing date", "sign off date", "performed date",
			"execution date", "action date", "release date", "wo date", "stamp date", "date performed":
			setIfUnset("date", i)

		case "aircraft engine type", "aircraft type", "ac type", "a c type", "aircraft", "aeromobile", "aircraft engine", "fleet", "aircraft series":
			setIfUnset("aircraft_type", i)

		case "engine", "engine type", "motore", "motorizzazione", "powerplant":
			setIfUnset("engine_type", i)

		case "ac", "a c":
			if hasExplicitACType || !hasExplicitReg {
				setIfUnset("reg_marks", i)
			} else {
				setIfUnset("aircraft_type", i)
			}

		case "reg marks", "reg", "registration", "marche", "reg mark", "ac reg", "a c reg", "aircraft reg", "tail", "tail no":
			setIfUnset("reg_marks", i)

		case "task detail", "task", "description", "descrizione", "detail", "task description",
			"wo header", "header", "defect description", "performed work", "work done", "action", "findings":
			setIfUnset("task_detail", i)

		case "action text", "rectification", "work performed", "corrective action":
			if _, hasMain := cols["task_detail"]; hasMain {
				setIfUnset("task_detail_extra", i)
			} else {
				setIfUnset("task_detail", i)
			}

		case "category", "cat", "categoria", "category a,b1,b2,c", "category a b1 b2 c",
			"skill", "trade", "licence", "license":
			setIfUnset("category", i)

		case "job type", "job", "tipo lavoro", "scope", "wo scope", "maintenance type", "check type", "check":
			setIfUnset("job_type", i)

		case "ata", "ata chapter", "ata chap", "capitolo ata", "chapter":
			setIfUnset("ata", i)

		case "work order number", "work order", "workorder", "workorder no", "wo", "w o",
			"wo number", "wo no", "wo task no", "wo task", "taskcard", "task card", "wp", "order no":
			setIfUnset("work_order", i)

		case "duration hours", "duration", "hours", "durata", "ore", "durata ore",
			"mh", "m h", "manhours", "man hours", "booked hours", "actual hours", "total hours", "worked time":
			setIfUnset("duration", i)

		case "verified by auth aml", "verified by", "assessor", "verificato da", "verified",
			"inspector", "certifier", "crs sign off", "signed by", "supervisor", "approved by":
			setIfUnset("verified_by", i)

		case "task type", "tipo task", "wo type", "event type":
			setIfUnset("task_type", i)

		case "privilege", "privilegio", "role", "sign off type", "sign off":
			setIfUnset("privilege", i)

		case "station", "stazione", "place", "base", "location", "site", "hangar":
			setIfUnset("station", i)

		case "notes", "note", "internal notes", "comments", "comment", "remarks":
			setIfUnset("notes", i)
		}
	}
	return cols
}

func scoreHeaderRow(row []string) (int, map[string]int) {
	if len(row) < 2 {
		return 0, nil
	}
	cols := mapCSVColumns(row)
	if len(cols) == 0 {
		return 0, cols
	}
	score := len(cols) * 10
	_, hasDate := cols["date"]
	_, hasTask := cols["task_detail"]
	_, hasWO := cols["work_order"]
	_, hasATA := cols["ata"]
	if hasDate && hasTask {
		score += 40
	} else if hasDate || hasTask {
		score += 10
	}
	if hasWO {
		score += 15
	}
	if hasATA {
		score += 10
	}
	return score, cols
}

func extractReportMeta(records [][]string, headerIdx int) (importReportMeta, bool) {
	meta := importReportMeta{}
	isAMOS := false

	// Inspect preamble above header
	for i := 0; i < headerIdx && i < len(records); i++ {
		row := records[i]
		joined := strings.TrimSpace(strings.Join(row, " "))
		low := strings.ToLower(joined)
		if strings.Contains(low, "experience report") {
			isAMOS = true
			if meta.Title == "" {
				meta.Title = "AMOS Experience Report"
			}
		}
		if strings.Contains(low, "swiss-as.com") || strings.Contains(low, "produced by amos") {
			isAMOS = true
		}
		if idx := strings.Index(low, "from "); idx >= 0 && strings.Contains(low[idx:], " to ") {
			period := strings.TrimSpace(joined[idx:])
			if meta.Period == "" {
				meta.Period = period
			}
		}
		for _, cell := range row {
			c := strings.TrimSpace(cell)
			cl := strings.ToLower(c)
			if strings.HasPrefix(cl, "total hours:") {
				isAMOS = true
				val := strings.TrimSpace(c[len("total hours:"):])
				if val != "" && meta.TotalHours == "" {
					meta.TotalHours = val
				}
			}
		}
	}

	// Inspect tail rows for AMOS footer signature ("produced by,AMOS,www.swiss-as.com")
	tailStart := len(records) - 5
	if tailStart < 0 {
		tailStart = 0
	}
	for i := tailStart; i < len(records); i++ {
		low := strings.ToLower(strings.Join(records[i], ","))
		if strings.Contains(low, "swiss-as.com") || (strings.Contains(low, "produced by") && strings.Contains(low, "amos")) {
			isAMOS = true
			break
		}
	}

	return meta, isAMOS
}

func parseImportTable(raw []byte) (*parsedCSVTable, error) {
	raw = ensureUTF8(raw)
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 {
		return nil, fmt.Errorf("Il file CSV è vuoto")
	}

	candidates := []rune{',', ';', '\t'}
	var bestRecords [][]string
	bestHeaderIdx := 0
	bestScore := -1
	var bestMap map[string]int

	for _, delim := range candidates {
		cr := csv.NewReader(bytes.NewReader(raw))
		cr.Comma = delim
		cr.FieldsPerRecord = -1
		cr.LazyQuotes = true

		recs, err := cr.ReadAll()
		if err != nil || len(recs) < 2 {
			continue
		}

		maxScan := len(recs)
		if maxScan > 40 {
			maxScan = 40
		}
		for i := 0; i < maxScan; i++ {
			sc, cm := scoreHeaderRow(recs[i])
			if sc > bestScore {
				bestScore = sc
				bestRecords = recs
				bestHeaderIdx = i
				bestMap = cm
			}
		}
	}

	// Fallback to line-0 heuristic if no recognizable columns were found
	if bestRecords == nil {
		delim := detectDelimiter(raw)
		cr := csv.NewReader(bytes.NewReader(raw))
		cr.Comma = delim
		cr.FieldsPerRecord = -1
		cr.LazyQuotes = true
		recs, err := cr.ReadAll()
		if err != nil || len(recs) < 2 {
			return nil, fmt.Errorf("CSV non valido o privo di righe dati (richiesta intestazione + almeno 1 riga)")
		}
		bestRecords = recs
		bestHeaderIdx = 0
		bestMap = mapCSVColumns(recs[0])
	}

	headers := make([]string, len(bestRecords[bestHeaderIdx]))
	for i, h := range bestRecords[bestHeaderIdx] {
		headers[i] = strings.TrimSpace(strings.TrimPrefix(h, "\ufeff"))
	}

	meta, isAMOS := extractReportMeta(bestRecords, bestHeaderIdx)
	// Also detect AMOS from characteristic header combinations
	if !isAMOS {
		hasWOTask := false
		hasScope := false
		hasSkill := false
		hasACType := false
		for _, h := range headers {
			switch normalizeHeaderKey(h) {
			case "wo task no":
				hasWOTask = true
			case "scope":
				hasScope = true
			case "skill":
				hasSkill = true
			case "ac type":
				hasACType = true
			}
		}
		if hasWOTask || (hasACType && hasScope && hasSkill) {
			isAMOS = true
		}
	}

	detectedFormat := "generic"
	if isAMOS {
		detectedFormat = "amos"
	} else {
		// Check standard AVLedger export signature
		hasACTitle := false
		hasVerifiedTitle := false
		for _, h := range headers {
			switch normalizeHeaderKey(h) {
			case "aircraft engine type":
				hasACTitle = true
			case "verified by auth aml":
				hasVerifiedTitle = true
			}
		}
		if hasACTitle && hasVerifiedTitle {
			detectedFormat = "avledger"
		}
	}

	return &parsedCSVTable{
		Records:        bestRecords,
		HeaderIdx:      bestHeaderIdx,
		Headers:        headers,
		ColMap:         bestMap,
		DetectedFormat: detectedFormat,
		ReportMeta:     meta,
	}, nil
}

func isBlankRow(row []string) bool {
	for _, c := range row {
		if strings.TrimSpace(c) != "" {
			return false
		}
	}
	return true
}

func isRepeatedHeaderRow(row []string, normHeader []string) bool {
	if len(row) < len(normHeader) || len(normHeader) < 2 {
		return false
	}
	matches := 0
	nonEmpty := 0
	for i, nh := range normHeader {
		if nh == "" {
			continue
		}
		nonEmpty++
		if normalizeHeaderKey(row[i]) == nh {
			matches++
		}
	}
	return nonEmpty >= 2 && matches == nonEmpty
}

func isReportChromeRow(row []string, normHeader []string) bool {
	if isBlankRow(row) {
		return true
	}
	if isRepeatedHeaderRow(row, normHeader) {
		return true
	}

	first := strings.ToLower(strings.TrimSpace(row[0]))
	if first == "produced by" || first == "experience report" {
		return true
	}
	if strings.HasPrefix(first, "total hours:") ||
		strings.HasPrefix(first, "workorder hours:") ||
		strings.HasPrefix(first, "taskcard hours:") ||
		strings.HasPrefix(first, "component maintenance hours:") ||
		strings.HasPrefix(first, "jobcard hours:") ||
		strings.HasPrefix(first, "cust. requirement hours:") {
		return true
	}

	// Single-cell AMOS period banner repeated across pages (e.g. "Name (UID) - From 08.11.2026 To 08.12.2026")
	nonEmptyCount := 0
	for _, c := range row {
		if strings.TrimSpace(c) != "" {
			nonEmptyCount++
		}
	}
	if nonEmptyCount == 1 && strings.Contains(first, " - from ") && strings.Contains(first, " to ") {
		return true
	}

	// AMOS footer line anywhere
	for _, c := range row {
		cl := strings.ToLower(strings.TrimSpace(c))
		if strings.Contains(cl, "www.swiss-as.com") {
			return true
		}
	}
	return false
}

var monthReplacer = strings.NewReplacer(
	"JAN", "Jan", "FEB", "Feb", "MAR", "Mar", "APR", "Apr",
	"MAY", "May", "JUN", "Jun", "JUL", "Jul", "AUG", "Aug",
	"SEP", "Sep", "OCT", "Oct", "NOV", "Nov", "DEC", "Dec",
	"jan", "Jan", "feb", "Feb", "mar", "Mar", "apr", "Apr",
	"may", "May", "jun", "Jun", "jul", "Jul", "aug", "Aug",
	"sep", "Sep", "oct", "Oct", "nov", "Nov", "dec", "Dec",
)

func parseFlexibleDate(s string) (string, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return "", fmt.Errorf("data mancante")
	}

	// Strip ISO time part (2026-12-08T15:25:00Z) or trailing HH:MM time
	candidate := s
	if idx := strings.IndexByte(candidate, 'T'); idx == 10 {
		candidate = candidate[:10]
	} else if parts := strings.Fields(candidate); len(parts) >= 2 && strings.Contains(parts[len(parts)-1], ":") {
		candidate = strings.Join(parts[:len(parts)-1], " ")
	}

	// Normalize month abbreviations for aviation date strings (08DEC2026 / 08.DEC.2026)
	candidate = monthReplacer.Replace(candidate)

	layouts := []string{
		"2006-01-02",
		"02/01/2006",
		"2/1/2006",
		"02-01-2006",
		"2-1-2006",
		"02.01.2006",
		"2.1.2006",
		"2006/01/02",
		"02.Jan.2006",
		"2.Jan.2006",
		"02Jan2006",
		"2Jan2006",
		"02-Jan-2006",
		"2-Jan-2006",
		"02 Jan 2006",
		"2 Jan 2006",
	}
	for _, layout := range layouts {
		if t, err := time.Parse(layout, candidate); err == nil {
			return t.Format("2006-01-02"), nil
		}
	}
	return "", fmt.Errorf("formato data non riconosciuto (%q)", s)
}

func parseFlexibleDuration(s string) float64 {
	s = strings.TrimSpace(strings.ToLower(s))
	if s == "" {
		return 0
	}

	// Handle HH:MM and HH:MM:SS (standard AMOS Experience Report duration, e.g. "01:00", "00:30", "18:00")
	if strings.Contains(s, ":") {
		parts := strings.Split(s, ":")
		if len(parts) == 2 || len(parts) == 3 {
			h, errH := strconv.Atoi(strings.TrimSpace(parts[0]))
			m, errM := strconv.Atoi(strings.TrimSpace(parts[1]))
			sec := 0
			errS := error(nil)
			if len(parts) == 3 {
				sec, errS = strconv.Atoi(strings.TrimSpace(parts[2]))
			}
			if errH == nil && errM == nil && errS == nil && h >= 0 && m >= 0 && m < 60 && sec >= 0 && sec < 60 {
				return math.Round((float64(h)+float64(m)/60.0+float64(sec)/3600.0)*100) / 100
			}
		}
	}

	// Handle explicit minutes (e.g. "90 min", "45m")
	for _, suf := range []string{"minutes", "mins", "min", "m"} {
		if strings.HasSuffix(s, suf) {
			numStr := strings.TrimSpace(strings.TrimSuffix(s, suf))
			numStr = strings.ReplaceAll(numStr, ",", ".")
			if v, err := strconv.ParseFloat(numStr, 64); err == nil && v >= 0 {
				return math.Round((v/60.0)*100) / 100
			}
		}
	}

	for _, suf := range []string{"hours", "hrs", "hr", "h"} {
		s = strings.TrimSuffix(s, suf)
	}
	s = strings.TrimSpace(s)
	s = strings.ReplaceAll(s, ",", ".")
	if s == "" {
		return 0
	}
	v, err := strconv.ParseFloat(s, 64)
	if err != nil || v < 0 {
		return 0
	}
	return math.Round(v*100) / 100
}

func cleanTaskDetail(raw string) string {
	raw = strings.ReplaceAll(raw, "\r\n", "\n")
	raw = strings.ReplaceAll(raw, "\r", "\n")
	lines := strings.Split(raw, "\n")
	parts := make([]string, 0, len(lines))
	for _, ln := range lines {
		clean := strings.Join(strings.Fields(strings.TrimSpace(ln)), " ")
		if clean != "" {
			parts = append(parts, clean)
		}
	}
	return strings.Join(parts, " · ")
}

func normalizeATA(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	up := strings.ToUpper(s)
	up = strings.TrimPrefix(up, "ATA ")
	up = strings.TrimPrefix(up, "ATA-")
	up = strings.TrimSpace(up)
	if len(up) == 1 && up[0] >= '0' && up[0] <= '9' {
		return "0" + up
	}
	// Convert 4-digit compact ATA (e.g. "2916") to "29-16"
	if len(up) == 4 && isAllDigits(up) {
		return up[:2] + "-" + up[2:]
	}
	return up
}

func isAllDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func normalizeAMOSJobType(raw, fallback string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return strings.TrimSpace(fallback)
	}
	switch strings.ToUpper(s) {
	case "LINE", "LINE MAINT", "LINE MAINTENANCE", "LM":
		return "Line"
	case "BASE", "BASE MAINT", "BASE MAINTENANCE", "BM":
		return "Base"
	case "HANGAR":
		return "Hangar"
	case "WORKSHOP", "SHOP", "COMPONENT", "CMP":
		return "Workshop"
	case "AOG":
		return "AOG"
	default:
		return s
	}
}

func normalizeAMOSCategory(raw, fallback string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return strings.TrimSpace(fallback)
	}
	switch strings.ToUpper(s) {
	case "AVIONICS", "AV", "E/A", "ELEC":
		return "B2"
	case "MECH", "MECHANIC":
		return "Mech"
	case "B1", "B1.1", "B1.2", "B1.3", "B1.4", "B2", "B2L", "B3", "A", "A1", "C":
		return strings.ToUpper(s)
	default:
		return s
	}
}

func isTrainingTask(detail string) bool {
	up := strings.ToUpper(detail)
	return strings.Contains(up, "FOR TRAINING PURPOSE") || strings.Contains(up, "TRAINING PURPOSE")
}

func applyRegPrefix(reg, prefix string) string {
	reg = strings.ToUpper(strings.TrimSpace(reg))
	prefix = strings.ToUpper(strings.TrimSpace(prefix))
	if reg == "" || prefix == "" {
		return reg
	}
	if strings.Contains(reg, "-") || strings.HasPrefix(reg, prefix) {
		return reg
	}
	// Only auto-prefix short fleet codes (e.g. AMOS 3-letter codes like "XYZ")
	if len(reg) <= 3 {
		return prefix + reg
	}
	return reg
}

func entryFingerprint(date, reg, wo, detail string) string {
	return strings.Join([]string{
		strings.TrimSpace(date),
		strings.ToUpper(strings.TrimSpace(reg)),
		strings.ToUpper(strings.TrimSpace(wo)),
		strings.ToLower(strings.TrimSpace(detail)),
	}, "\x1f")
}

func parseImportOptionsFromRequest(r *http.Request) importOptions {
	opts := importOptions{
		SkipDuplicates:       !strings.EqualFold(strings.TrimSpace(r.FormValue("skip_duplicates")), "false"),
		SyncLists:            !strings.EqualFold(strings.TrimSpace(r.FormValue("sync_lists")), "false"),
		SkipTraining:         strings.EqualFold(strings.TrimSpace(r.FormValue("skip_training")), "true"),
		DefaultCategory:      strings.TrimSpace(r.FormValue("default_category")),
		DefaultJobType:       strings.TrimSpace(r.FormValue("default_job_type")),
		DefaultTaskType:      strings.TrimSpace(r.FormValue("default_task_type")),
		DefaultPrivilege:     strings.TrimSpace(r.FormValue("default_privilege")),
		DefaultStation:       strings.ToUpper(strings.TrimSpace(r.FormValue("default_station"))),
		DefaultVerifiedBy:    strings.TrimSpace(r.FormValue("default_verified_by")),
		AircraftOverride:     strings.TrimSpace(r.FormValue("aircraft_override")),
		AircraftOverrideMode: strings.TrimSpace(r.FormValue("aircraft_override_mode")),
		RegPrefix:            strings.ToUpper(strings.TrimSpace(r.FormValue("reg_prefix"))),
	}
	if opts.AircraftOverrideMode != "replace" {
		opts.AircraftOverrideMode = "fallback"
	}
	if rawMap := strings.TrimSpace(r.FormValue("mapping")); rawMap != "" {
		var m map[string]int
		if err := json.Unmarshal([]byte(rawMap), &m); err == nil {
			opts.Mapping = m
		}
	}
	return opts
}

func mergeColumnMapping(autoMap map[string]int, override map[string]int, headerCount int) map[string]int {
	if len(override) == 0 {
		out := make(map[string]int, len(autoMap))
		for k, v := range autoMap {
			out[k] = v
		}
		return out
	}
	out := map[string]int{}
	for k, v := range override {
		if v >= 0 && v < headerCount {
			out[k] = v
		}
	}
	return out
}

func readUploadedCSV(w http.ResponseWriter, r *http.Request) ([]byte, error) {
	r.Body = http.MaxBytesReader(w, r.Body, maxCSVUploadBytes+1024*64)
	if err := r.ParseMultipartForm(maxCSVUploadBytes); err != nil {
		return nil, fmt.Errorf("File non valido o troppo grande (max 10 MB)")
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}
	file, _, err := r.FormFile("file")
	if err != nil {
		return nil, fmt.Errorf("Seleziona un file CSV da importare")
	}
	defer file.Close()

	raw, err := io.ReadAll(io.LimitReader(file, maxCSVUploadBytes+1))
	if err != nil {
		return nil, fmt.Errorf("Errore lettura file CSV")
	}
	if len(raw) > maxCSVUploadBytes {
		return nil, fmt.Errorf("Il file supera il limite di 10 MB")
	}
	return raw, nil
}

func (s *Service) loadExistingFingerprints(userID int64) map[string]struct{} {
	seen := map[string]struct{}{}
	rows, err := s.DB.Query(`SELECT entry_date, reg_marks, work_order, task_detail FROM logbook_entries WHERE user_id = ?`, userID)
	if err != nil {
		return seen
	}
	defer rows.Close()
	for rows.Next() {
		var d, reg, wo, det string
		if rows.Scan(&d, &reg, &wo, &det) == nil {
			seen[entryFingerprint(d, reg, wo, det)] = struct{}{}
		}
	}
	return seen
}

type evaluatedImportRow struct {
	Line       int
	Status     string // "ready" | "duplicate" | "training" | "error"
	Reason     string
	Entry      Entry
	RawACType  string
	RawReg     string
	IsTraining bool
}

func evaluateImportRows(table *parsedCSVTable, colMap map[string]int, opts importOptions, existingFP map[string]struct{}) ([]evaluatedImportRow, int) {
	normHeader := make([]string, len(table.Headers))
	for i, h := range table.Headers {
		normHeader[i] = normalizeHeaderKey(h)
	}

	getCell := func(row []string, field string) string {
		idx, ok := colMap[field]
		if !ok || idx < 0 || idx >= len(row) {
			return ""
		}
		return strings.TrimSpace(row[idx])
	}

	seen := make(map[string]struct{}, len(existingFP))
	for k := range existingFP {
		seen[k] = struct{}{}
	}

	skippedMeta := 0
	evaluated := make([]evaluatedImportRow, 0, len(table.Records)-table.HeaderIdx-1)

	for i, row := range table.Records[table.HeaderIdx+1:] {
		lineNum := table.HeaderIdx + i + 2 // 1-based row number in original CSV
		if isReportChromeRow(row, normHeader) {
			skippedMeta++
			continue
		}

		rawDetail := getCell(row, "task_detail")
		extraDetail := getCell(row, "task_detail_extra")
		detail := cleanTaskDetail(rawDetail)
		if extraClean := cleanTaskDetail(extraDetail); extraClean != "" {
			if detail != "" {
				detail = detail + " — " + extraClean
			} else {
				detail = extraClean
			}
		}

		rawAC := getCell(row, "aircraft_type")
		engineVal := getCell(row, "engine_type")
		aircraftVal := rawAC
		if aircraftVal != "" && engineVal != "" && !strings.Contains(aircraftVal, "(") {
			aircraftVal = fmt.Sprintf("%s (%s)", aircraftVal, engineVal)
		}
		if opts.AircraftOverride != "" {
			if opts.AircraftOverrideMode == "replace" || aircraftVal == "" {
				aircraftVal = opts.AircraftOverride
			}
		}

		rawReg := getCell(row, "reg_marks")
		regVal := applyRegPrefix(rawReg, opts.RegPrefix)

		isoDate, dateErr := parseFlexibleDate(getCell(row, "date"))
		if dateErr != nil {
			evaluated = append(evaluated, evaluatedImportRow{
				Line:      lineNum,
				Status:    "error",
				Reason:    dateErr.Error(),
				RawACType: rawAC,
				RawReg:    rawReg,
				Entry: Entry{
					Date:         getCell(row, "date"),
					AircraftType: aircraftVal,
					RegMarks:     regVal,
					TaskDetail:   detail,
					WorkOrder:    getCell(row, "work_order"),
				},
			})
			continue
		}

		taskTypeVal := getCell(row, "task_type")
		if taskTypeVal == "" {
			taskTypeVal = opts.DefaultTaskType
		}
		privVal := getCell(row, "privilege")
		if privVal == "" {
			privVal = opts.DefaultPrivilege
		}
		stationVal := getCell(row, "station")
		if stationVal == "" {
			stationVal = opts.DefaultStation
		}
		verifiedVal := getCell(row, "verified_by")
		if verifiedVal == "" {
			verifiedVal = opts.DefaultVerifiedBy
		}

		entry := Entry{
			Date:         isoDate,
			AircraftType: aircraftVal,
			RegMarks:     regVal,
			TaskDetail:   detail,
			Category:     normalizeAMOSCategory(getCell(row, "category"), opts.DefaultCategory),
			JobType:      normalizeAMOSJobType(getCell(row, "job_type"), opts.DefaultJobType),
			ATA:          normalizeATA(getCell(row, "ata")),
			WorkOrder:    getCell(row, "work_order"),
			Duration:     parseFlexibleDuration(getCell(row, "duration")),
			VerifiedBy:   verifiedVal,
			TaskType:     taskTypeVal,
			Privilege:    privVal,
			Station:      stationVal,
			Notes:        cleanTaskDetail(getCell(row, "notes")),
		}

		if err := normalizeEntry(&entry); err != nil {
			evaluated = append(evaluated, evaluatedImportRow{
				Line:      lineNum,
				Status:    "error",
				Reason:    err.Error(),
				RawACType: rawAC,
				RawReg:    rawReg,
				Entry:     entry,
			})
			continue
		}

		training := isTrainingTask(entry.TaskDetail)
		if training && opts.SkipTraining {
			evaluated = append(evaluated, evaluatedImportRow{
				Line:       lineNum,
				Status:     "training",
				Reason:     "Training task esclusa",
				Entry:      entry,
				RawACType:  rawAC,
				RawReg:     rawReg,
				IsTraining: true,
			})
			continue
		}

		fp := entryFingerprint(entry.Date, entry.RegMarks, entry.WorkOrder, entry.TaskDetail)
		if opts.SkipDuplicates {
			if _, exists := seen[fp]; exists {
				evaluated = append(evaluated, evaluatedImportRow{
					Line:       lineNum,
					Status:     "duplicate",
					Reason:     "Già presente nel Logbook",
					Entry:      entry,
					RawACType:  rawAC,
					RawReg:     rawReg,
					IsTraining: training,
				})
				continue
			}
			seen[fp] = struct{}{}
		}

		evaluated = append(evaluated, evaluatedImportRow{
			Line:       lineNum,
			Status:     "ready",
			Entry:      entry,
			RawACType:  rawAC,
			RawReg:     rawReg,
			IsTraining: training,
		})
	}

	return evaluated, skippedMeta
}

func (s *Service) handleImportPreview(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)

	raw, err := readUploadedCSV(w, r)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	table, err := parseImportTable(raw)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	opts := parseImportOptionsFromRequest(r)
	colMap := mergeColumnMapping(table.ColMap, opts.Mapping, len(table.Headers))

	res := importPreviewResult{
		DetectedFormat:  table.DetectedFormat,
		ReportMeta:      table.ReportMeta,
		Headers:         table.Headers,
		HeaderRow:       table.HeaderIdx + 1,
		Mapping:         colMap,
		DistinctACTypes: []string{},
		SampleRows:      []importPreviewRow{},
	}

	// If required columns are still unmapped, still return 200 with headers so user can map manually!
	_, hasDate := colMap["date"]
	_, hasTask := colMap["task_detail"]
	if !hasDate || !hasTask {
		if !hasDate {
			res.ErrorDetails = append(res.ErrorDetails, "Seleziona la colonna 'Date / Data' nella mappatura colonne")
		}
		if !hasTask {
			res.ErrorDetails = append(res.ErrorDetails, "Seleziona la colonna 'Description / Task Detail' nella mappatura colonne")
		}
		writeJSON(w, http.StatusOK, res)
		return
	}

	existingFP := map[string]struct{}{}
	if opts.SkipDuplicates {
		existingFP = s.loadExistingFingerprints(u.ID)
	}

	evaluated, skippedMeta := evaluateImportRows(table, colMap, opts, existingFP)
	res.SkippedMetaRows = skippedMeta
	res.TotalDataRows = len(evaluated)

	acSet := map[string]struct{}{}
	for _, ev := range evaluated {
		if ev.RawACType != "" {
			acSet[ev.RawACType] = struct{}{}
		}
		rawRegClean := strings.TrimSpace(ev.RawReg)
		if rawRegClean != "" && len(rawRegClean) <= 3 && !strings.Contains(rawRegClean, "-") {
			res.HasShortRegs = true
		}
		if ev.IsTraining {
			res.TrainingRowsFound++
		}
		switch ev.Status {
		case "ready":
			res.ReadyCount++
			res.ReadyHours += ev.Entry.Duration
		case "duplicate":
			res.SkippedDuplicates++
		case "training":
			res.SkippedTraining++
		case "error":
			res.Errors++
			if len(res.ErrorDetails) < 15 {
				res.ErrorDetails = append(res.ErrorDetails, fmt.Sprintf("Riga %d: %s", ev.Line, ev.Reason))
			}
		}
		if len(res.SampleRows) < 15 {
			res.SampleRows = append(res.SampleRows, importPreviewRow{
				Line:   ev.Line,
				Status: ev.Status,
				Reason: ev.Reason,
				Entry:  ev.Entry,
			})
		}
	}
	res.ReadyHours = math.Round(res.ReadyHours*100) / 100

	for ac := range acSet {
		res.DistinctACTypes = append(res.DistinctACTypes, ac)
	}
	sort.Strings(res.DistinctACTypes)

	writeJSON(w, http.StatusOK, res)
}

func (s *Service) handleImportCSV(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)

	raw, err := readUploadedCSV(w, r)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	table, err := parseImportTable(raw)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	opts := parseImportOptionsFromRequest(r)
	colMap := mergeColumnMapping(table.ColMap, opts.Mapping, len(table.Headers))

	if _, hasDate := colMap["date"]; !hasDate {
		writeJSONError(w, http.StatusBadRequest, "Colonna 'Date' / 'Data' non trovata nell'intestazione CSV")
		return
	}
	if _, hasTask := colMap["task_detail"]; !hasTask {
		writeJSONError(w, http.StatusBadRequest, "Colonna 'Task Detail' / 'Descrizione' non trovata nell'intestazione CSV")
		return
	}

	tx, err := s.DB.Begin()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore avvio transazione database")
		return
	}
	defer tx.Rollback()

	seen := map[string]struct{}{}
	if opts.SkipDuplicates {
		rows, err := tx.Query(`SELECT entry_date, reg_marks, work_order, task_detail FROM logbook_entries WHERE user_id = ?`, u.ID)
		if err == nil {
			for rows.Next() {
				var d, reg, wo, det string
				if rows.Scan(&d, &reg, &wo, &det) == nil {
					seen[entryFingerprint(d, reg, wo, det)] = struct{}{}
				}
			}
			rows.Close()
		}
	}

	evaluated, skippedMeta := evaluateImportRows(table, colMap, opts, seen)

	stmt, err := tx.Prepare(`
		INSERT INTO logbook_entries (
			user_id, entry_date, aircraft_type, reg_marks, task_detail,
			category, job_type, ata, work_order, duration, verified_by,
			task_type, privilege, station, notes, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore preparazione query import")
		return
	}
	defer stmt.Close()

	res := importCSVResult{
		SkippedMetaRows: skippedMeta,
		DetectedFormat:  table.DetectedFormat,
	}
	now := time.Now().Format("2006-01-02 15:04:05")
	aircraftSet := map[string]struct{}{}
	assessorSet := map[string]struct{}{}

	for _, ev := range evaluated {
		switch ev.Status {
		case "duplicate":
			res.SkippedDuplicates++
			continue
		case "training":
			res.SkippedTraining++
			continue
		case "error":
			res.Errors++
			if len(res.ErrorDetails) < 15 {
				res.ErrorDetails = append(res.ErrorDetails, fmt.Sprintf("Riga %d: %s", ev.Line, ev.Reason))
			}
			continue
		}

		entry := ev.Entry
		if _, err := stmt.Exec(
			u.ID, entry.Date, entry.AircraftType, entry.RegMarks, entry.TaskDetail,
			entry.Category, entry.JobType, entry.ATA, entry.WorkOrder, entry.Duration, entry.VerifiedBy,
			entry.TaskType, entry.Privilege, entry.Station, entry.Notes, now, now,
		); err != nil {
			res.Errors++
			if len(res.ErrorDetails) < 15 {
				res.ErrorDetails = append(res.ErrorDetails, fmt.Sprintf("Riga %d: errore salvataggio DB", ev.Line))
			}
			continue
		}

		res.Imported++
		res.TotalHours += entry.Duration
		if entry.AircraftType != "" {
			aircraftSet[entry.AircraftType] = struct{}{}
		}
		if entry.VerifiedBy != "" {
			assessorSet[entry.VerifiedBy] = struct{}{}
		}
	}
	res.TotalHours = math.Round(res.TotalHours*100) / 100

	if opts.SyncLists {
		for rawLabel := range aircraftSet {
			if label, model, engine, err := formatAircraftLabel("", "", rawLabel); err == nil {
				rExec, err := tx.Exec(
					`INSERT OR IGNORE INTO user_aircraft (user_id, label, aircraft_model, engine_type) VALUES (?, ?, ?, ?)`,
					u.ID, label, model, engine,
				)
				if err == nil {
					if n, _ := rExec.RowsAffected(); n > 0 {
						res.AircraftAdded++
					}
				}
			}
		}
		for rawLabel := range assessorSet {
			if label, fullName, authNum, err := formatAssessorLabel("", "", rawLabel); err == nil {
				rExec, err := tx.Exec(
					`INSERT OR IGNORE INTO user_assessors (user_id, label, full_name, auth_number) VALUES (?, ?, ?, ?)`,
					u.ID, label, fullName, authNum,
				)
				if err == nil {
					if n, _ := rExec.RowsAffected(); n > 0 {
						res.AssessorsAdded++
					}
				}
			}
		}
	}

	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore commit transazione import")
		return
	}

	writeJSON(w, http.StatusOK, res)
}
