package pdf

import (
	"fmt"
	"math"
	"strings"
	"time"
)

// RosterDayRow represents one calendar day in the monthly timesheet PDF (combining multi-shift entries).
type RosterDayRow struct {
	Date        string // YYYY-MM-DD
	Weekday     string // e.g. Lun / Mon
	IsWeekend   bool
	ShiftCodes  string // e.g. "D + OT" or "OFF" or "-"
	Description string // e.g. "Day Shift (07:00-19:00) + Overtime (19:00-22:00)"
	BaseHours   float64
	OTHours     float64
	TotalHours  float64
	DayPay      float64
	Notes       string
}

type RosterBreakdownRow struct {
	Code  string
	Name  string
	Count int
	Hours float64
	Pay   float64
}

type RosterWeekRow struct {
	Label      string // W1..W6
	Range      string // 01/12-06/12
	WorkShifts int
	TotalHours float64
	TotalPay   float64
}

type RosterReportData struct {
	Year           int
	Month          int
	Lang           string // "it" | "en" | "es"
	EngineerName   string
	LicenceNumber  string
	Organization   string
	ExportDate     string // DD/MM/YYYY
	IncludePay     bool
	WorkShifts     int
	NightShifts    int
	OffDays        int
	LeaveDays      int
	SickDays       int
	AOGDays        int
	TravellingDays int
	BaseHours      float64
	OvertimeHours  float64
	TotalHours     float64
	TotalPay       float64
	ScheduledDays  int
	TotalMonthDays int
	Days           []RosterDayRow
	Breakdown      []RosterBreakdownRow
	Weeks          []RosterWeekRow
}

const (
	rosPageW     = 595.28 // A4 Portrait width (210mm)
	rosPageH     = 841.89 // A4 Portrait height (297mm)
	rosMarginX   = 28.0
	rosContentW  = rosPageW - rosMarginX*2 // 539.28 pt
	rosFooterTop = 62.0
)

var (
	colorWeekendBg = RGB{0.965, 0.945, 0.910} // warm soft tint for Sat/Sun
	colorTotalsBg  = RGB{0.835, 0.875, 0.915} // #D5DFE9
	colorKpiBg     = RGB{0.945, 0.961, 0.976} // #F1F5F9
	colorAmberText = RGB{0.680, 0.360, 0.020} // legible print amber/brown for OT
	colorGreenText = RGB{0.080, 0.440, 0.180} // legible print green for pay
)

var monthsIT = []string{
	"GENNAIO", "FEBBRAIO", "MARZO", "APRILE", "MAGGIO", "GIUGNO",
	"LUGLIO", "AGOSTO", "SETTEMBRE", "OTTOBRE", "NOVEMBRE", "DICEMBRE",
}

var monthsEN = []string{
	"JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE",
	"JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER",
}

var monthsES = []string{
	"ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO",
	"JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE",
}

func fmtHoursPDF(h float64) string {
	if h <= 0 {
		return "-"
	}
	return formatDuration(h) + "h"
}

func fmtMoneyPDF(v float64, lang string) string {
	if math.Abs(v) < 0.005 {
		return "-"
	}
	neg := v < 0
	if neg {
		v = -v
	}
	raw := fmt.Sprintf("%.2f", v)
	parts := strings.Split(raw, ".")
	intPart, decPart := parts[0], parts[1]

	// Insert thousands separators
	var grouped strings.Builder
	rem := len(intPart) % 3
	if rem > 0 {
		grouped.WriteString(intPart[:rem])
	}
	sep := "."
	decSep := ","
	if strings.EqualFold(lang, "en") {
		sep = ","
		decSep = "."
	}
	for i := rem; i < len(intPart); i += 3 {
		if grouped.Len() > 0 {
			grouped.WriteString(sep)
		}
		grouped.WriteString(intPart[i : i+3])
	}
	prefix := "€ "
	if neg {
		prefix = "-€ "
	}
	return prefix + grouped.String() + decSep + decPart
}

func rosL(lang, it, en, es string) string {
	switch strings.ToLower(lang) {
	case "en":
		return en
	case "es":
		return es
	default:
		return it
	}
}

type rosCol struct {
	Title string
	Width float64
	Align string // "left" | "center" | "right"
	Font  string
	Size  float64
}

func rosterColumns(lang string, includePay bool) []rosCol {
	if includePay {
		return []rosCol{
			{Title: rosL(lang, "DATA", "DATE", "FECHA"), Width: 54.0, Align: "center", Font: FontRegular, Size: 7.0},
			{Title: rosL(lang, "TURNO", "SHIFT", "TURNO"), Width: 52.0, Align: "center", Font: FontBold, Size: 7.0},
			{Title: rosL(lang, "DESCRIZIONE / ORARI", "DESCRIPTION / TIMES", "DESCRIPCIÓN / HORARIO"), Width: 146.0, Align: "left", Font: FontRegular, Size: 6.7},
			{Title: "BASE", Width: 38.0, Align: "center", Font: FontRegular, Size: 7.0},
			{Title: "OT", Width: 34.0, Align: "center", Font: FontBold, Size: 7.0},
			{Title: "TOT", Width: 38.0, Align: "center", Font: FontBold, Size: 7.0},
			{Title: rosL(lang, "TOTALE €", "PAY €", "IMPORTE €"), Width: 58.0, Align: "right", Font: FontRegular, Size: 6.9},
			{Title: rosL(lang, "NOTE", "NOTES", "NOTAS"), Width: 119.28, Align: "left", Font: FontOblique, Size: 6.5},
		}
	}
	return []rosCol{
		{Title: rosL(lang, "DATA", "DATE", "FECHA"), Width: 58.0, Align: "center", Font: FontRegular, Size: 7.2},
		{Title: rosL(lang, "TURNO", "SHIFT", "TURNO"), Width: 58.0, Align: "center", Font: FontBold, Size: 7.2},
		{Title: rosL(lang, "DESCRIZIONE / ORARI", "DESCRIPTION / TIMES", "DESCRIPCIÓN / HORARIO"), Width: 176.0, Align: "left", Font: FontRegular, Size: 6.9},
		{Title: "BASE", Width: 40.0, Align: "center", Font: FontRegular, Size: 7.2},
		{Title: "OT", Width: 38.0, Align: "center", Font: FontBold, Size: 7.2},
		{Title: "TOT", Width: 42.0, Align: "center", Font: FontBold, Size: 7.2},
		{Title: rosL(lang, "NOTE", "NOTES", "NOTAS"), Width: 127.28, Align: "left", Font: FontOblique, Size: 6.7},
	}
}

type preparedRosterRow struct {
	cells     [][]string
	height    float64
	isWeekend bool
	hasOT     bool
	hasPay    bool
}

func prepareRosterDayRow(r RosterDayRow, cols []rosCol, lang string, includePay bool) preparedRosterRow {
	dispDate := r.Date
	if len(r.Date) == 10 {
		dispDate = fmt.Sprintf("%s/%s %s", r.Date[8:10], r.Date[5:7], r.Weekday)
	}
	codes := strings.TrimSpace(r.ShiftCodes)
	if codes == "" {
		codes = "-"
	}
	var values []string
	if includePay {
		values = []string{
			dispDate,
			codes,
			strings.TrimSpace(r.Description),
			fmtHoursPDF(r.BaseHours),
			fmtHoursPDF(r.OTHours),
			fmtHoursPDF(r.TotalHours),
			fmtMoneyPDF(r.DayPay, lang),
			strings.TrimSpace(r.Notes),
		}
	} else {
		values = []string{
			dispDate,
			codes,
			strings.TrimSpace(r.Description),
			fmtHoursPDF(r.BaseHours),
			fmtHoursPDF(r.OTHours),
			fmtHoursPDF(r.TotalHours),
			strings.TrimSpace(r.Notes),
		}
	}

	const baseRowH = 15.2
	const lineH = 8.0
	const padX = 3.2
	const padY = 3.0

	cells := make([][]string, len(cols))
	maxH := baseRowH
	for i, col := range cols {
		val := values[i]
		if val == "" {
			continue
		}
		lines := WrapText(val, col.Font, col.Size, col.Width-padX*2)
		if len(lines) > 3 {
			lines = lines[:3]
			lines[2] = truncateWithEllipsis(lines[2], col.Font, col.Size, col.Width-padX*2)
		}
		cells[i] = lines
		needed := float64(len(lines))*lineH + padY*2
		if needed > maxH {
			maxH = needed
		}
	}
	return preparedRosterRow{
		cells:     cells,
		height:    maxH,
		isWeekend: r.IsWeekend,
		hasOT:     r.OTHours > 0,
		hasPay:    r.DayPay > 0,
	}
}

func truncateWithEllipsis(s, font string, size, maxW float64) string {
	if MeasureText(s, font, size) <= maxW {
		return s
	}
	runes := []rune(s)
	for len(runes) > 1 {
		runes = runes[:len(runes)-1]
		cand := string(runes) + "..."
		if MeasureText(cand, font, size) <= maxW {
			return cand
		}
	}
	return "..."
}

// GenerateRosterMonthlyPDF generates an A4 Portrait monthly timesheet & overtime report PDF.
func GenerateRosterMonthlyPDF(data RosterReportData) []byte {
	lang := strings.ToLower(strings.TrimSpace(data.Lang))
	if lang != "en" && lang != "es" {
		lang = "it"
	}
	exportDate := strings.TrimSpace(data.ExportDate)
	if exportDate == "" {
		exportDate = time.Now().Format("02/01/2006")
	} else {
		exportDate = formatDisplayDate(exportDate)
	}

	cols := rosterColumns(lang, data.IncludePay)
	prepRows := make([]preparedRosterRow, 0, len(data.Days))
	for _, d := range data.Days {
		prepRows = append(prepRows, prepareRosterDayRow(d, cols, lang, data.IncludePay))
	}

	const headerH = 19.0
	const totalsRowH = 18.0
	const firstPageTableTopY = 706.0
	const nextPageTableTopY = 770.0
	const minTableBotY = rosFooterTop + 14.0

	// Split table rows across pages if needed
	type pageSlice struct {
		rows          []preparedRosterRow
		tableTopY     float64
		showTotalsRow bool
	}
	var slices []pageSlice
	idx := 0
	for {
		topY := nextPageTableTopY
		if len(slices) == 0 {
			topY = firstPageTableTopY
		}
		avail := topY - headerH - minTableBotY
		var cur []preparedRosterRow
		used := 0.0
		for idx < len(prepRows) {
			rh := prepRows[idx].height
			// Reserve space for totals row if this is the last row
			extra := 0.0
			if idx == len(prepRows)-1 {
				extra = totalsRowH
			}
			if len(cur) > 0 && used+rh+extra > avail {
				break
			}
			cur = append(cur, prepRows[idx])
			used += rh
			idx++
		}
		isLast := idx >= len(prepRows)
		slices = append(slices, pageSlice{
			rows:          cur,
			tableTopY:     topY,
			showTotalsRow: isLast,
		})
		if isLast {
			break
		}
	}

	// Calculate height needed for the breakdown + weekly summary block
	summaryH := calcSummaryBlockHeight(data)

	// Check whether summary block fits on the last table page or needs an extra page
	lastSlice := slices[len(slices)-1]
	lastUsed := 0.0
	for _, r := range lastSlice.rows {
		lastUsed += r.height
	}
	if lastSlice.showTotalsRow {
		lastUsed += totalsRowH
	}
	lastTableBotY := lastSlice.tableTopY - headerH - lastUsed
	summaryOnNewPage := summaryH > 0 && (lastTableBotY-10.0-summaryH < rosFooterTop+8.0)

	totalPages := len(slices)
	if summaryOnNewPage {
		totalPages++
	}

	doc := NewDocument(rosPageW, rosPageH)

	for pi, sl := range slices {
		pg := doc.AddPage()
		if pi == 0 {
			drawRosterPageHeader(pg, data, lang, true)
			drawRosterKPIStrip(pg, data, lang)
		} else {
			drawRosterPageHeader(pg, data, lang, false)
		}

		tableBotY := drawRosterTable(pg, cols, sl.rows, sl.tableTopY, headerH, sl.showTotalsRow, totalsRowH, data, lang)

		if pi == len(slices)-1 && !summaryOnNewPage && summaryH > 0 {
			drawRosterSummaryBlock(pg, data, lang, tableBotY-10.0)
		}
		drawRosterFooter(pg, data, lang, exportDate, pi+1, totalPages)
	}

	if summaryOnNewPage {
		pg := doc.AddPage()
		drawRosterPageHeader(pg, data, lang, false)
		drawRosterSummaryBlock(pg, data, lang, nextPageTableTopY)
		drawRosterFooter(pg, data, lang, exportDate, totalPages, totalPages)
	}

	return doc.Bytes()
}

func drawRosterPageHeader(pg *Page, data RosterReportData, lang string, full bool) {
	mIdx := data.Month - 1
	if mIdx < 0 || mIdx > 11 {
		mIdx = 0
	}
	mName := monthsIT[mIdx]
	switch lang {
	case "en":
		mName = monthsEN[mIdx]
	case "es":
		mName = monthsES[mIdx]
	}

	title := rosL(lang, "FOGLIO ORE MENSILE · ROSTER", "MONTHLY TIMESHEET · ROSTER", "PARTE DE HORAS MENSUAL · ROSTER")
	pg.DrawText(rosMarginX, 804.0, title, FontBold, 12.0, colorTitle)
	pg.DrawText(rosMarginX, 789.0, fmt.Sprintf("%s %d", mName, data.Year), FontBold, 9.5, colorLogoBar)

	if full {
		var meta []string
		if strings.TrimSpace(data.EngineerName) != "" {
			meta = append(meta, strings.TrimSpace(data.EngineerName))
		}
		if strings.TrimSpace(data.LicenceNumber) != "" {
			meta = append(meta, "AML "+strings.TrimSpace(data.LicenceNumber))
		}
		if strings.TrimSpace(data.Organization) != "" {
			meta = append(meta, strings.TrimSpace(data.Organization))
		}
		if len(meta) > 0 {
			pg.DrawText(rosMarginX, 775.5, strings.Join(meta, "  |  "), FontRegular, 8.0, colorDeclare)
		}
	}

	// AVL brand mark on the right
	xRight := rosPageW - rosMarginX
	logoText := "AVL"
	logoSize := 19.0
	logoW := MeasureText(logoText, FontBold, logoSize)
	pg.DrawTextRight(xRight, 799.0, logoText, FontBold, logoSize, colorTitle)
	pg.FillRect(xRight-logoW-1.0, 790.5, logoW+2.0, 2.2, colorLogoBar)
}

func drawRosterKPIStrip(pg *Page, data RosterReportData, lang string) {
	const topY = 764.0
	const boxH = 44.0
	const botY = topY - boxH
	const gap = 8.0
	boxW := (rosContentW - gap*3) / 4.0

	type kpiBox struct {
		Label string
		Value string
		Sub   string
		Color RGB
	}

	var shiftSubParts []string
	if data.NightShifts > 0 {
		shiftSubParts = append(shiftSubParts, fmt.Sprintf("%d %s", data.NightShifts, rosL(lang, "Notti", "Nights", "Noches")))
	}
	if data.OffDays > 0 {
		shiftSubParts = append(shiftSubParts, fmt.Sprintf("%d OFF", data.OffDays))
	}
	if data.LeaveDays > 0 {
		shiftSubParts = append(shiftSubParts, fmt.Sprintf("%d %s", data.LeaveDays, rosL(lang, "Ferie", "Leave", "Vac.")))
	}
	if data.SickDays > 0 {
		shiftSubParts = append(shiftSubParts, fmt.Sprintf("%d %s", data.SickDays, rosL(lang, "Mal.", "Sick", "Baja")))
	}
	if len(shiftSubParts) == 0 {
		shiftSubParts = append(shiftSubParts, rosL(lang, "Giorni operativi", "Operational days", "Días operativos"))
	}

	otColor := colorTitle
	if data.OvertimeHours > 0 {
		otColor = colorAmberText
	}

	box4 := kpiBox{
		Label: rosL(lang, "GIORNI PIANIFICATI", "SCHEDULED DAYS", "DÍAS PLANIFICADOS"),
		Value: fmt.Sprintf("%d / %d", data.ScheduledDays, data.TotalMonthDays),
		Sub:   rosL(lang, "Copertura mese", "Month coverage", "Cobertura mensual"),
		Color: colorTitle,
	}
	if data.IncludePay {
		payVal := fmtMoneyPDF(data.TotalPay, lang)
		if payVal == "-" {
			payVal = fmtMoneyPDF(0.0, lang)
		}
		box4 = kpiBox{
			Label: rosL(lang, "TOTALE STIMATO", "EST. EARNINGS", "TOTAL ESTIMADO"),
			Value: payVal,
			Sub:   rosL(lang, "Base + Straordinari", "Base + Overtime", "Base + Horas extra"),
			Color: colorGreenText,
		}
	}

	boxes := []kpiBox{
		{
			Label: rosL(lang, "ORE TOTALI", "TOTAL HOURS", "HORAS TOTALES"),
			Value: fmt.Sprintf("%s h", formatDurationOrZero(data.TotalHours)),
			Sub:   fmt.Sprintf("%sh base + %sh OT", formatDurationOrZero(data.BaseHours), formatDurationOrZero(data.OvertimeHours)),
			Color: colorTitle,
		},
		{
			Label: rosL(lang, "TURNI LAVORATI", "WORK SHIFTS", "TURNOS TRABAJADOS"),
			Value: fmt.Sprintf("%d", data.WorkShifts),
			Sub:   strings.Join(shiftSubParts, " · "),
			Color: colorTitle,
		},
		{
			Label: rosL(lang, "STRAORDINARI (OT)", "OVERTIME (OT)", "HORAS EXTRA (OT)"),
			Value: fmt.Sprintf("%s h", formatDurationOrZero(data.OvertimeHours)),
			Sub:   rosL(lang, "Inclusi nel totale", "Included in total", "Incluidas en el total"),
			Color: otColor,
		},
		box4,
	}

	for i, b := range boxes {
		x := rosMarginX + float64(i)*(boxW+gap)
		pg.FillRect(x, botY, boxW, boxH, colorKpiBg)
		pg.StrokeRect(x, botY, boxW, boxH, colorBorder, 0.55)
		pg.FillRect(x, topY-2.2, boxW, 2.2, colorLogoBar)

		pg.DrawText(x+7.0, topY-12.5, b.Label, FontBold, 6.4, colorFooterDim)
		pg.DrawText(x+7.0, topY-27.5, b.Value, FontBold, 11.5, b.Color)
		subTxt := truncateWithEllipsis(b.Sub, FontRegular, 6.4, boxW-14.0)
		pg.DrawText(x+7.0, botY+5.0, subTxt, FontRegular, 6.4, colorDeclare)
	}
}

func formatDurationOrZero(h float64) string {
	if h <= 0 {
		return "0"
	}
	return formatDuration(h)
}

func drawRosterTable(
	pg *Page,
	cols []rosCol,
	rows []preparedRosterRow,
	topY, headerH float64,
	showTotals bool,
	totalsH float64,
	data RosterReportData,
	lang string,
) float64 {
	// Header row
	headerBotY := topY - headerH
	pg.FillRect(rosMarginX, headerBotY, rosContentW, headerH, colorHeaderBg)

	x := rosMarginX
	for i, col := range cols {
		if col.Align == "left" {
			pg.DrawText(x+3.5, headerBotY+headerH/2.0-2.5, col.Title, FontBold, 6.8, colorHeaderText)
		} else if col.Align == "right" {
			pg.DrawTextRight(x+col.Width-3.5, headerBotY+headerH/2.0-2.5, col.Title, FontBold, 6.8, colorHeaderText)
		} else {
			pg.DrawTextCentered(x+col.Width/2.0, headerBotY+headerH/2.0-2.5, col.Title, FontBold, 6.8, colorHeaderText)
		}
		if i > 0 {
			pg.DrawLine(x, headerBotY, x, topY, colorBorder, 0.55)
		}
		x += col.Width
	}
	pg.StrokeRect(rosMarginX, headerBotY, rosContentW, headerH, colorBorder, 0.65)

	// Data rows
	yTop := headerBotY
	rowBottoms := make([]float64, 0, len(rows)+1)
	const lineH = 8.0
	const padX = 3.2

	for ri, pr := range rows {
		yBot := yTop - pr.height
		rowBottoms = append(rowBottoms, yBot)

		bg := colorWhite
		if pr.isWeekend {
			bg = colorWeekendBg
		} else if ri%2 == 1 {
			bg = colorRowAlt
		}
		pg.FillRect(rosMarginX, yBot, rosContentW, pr.height, bg)

		cx := rosMarginX
		for ci, col := range cols {
			lines := pr.cells[ci]
			if len(lines) > 0 {
				txtColor := colorBodyText
				if ci == 4 && pr.hasOT {
					txtColor = colorAmberText
				} else if data.IncludePay && ci == 6 && pr.hasPay {
					txtColor = colorGreenText
				}
				blockH := float64(len(lines)-1) * lineH
				firstBase := yBot + pr.height/2.0 + blockH/2.0 - col.Size*0.33
				for li, ln := range lines {
					ly := firstBase - float64(li)*lineH
					switch col.Align {
					case "left":
						pg.DrawText(cx+padX, ly, ln, col.Font, col.Size, txtColor)
					case "right":
						pg.DrawTextRight(cx+col.Width-padX, ly, ln, col.Font, col.Size, txtColor)
					default:
						pg.DrawTextCentered(cx+col.Width/2.0, ly, ln, col.Font, col.Size, txtColor)
					}
				}
			}
			cx += col.Width
		}
		yTop = yBot
	}

	// Totals footer row
	if showTotals {
		yBot := yTop - totalsH
		rowBottoms = append(rowBottoms, yBot)
		pg.FillRect(rosMarginX, yBot, rosContentW, totalsH, colorTotalsBg)

		var totVals []string
		if data.IncludePay {
			totVals = []string{
				rosL(lang, "TOTALI", "TOTALS", "TOTALES"),
				fmt.Sprintf("%d %s", data.WorkShifts, rosL(lang, "turni", "sh.", "turnos")),
				rosL(lang, "Riepilogo mensile ore & importi", "Monthly hours & earnings summary", "Resumen mensual de horas e importes"),
				fmt.Sprintf("%sh", formatDurationOrZero(data.BaseHours)),
				fmt.Sprintf("%sh", formatDurationOrZero(data.OvertimeHours)),
				fmt.Sprintf("%sh", formatDurationOrZero(data.TotalHours)),
				fmtMoneyPDF(data.TotalPay, lang),
				"",
			}
		} else {
			totVals = []string{
				rosL(lang, "TOTALI", "TOTALS", "TOTALES"),
				fmt.Sprintf("%d %s", data.WorkShifts, rosL(lang, "turni", "sh.", "turnos")),
				rosL(lang, "Riepilogo mensile ore", "Monthly hours summary", "Resumen mensual de horas"),
				fmt.Sprintf("%sh", formatDurationOrZero(data.BaseHours)),
				fmt.Sprintf("%sh", formatDurationOrZero(data.OvertimeHours)),
				fmt.Sprintf("%sh", formatDurationOrZero(data.TotalHours)),
				"",
			}
		}

		cx := rosMarginX
		baseY := yBot + totalsH/2.0 - 2.6
		for ci, col := range cols {
			val := totVals[ci]
			if val != "" {
				clr := colorHeaderText
				if ci == 4 && data.OvertimeHours > 0 {
					clr = colorAmberText
				} else if data.IncludePay && ci == 6 && data.TotalPay > 0 {
					clr = colorGreenText
				}
				switch col.Align {
				case "left":
					pg.DrawText(cx+padX, baseY, val, FontBold, 7.1, clr)
				case "right":
					pg.DrawTextRight(cx+col.Width-padX, baseY, val, FontBold, 7.2, clr)
				default:
					pg.DrawTextCentered(cx+col.Width/2.0, baseY, val, FontBold, 7.1, clr)
				}
			}
			cx += col.Width
		}
		yTop = yBot
	}

	// Grid borders on top of fills
	finalBotY := yTop
	bodyH := headerBotY - finalBotY
	if bodyH > 0 {
		for i := 0; i < len(rowBottoms)-1; i++ {
			lw := 0.45
			if showTotals && i == len(rowBottoms)-2 {
				lw = 0.75
			}
			pg.DrawLine(rosMarginX, rowBottoms[i], rosMarginX+rosContentW, rowBottoms[i], colorBorder, lw)
		}
		cx := rosMarginX
		for ci, col := range cols {
			if ci > 0 {
				pg.DrawLine(cx, finalBotY, cx, headerBotY, colorBorder, 0.45)
			}
			cx += col.Width
		}
		pg.StrokeRect(rosMarginX, finalBotY, rosContentW, bodyH, colorBorder, 0.65)
	}

	return finalBotY
}

func calcSummaryBlockHeight(data RosterReportData) float64 {
	if len(data.Breakdown) == 0 && len(data.Weeks) == 0 {
		return 0
	}
	leftRows := len(data.Breakdown)
	if leftRows > 8 {
		leftRows = 8
	}
	rightRows := len(data.Weeks)
	maxRows := leftRows
	if rightRows > maxRows {
		maxRows = rightRows
	}
	if maxRows < 1 {
		maxRows = 1
	}
	return 22.0 + float64(maxRows)*11.5 + 8.0
}

func drawRosterSummaryBlock(pg *Page, data RosterReportData, lang string, topY float64) {
	h := calcSummaryBlockHeight(data)
	if h <= 0 {
		return
	}
	botY := topY - h
	const gap = 10.0
	leftW := rosContentW*0.54 - gap/2.0
	rightW := rosContentW*0.46 - gap/2.0
	rightX := rosMarginX + leftW + gap

	// Left box: Shift Type Breakdown
	pg.FillRect(rosMarginX, botY, leftW, h, colorKpiBg)
	pg.StrokeRect(rosMarginX, botY, leftW, h, colorBorder, 0.55)
	pg.FillRect(rosMarginX, topY-16.0, leftW, 16.0, colorHeaderBg)
	pg.DrawLine(rosMarginX, topY-16.0, rosMarginX+leftW, topY-16.0, colorBorder, 0.5)
	pg.DrawText(rosMarginX+6.0, topY-11.0, rosL(lang, "DETTAGLIO PER TIPO TURNO", "BREAKDOWN BY SHIFT TYPE", "DESGLOSE POR TIPO DE TURNO"), FontBold, 6.8, colorHeaderText)

	y := topY - 26.0
	maxB := len(data.Breakdown)
	if maxB > 8 {
		maxB = 8
	}
	for i := 0; i < maxB; i++ {
		b := data.Breakdown[i]
		lbl := b.Code
		if b.Name != "" && !strings.EqualFold(b.Name, b.Code) {
			lbl = fmt.Sprintf("%s — %s", b.Code, b.Name)
		}
		lbl = truncateWithEllipsis(lbl, FontRegular, 6.8, leftW*0.52)
		pg.DrawText(rosMarginX+6.0, y, lbl, FontBold, 6.8, colorBodyText)

		var rightParts []string
		rightParts = append(rightParts, fmt.Sprintf("%d%s", b.Count, rosL(lang, "g", "d", "d")))
		if b.Hours > 0 {
			rightParts = append(rightParts, fmtHoursPDF(b.Hours))
		}
		if data.IncludePay && b.Pay > 0 {
			rightParts = append(rightParts, fmtMoneyPDF(b.Pay, lang))
		}
		pg.DrawTextRight(rosMarginX+leftW-6.0, y, strings.Join(rightParts, " · "), FontRegular, 6.8, colorDeclare)
		y -= 11.5
	}

	// Right box: Weekly Breakdown
	pg.FillRect(rightX, botY, rightW, h, colorKpiBg)
	pg.StrokeRect(rightX, botY, rightW, h, colorBorder, 0.55)
	pg.FillRect(rightX, topY-16.0, rightW, 16.0, colorHeaderBg)
	pg.DrawLine(rightX, topY-16.0, rightX+rightW, topY-16.0, colorBorder, 0.5)
	pg.DrawText(rightX+6.0, topY-11.0, rosL(lang, "RIEPILOGO SETTIMANALE", "WEEKLY SUMMARY", "RESUMEN SEMANAL"), FontBold, 6.8, colorHeaderText)

	y = topY - 26.0
	for _, w := range data.Weeks {
		pg.DrawText(rightX+6.0, y, fmt.Sprintf("%s (%s)", w.Label, w.Range), FontBold, 6.8, colorBodyText)
		var rp []string
		rp = append(rp, fmt.Sprintf("%d %s", w.WorkShifts, rosL(lang, "t", "sh", "t")))
		rp = append(rp, fmtHoursPDF(w.TotalHours))
		if data.IncludePay && w.TotalPay > 0 {
			rp = append(rp, fmtMoneyPDF(w.TotalPay, lang))
		}
		pg.DrawTextRight(rightX+rightW-6.0, y, strings.Join(rp, " · "), FontRegular, 6.8, colorDeclare)
		y -= 11.5
	}
}

func drawRosterFooter(pg *Page, data RosterReportData, lang, exportDate string, pageNum, totalPages int) {
	xLeft := rosMarginX
	xRight := rosPageW - rosMarginX

	// Keep space above Signature completely clear for handwritten signature / stamp
	pg.DrawText(xLeft, 41.0, rosL(lang, "Firma:", "Signature:", "Firma:"), FontBold, 7.6, colorHeaderText)
	pg.DrawLine(xLeft+42.0, 39.5, xLeft+205.0, 39.5, colorBorder, 0.6)

	pg.DrawText(250.0, 41.0, rosL(lang, "Data:", "Date:", "Fecha:"), FontBold, 7.6, colorHeaderText)
	pg.DrawText(278.0, 41.0, exportDate, FontRegular, 7.6, colorBodyText)

	pageLabel := fmt.Sprintf("AVLedger - %s %d / %d", rosL(lang, "Pag.", "Page", "Pág."), pageNum, totalPages)
	pg.DrawTextRight(xRight, 41.0, pageLabel, FontRegular, 7.4, colorFooterDim)

	pg.DrawLine(xLeft, 30.0, xRight, 30.0, colorBorder, 0.45)

	subFoot := rosL(lang,
		"Generato con AVLedger (FOSS Self-Hosted AME Operations Hub)",
		"Generated with AVLedger (FOSS Self-Hosted AME Operations Hub)",
		"Generado con AVLedger (FOSS Self-Hosted AME Operations Hub)",
	)
	pg.DrawText(xLeft, 19.0, subFoot, FontOblique, 6.6, colorFooterDim)
}
