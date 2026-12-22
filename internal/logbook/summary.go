package logbook

import (
	"fmt"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"avledger/internal/auth"
	"avledger/internal/pdf"
)

const totalStandardATAChapters = 48

type SummaryBucketItem struct {
	Key       string  `json:"key"`
	Count     int     `json:"count"`
	Hours     float64 `json:"hours"`
	Pct       float64 `json:"pct"`
	RegsCount int     `json:"regs_count,omitempty"`
	ATACount  int     `json:"ata_count,omitempty"`
}

type SummaryATAItem struct {
	Code  string  `json:"code"`
	Count int     `json:"count"`
	Hours float64 `json:"hours"`
}

type SummaryMonthItem struct {
	Month string  `json:"month"` // YYYY-MM
	Count int     `json:"count"`
	Hours float64 `json:"hours"`
}

type SummaryRecency struct {
	ActiveMonths int  `json:"active_months"`
	TargetMonths int  `json:"target_months"`
	Compliant    bool `json:"compliant"`
}

type SummaryQualityCheck struct {
	TotalChecked            int `json:"total_checked"`
	IncompleteTasks         int `json:"incomplete_tasks"`
	IncompleteWithoutVer    int `json:"incomplete_without_verified"`
	MissingVerified         int `json:"missing_verified"`
	MissingWorkOrder        int `json:"missing_work_order"`
	MissingATA              int `json:"missing_ata"`
	ZeroDuration            int `json:"zero_duration"`
}

type SummaryFilters struct {
	Aircraft string `json:"aircraft"`
	Category string `json:"category"`
	From     string `json:"from"`
	To       string `json:"to"`
}

type SummaryReport struct {
	Filters             SummaryFilters      `json:"filters"`
	AvailableAircraft   []string            `json:"available_aircraft"`
	AvailableCategories []string            `json:"available_categories"`
	TotalTasks          int                 `json:"total_tasks"`
	TotalHours          float64             `json:"total_hours"`
	VerifiedTasks       int                 `json:"verified_tasks"`
	CRSTasks            int                 `json:"crs_tasks"`
	DistinctAircraft    int                 `json:"distinct_aircraft"`
	DistinctRegs        int                 `json:"distinct_regs"`
	DistinctATAs        int                 `json:"distinct_atas"`
	TotalATAChapters    int                 `json:"total_ata_chapters"`
	ATACoveragePct      float64             `json:"ata_coverage_pct"`
	DateFirst           string              `json:"date_first"`
	DateLast            string              `json:"date_last"`
	ActiveMonths        int                 `json:"active_months"`
	Recency24M          SummaryRecency      `json:"recency_24m"`
	QualityCheck        SummaryQualityCheck `json:"quality_check"`
	ByAircraft          []SummaryBucketItem `json:"by_aircraft"`
	ByJobType           []SummaryBucketItem `json:"by_job_type"`
	ByCategory          []SummaryBucketItem `json:"by_category"`
	ByTaskType          []SummaryBucketItem `json:"by_task_type"`
	ByPrivilege         []SummaryBucketItem `json:"by_privilege"`
	ByAssessor          []SummaryBucketItem `json:"by_assessor"`
	TopRegs             []SummaryBucketItem `json:"top_regs"`
	ByATA               []SummaryATAItem    `json:"by_ata"`
	ByMonth             []SummaryMonthItem  `json:"by_month"`
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}

func round1(v float64) float64 {
	return math.Round(v*10) / 10
}

func ataChapter2(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	if idx := strings.IndexAny(s, "- /."); idx > 0 {
		s = s[:idx]
	}
	if len(s) >= 2 {
		s = s[:2]
	} else if len(s) == 1 {
		s = "0" + s
	}
	return s
}

func computeSummaryFromEntries(
	allEntries []Entry,
	filtered []Entry,
	engineMap map[string]string,
	filters SummaryFilters,
) SummaryReport {
	availAcSet := map[string]struct{}{}
	availCatSet := map[string]struct{}{}

	// Trailing 24-month cutoff for EASA Part-66 6-in-24M recency
	now := time.Now()
	cutoff24M := now.AddDate(-2, 0, 0).Format("2006-01-02")
	recencyMonths := map[string]struct{}{}

	acFilter := strings.TrimSpace(filters.Aircraft)
	catFilter := strings.TrimSpace(filters.Category)
	hasAcFilter := acFilter != "" && !strings.EqualFold(acFilter, "ALL")
	hasCatFilter := catFilter != "" && !strings.EqualFold(catFilter, "ALL")

	for _, e := range allEntries {
		ac := resolveAircraftLabel(e.AircraftType, engineMap)
		if ac != "" {
			availAcSet[ac] = struct{}{}
		}
		if c := strings.TrimSpace(e.Category); c != "" {
			availCatSet[c] = struct{}{}
		}
		// Compute 24M recency matching active aircraft/category scope
		if hasAcFilter && !strings.EqualFold(ac, acFilter) && !strings.EqualFold(strings.TrimSpace(e.AircraftType), acFilter) {
			continue
		}
		if hasCatFilter && !strings.EqualFold(strings.TrimSpace(e.Category), catFilter) {
			continue
		}
		if len(e.Date) >= 7 && e.Date >= cutoff24M {
			recencyMonths[e.Date[:7]] = struct{}{}
		}
	}

	availAc := make([]string, 0, len(availAcSet))
	for k := range availAcSet {
		availAc = append(availAc, k)
	}
	sort.Strings(availAc)

	availCat := make([]string, 0, len(availCatSet))
	for k := range availCatSet {
		availCat = append(availCat, k)
	}
	sort.Strings(availCat)

	type acAgg struct {
		count int
		hours float64
		regs  map[string]struct{}
		atas  map[string]struct{}
	}
	type simpleAgg struct {
		count int
		hours float64
	}

	acMap := map[string]*acAgg{}
	jobMap := map[string]*simpleAgg{}
	catMap := map[string]*simpleAgg{}
	ttMap := map[string]*simpleAgg{}
	privMap := map[string]*simpleAgg{}
	assessorMap := map[string]*simpleAgg{}
	regMap := map[string]*simpleAgg{}
	ataMap := map[string]*simpleAgg{}
	monthMap := map[string]*simpleAgg{}

	addSimple := func(m map[string]*simpleAgg, key string, hrs float64) {
		a, ok := m[key]
		if !ok {
			a = &simpleAgg{}
			m[key] = a
		}
		a.count++
		a.hours += hrs
	}

	totalHours := 0.0
	verifiedTasks := 0
	crsTasks := 0
	dateFirst := ""
	dateLast := ""
	qc := SummaryQualityCheck{TotalChecked: len(filtered)}

	for _, e := range filtered {
		missVer := strings.TrimSpace(e.VerifiedBy) == ""
		missWO := strings.TrimSpace(e.WorkOrder) == ""
		missATA := strings.TrimSpace(e.ATA) == ""
		zeroDur := e.Duration <= 0
		if missVer {
			qc.MissingVerified++
		}
		if missWO {
			qc.MissingWorkOrder++
		}
		if missATA {
			qc.MissingATA++
		}
		if zeroDur {
			qc.ZeroDuration++
		}
		if missVer || missWO || missATA || zeroDur {
			qc.IncompleteTasks++
		}
		if missWO || missATA || zeroDur {
			qc.IncompleteWithoutVer++
		}

		totalHours += e.Duration
		if e.Date != "" {
			if dateFirst == "" || e.Date < dateFirst {
				dateFirst = e.Date
			}
			if dateLast == "" || e.Date > dateLast {
				dateLast = e.Date
			}
			if len(e.Date) >= 7 {
				addSimple(monthMap, e.Date[:7], e.Duration)
			}
		}

		ac := resolveAircraftLabel(e.AircraftType, engineMap)
		if ac == "" {
			ac = "Unspecified"
		}
		aa, ok := acMap[ac]
		if !ok {
			aa = &acAgg{regs: map[string]struct{}{}, atas: map[string]struct{}{}}
			acMap[ac] = aa
		}
		aa.count++
		aa.hours += e.Duration

		reg := strings.ToUpper(strings.TrimSpace(e.RegMarks))
		if reg != "" {
			aa.regs[reg] = struct{}{}
			addSimple(regMap, reg, e.Duration)
		}

		ch := ataChapter2(e.ATA)
		if ch != "" {
			aa.atas[ch] = struct{}{}
			addSimple(ataMap, ch, e.Duration)
		}

		jt := strings.TrimSpace(e.JobType)
		if jt == "" {
			jt = "Other"
		}
		addSimple(jobMap, jt, e.Duration)

		cat := strings.TrimSpace(e.Category)
		if cat == "" {
			cat = "N/A"
		}
		addSimple(catMap, cat, e.Duration)

		tt := strings.ToUpper(strings.TrimSpace(e.TaskType))
		if tt == "" {
			tt = "N/A"
		}
		addSimple(ttMap, tt, e.Duration)

		priv := strings.TrimSpace(e.Privilege)
		if priv == "" {
			priv = "N/A"
		}
		if strings.EqualFold(priv, "CRS") {
			crsTasks++
		}
		addSimple(privMap, priv, e.Duration)

		if ver := strings.TrimSpace(e.VerifiedBy); ver != "" {
			verifiedTasks++
			addSimple(assessorMap, ver, e.Duration)
		}
	}

	totalTasks := len(filtered)
	toSortedBuckets := func(m map[string]*simpleAgg) []SummaryBucketItem {
		out := make([]SummaryBucketItem, 0, len(m))
		for k, v := range m {
			pct := 0.0
			if totalTasks > 0 {
				pct = round1(float64(v.count) * 100.0 / float64(totalTasks))
			}
			out = append(out, SummaryBucketItem{
				Key:   k,
				Count: v.count,
				Hours: round2(v.hours),
				Pct:   pct,
			})
		}
		sort.Slice(out, func(i, j int) bool {
			if out[i].Count != out[j].Count {
				return out[i].Count > out[j].Count
			}
			if out[i].Hours != out[j].Hours {
				return out[i].Hours > out[j].Hours
			}
			return out[i].Key < out[j].Key
		})
		return out
	}

	byAircraft := make([]SummaryBucketItem, 0, len(acMap))
	distinctAcCount := 0
	for k, v := range acMap {
		if k != "Unspecified" {
			distinctAcCount++
		}
		pct := 0.0
		if totalTasks > 0 {
			pct = round1(float64(v.count) * 100.0 / float64(totalTasks))
		}
		byAircraft = append(byAircraft, SummaryBucketItem{
			Key:       k,
			Count:     v.count,
			Hours:     round2(v.hours),
			Pct:       pct,
			RegsCount: len(v.regs),
			ATACount:  len(v.atas),
		})
	}
	sort.Slice(byAircraft, func(i, j int) bool {
		if byAircraft[i].Count != byAircraft[j].Count {
			return byAircraft[i].Count > byAircraft[j].Count
		}
		return byAircraft[i].Key < byAircraft[j].Key
	})

	byATA := make([]SummaryATAItem, 0, len(ataMap))
	for code, v := range ataMap {
		byATA = append(byATA, SummaryATAItem{
			Code:  code,
			Count: v.count,
			Hours: round2(v.hours),
		})
	}
	sort.Slice(byATA, func(i, j int) bool { return byATA[i].Code < byATA[j].Code })

	byMonth := make([]SummaryMonthItem, 0, len(monthMap))
	for mo, v := range monthMap {
		byMonth = append(byMonth, SummaryMonthItem{
			Month: mo,
			Count: v.count,
			Hours: round2(v.hours),
		})
	}
	sort.Slice(byMonth, func(i, j int) bool { return byMonth[i].Month < byMonth[j].Month })

	ataPct := round1(float64(len(byATA)) * 100.0 / float64(totalStandardATAChapters))
	if ataPct > 100 {
		ataPct = 100
	}

	return SummaryReport{
		Filters:             filters,
		AvailableAircraft:   availAc,
		AvailableCategories: availCat,
		TotalTasks:          totalTasks,
		TotalHours:          round2(totalHours),
		VerifiedTasks:       verifiedTasks,
		CRSTasks:            crsTasks,
		DistinctAircraft:    distinctAcCount,
		DistinctRegs:        len(regMap),
		DistinctATAs:        len(byATA),
		TotalATAChapters:    totalStandardATAChapters,
		ATACoveragePct:      ataPct,
		DateFirst:           dateFirst,
		DateLast:            dateLast,
		ActiveMonths:        len(byMonth),
		Recency24M: SummaryRecency{
			ActiveMonths: len(recencyMonths),
			TargetMonths: 6,
			Compliant:    len(recencyMonths) >= 6,
		},
		QualityCheck: qc,
		ByAircraft:   byAircraft,
		ByJobType:   toSortedBuckets(jobMap),
		ByCategory:  toSortedBuckets(catMap),
		ByTaskType:  toSortedBuckets(ttMap),
		ByPrivilege: toSortedBuckets(privMap),
		ByAssessor:  toSortedBuckets(assessorMap),
		TopRegs:     toSortedBuckets(regMap),
		ByATA:       byATA,
		ByMonth:     byMonth,
	}
}

func (s *Service) buildSummary(userID int64, filters SummaryFilters) (SummaryReport, []Entry, map[string]string, error) {
	allEntries, err := s.queryEntries(userID, filterParams{Sort: "date_asc"})
	if err != nil {
		return SummaryReport{}, nil, nil, err
	}
	engineMap := s.buildAircraftEngineMap(userID)

	acFilter := strings.TrimSpace(filters.Aircraft)
	catFilter := strings.TrimSpace(filters.Category)
	from := strings.TrimSpace(filters.From)
	to := strings.TrimSpace(filters.To)

	hasAc := acFilter != "" && !strings.EqualFold(acFilter, "ALL")
	hasCat := catFilter != "" && !strings.EqualFold(catFilter, "ALL")

	filtered := make([]Entry, 0, len(allEntries))
	for _, e := range allEntries {
		if hasAc {
			resolved := resolveAircraftLabel(e.AircraftType, engineMap)
			if !strings.EqualFold(resolved, acFilter) && !strings.EqualFold(strings.TrimSpace(e.AircraftType), acFilter) {
				continue
			}
		}
		if hasCat && !strings.EqualFold(strings.TrimSpace(e.Category), catFilter) {
			continue
		}
		if from != "" && e.Date < from {
			continue
		}
		if to != "" && e.Date > to {
			continue
		}
		filtered = append(filtered, e)
	}

	cleanFilters := SummaryFilters{
		Aircraft: acFilter,
		Category: catFilter,
		From:     from,
		To:       to,
	}
	rep := computeSummaryFromEntries(allEntries, filtered, engineMap, cleanFilters)
	return rep, filtered, engineMap, nil
}

func summaryReportToPDFData(rep SummaryReport, u *auth.User, q url.Values) pdf.Part66SummaryData {
	name := strings.TrimSpace(q.Get("name"))
	if name == "" && !q.Has("name") && u != nil {
		name = u.FullName
	}
	licence := strings.TrimSpace(q.Get("licence"))
	if licence == "" && !q.Has("licence") && u != nil {
		licence = u.LicenceNumber
	}
	org := strings.TrimSpace(q.Get("org"))
	if org == "" && !q.Has("org") && u != nil {
		org = u.Organization
	}
	exportDate := strings.TrimSpace(q.Get("export_date"))
	lang := strings.TrimSpace(q.Get("lang"))
	if lang == "" {
		lang = "en"
	}
	purpose := strings.TrimSpace(q.Get("purpose"))
	if purpose == "" {
		purpose = "Part-66 Maintenance Experience Summary"
	}

	toPDFBuckets := func(in []SummaryBucketItem, withScope bool) []pdf.SummaryBucket {
		out := make([]pdf.SummaryBucket, 0, len(in))
		for _, b := range in {
			extra := ""
			if withScope {
				extra = fmt.Sprintf("%d regs / %d ATA", b.RegsCount, b.ATACount)
			}
			out = append(out, pdf.SummaryBucket{
				Key:   b.Key,
				Count: b.Count,
				Hours: b.Hours,
				Extra: extra,
			})
		}
		return out
	}

	atas := make([]pdf.SummaryATACount, 0, len(rep.ByATA))
	for _, a := range rep.ByATA {
		atas = append(atas, pdf.SummaryATACount{
			Code:  a.Code,
			Count: a.Count,
			Hours: a.Hours,
		})
	}

	months := make([]pdf.SummaryMonthCount, 0, len(rep.ByMonth))
	for _, m := range rep.ByMonth {
		months = append(months, pdf.SummaryMonthCount{
			Month: m.Month,
			Count: m.Count,
			Hours: m.Hours,
		})
	}

	dateFrom := rep.Filters.From
	if dateFrom == "" {
		dateFrom = rep.DateFirst
	}
	dateTo := rep.Filters.To
	if dateTo == "" {
		dateTo = rep.DateLast
	}

	acLabel := rep.Filters.Aircraft
	if strings.EqualFold(acLabel, "ALL") {
		acLabel = ""
	}
	catLabel := rep.Filters.Category
	if strings.EqualFold(catLabel, "ALL") {
		catLabel = ""
	}

	return pdf.Part66SummaryData{
		EngineerName:     name,
		LicenceNumber:    licence,
		Organization:     org,
		ExportDate:       exportDate,
		Lang:             lang,
		Purpose:          purpose,
		AircraftFilter:   acLabel,
		CategoryFilter:   catLabel,
		DateFrom:         dateFrom,
		DateTo:           dateTo,
		TotalTasks:       rep.TotalTasks,
		TotalHours:       rep.TotalHours,
		VerifiedTasks:    rep.VerifiedTasks,
		CRSTasks:         rep.CRSTasks,
		DistinctAircraft: rep.DistinctAircraft,
		DistinctRegs:     rep.DistinctRegs,
		DistinctATAs:     rep.DistinctATAs,
		ActiveMonths:     rep.ActiveMonths,
		Recency24MMonths: rep.Recency24M.ActiveMonths,
		Recency24MTarget: rep.Recency24M.TargetMonths,
		ByJobType:        toPDFBuckets(rep.ByJobType, false),
		ByCategory:       toPDFBuckets(rep.ByCategory, false),
		ByTaskType:       toPDFBuckets(rep.ByTaskType, false),
		ByPrivilege:      toPDFBuckets(rep.ByPrivilege, false),
		ByAircraft:       toPDFBuckets(rep.ByAircraft, true),
		ByAssessor:       toPDFBuckets(rep.ByAssessor, false),
		ByATA:            atas,
		ByMonth:          months,
	}
}

func (s *Service) handleSummary(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	q := r.URL.Query()
	filters := SummaryFilters{
		Aircraft: strings.TrimSpace(q.Get("aircraft")),
		Category: strings.TrimSpace(q.Get("category")),
		From:     strings.TrimSpace(q.Get("from")),
		To:       strings.TrimSpace(q.Get("to")),
	}
	rep, _, _, err := s.buildSummary(u.ID, filters)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore calcolo riepilogo Part-66")
		return
	}
	writeJSON(w, http.StatusOK, rep)
}

func (s *Service) handleExportSummaryPDF(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	q := r.URL.Query()
	filters := SummaryFilters{
		Aircraft: strings.TrimSpace(q.Get("aircraft")),
		Category: strings.TrimSpace(q.Get("category")),
		From:     strings.TrimSpace(q.Get("from")),
		To:       strings.TrimSpace(q.Get("to")),
	}
	rep, entries, engineMap, err := s.buildSummary(u.ID, filters)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore generazione PDF riepilogo Part-66")
		return
	}

	coverData := summaryReportToPDFData(rep, u, q)
	includeLogbook := strings.EqualFold(q.Get("include_logbook"), "true") || q.Get("include_logbook") == "1"

	var pdfBytes []byte
	filename := fmt.Sprintf("AVLedger_Part66_Summary_%s.pdf", time.Now().Format("2006-01-02"))

	if includeLogbook {
		rows := make([]pdf.LogbookRow, 0, len(entries))
		for _, e := range entries {
			rows = append(rows, pdf.LogbookRow{
				Date:         e.Date,
				AircraftType: resolveAircraftLabel(e.AircraftType, engineMap),
				RegMarks:     e.RegMarks,
				TaskDetail:   e.TaskDetail,
				Category:     e.Category,
				JobType:      e.JobType,
				ATA:          e.ATA,
				WorkOrder:    e.WorkOrder,
				Duration:     e.Duration,
				VerifiedBy:   e.VerifiedBy,
			})
		}
		pad := true
		if strings.EqualFold(q.Get("pad"), "false") || q.Get("pad") == "0" {
			pad = false
		}
		hideStamp := strings.EqualFold(q.Get("hide_stamp"), "true") || q.Get("hide_stamp") == "1"
		pdfBytes = pdf.GenerateLogbookPDF(rows, pdf.LogbookOptions{
			EngineerName:    coverData.EngineerName,
			LicenceNumber:   coverData.LicenceNumber,
			ExportDate:      coverData.ExportDate,
			PadEmptyRows:    pad,
			HideStampColumn: hideStamp,
			CoverSheet:      &coverData,
		})
		filename = fmt.Sprintf("AVLedger_Part66_Package_%s.pdf", time.Now().Format("2006-01-02"))
	} else {
		pdfBytes = pdf.GeneratePart66SummaryPDF(coverData)
	}

	disposition := "attachment"
	if strings.EqualFold(q.Get("inline"), "true") || q.Get("inline") == "1" {
		disposition = "inline"
	}

	w.Header().Set("Content-Type", pdfResponseContentType(r, disposition))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Vary", "Cookie, User-Agent")
	if disposition == "attachment" {
		w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
	}
	w.Header().Set("Content-Disposition", fmt.Sprintf(`%s; filename="%s"`, disposition, filename))
	w.Header().Set("Content-Length", strconv.Itoa(len(pdfBytes)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(pdfBytes)
}
