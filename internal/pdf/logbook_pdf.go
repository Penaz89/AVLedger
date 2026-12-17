package pdf

import (
	"fmt"
	"math"
	"strings"
	"time"
)

// LogbookRow represents a single EASA Part-66 Maintenance Experience Record row.
type LogbookRow struct {
	Date         string  // YYYY-MM-DD (formatted to DD/MM/YYYY in PDF)
	AircraftType string  // e.g. A319-100 (CFM56)
	RegMarks     string  // e.g. EC-MTD
	TaskDetail   string  // Detailed maintenance task description
	Category     string  // e.g. B1.1, B2, A, C
	JobType      string  // e.g. Line, Base, Workshop
	ATA          string  // e.g. 23
	WorkOrder    string  // e.g. 381011201
	Duration     float64 // Hours, e.g. 10 or 2.5
	VerifiedBy   string  // e.g. Mario Rossi - IT.145.XXX.XX
}

type LogbookOptions struct {
	EngineerName    string
	LicenceNumber   string
	ExportDate      string // DD/MM/YYYY; defaults to today
	PadEmptyRows    bool   // Pad page with blank zebra rows (10-row sheet layout)
	HideStampColumn bool   // Omit STAMP / SIGNATURE column (personal log layout, wider TASK DETAIL)
	CoverSheet      *Part66SummaryData
}

type columnSpec struct {
	HeaderLines []string
	Width       float64
	Align       string // "center" or "left"
	Font        string
	FontSize    float64
	LineHeight  float64
}

var (
	colorTitle      = RGB{0.102, 0.165, 0.235} // #1A2A3C
	colorLogoBar    = RGB{0.173, 0.380, 0.478} // #2C617A
	colorHeaderBg   = RGB{0.733, 0.780, 0.827} // #BBC7D3
	colorHeaderText = RGB{0.059, 0.090, 0.165} // #0F172A
	colorRowAlt     = RGB{0.933, 0.953, 0.973} // #EEF3F8
	colorWhite      = RGB{1.0, 1.0, 1.0}
	colorBorder     = RGB{0.310, 0.365, 0.435} // #4F5D6F
	colorBodyText   = RGB{0.078, 0.106, 0.145} // #141B25
	colorDeclare    = RGB{0.200, 0.255, 0.333} // #334155
	colorFooterDim  = RGB{0.392, 0.455, 0.545} // #64748B
)

const (
	pageW          = 841.89 // A4 Landscape width in pt (297mm)
	pageH          = 595.28 // A4 Landscape height in pt (210mm)
	marginX        = 28.0
	tableTopY      = 506.0
	headerH        = 34.0
	tableBodyTopY  = tableTopY - headerH // 472.0
	tableMinBotY   = 97.0                // Body space = 375.0 pt -> 10 rows * 37.5 pt
	defaultRowH    = 37.5
	rowsPerStdPage = 10
)

var logbookColumns = []columnSpec{
	{HeaderLines: []string{"DATE"}, Width: 50.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"AIRCRAFT /", "ENGINE TYPE"}, Width: 85.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"REG", "MARKS"}, Width: 46.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"TASK DETAIL"}, Width: 176.89, Align: "left", Font: FontOblique, FontSize: 6.3, LineHeight: 7.5},
	{HeaderLines: []string{"CATEGORY", "(A,B1,B2,C)"}, Width: 48.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"JOB TYPE"}, Width: 42.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"ATA"}, Width: 32.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"WORK ORDER", "NUMBER"}, Width: 64.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"DURATION", "(HOURS)"}, Width: 48.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"VERIFIED BY", "(AUTH / AML)"}, Width: 118.0, Align: "left", Font: FontOblique, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"STAMP /", "SIGNATURE"}, Width: 76.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
}

// 10-column personal log layout (exact same 785.89 pt total width; redistributes STAMP / SIGNATURE width to TASK DETAIL, A/C, VERIFIED BY).
var logbookColumnsNoStamp = []columnSpec{
	{HeaderLines: []string{"DATE"}, Width: 50.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"AIRCRAFT /", "ENGINE TYPE"}, Width: 95.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"REG", "MARKS"}, Width: 46.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"TASK DETAIL"}, Width: 232.89, Align: "left", Font: FontOblique, FontSize: 6.3, LineHeight: 7.5},
	{HeaderLines: []string{"CATEGORY", "(A,B1,B2,C)"}, Width: 48.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"JOB TYPE"}, Width: 42.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"ATA"}, Width: 32.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"WORK ORDER", "NUMBER"}, Width: 64.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"DURATION", "(HOURS)"}, Width: 48.0, Align: "center", Font: FontRegular, FontSize: 7.5, LineHeight: 9.0},
	{HeaderLines: []string{"VERIFIED BY", "(AUTH / AML)"}, Width: 128.0, Align: "left", Font: FontOblique, FontSize: 7.5, LineHeight: 9.0},
}

func activeLogbookColumns(hideStamp bool) []columnSpec {
	if hideStamp {
		return logbookColumnsNoStamp
	}
	return logbookColumns
}

type preparedRow struct {
	cells  [][]string
	height float64
}

func formatDisplayDate(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if t, err := time.Parse("2006-01-02", raw); err == nil {
		return t.Format("02/01/2006")
	}
	return raw
}

func formatDuration(h float64) string {
	if h <= 0 {
		return ""
	}
	if math.Abs(h-math.Round(h)) < 1e-6 {
		return fmt.Sprintf("%.0f", math.Round(h))
	}
	s := fmt.Sprintf("%.2f", h)
	s = strings.TrimRight(s, "0")
	s = strings.TrimRight(s, ".")
	return s
}

func formatAircraftCell(raw string) string {
	s := strings.TrimSpace(raw)
	if idx := strings.LastIndex(s, "("); idx > 0 && strings.HasSuffix(s, ")") {
		model := strings.TrimSpace(s[:idx])
		eng := strings.TrimSpace(s[idx:])
		if model != "" && eng != "" {
			return model + "\n" + eng
		}
	}
	return s
}

func prepareRow(r LogbookRow, cols []columnSpec) preparedRow {
	values := []string{
		formatDisplayDate(r.Date),
		formatAircraftCell(r.AircraftType),
		strings.ToUpper(strings.TrimSpace(r.RegMarks)),
		strings.TrimSpace(r.TaskDetail),
		strings.TrimSpace(r.Category),
		strings.TrimSpace(r.JobType),
		strings.TrimSpace(r.ATA),
		strings.TrimSpace(r.WorkOrder),
		formatDuration(r.Duration),
		strings.TrimSpace(r.VerifiedBy),
		"", // STAMP / SIGNATURE
	}

	cells := make([][]string, len(cols))
	maxH := defaultRowH
	const padX = 3.5
	const padY = 3.2

	for i, col := range cols {
		if i >= len(values) {
			break
		}
		val := values[i]
		if val == "" {
			continue
		}
		wrapped := WrapText(val, col.Font, col.FontSize, col.Width-padX*2)
		cells[i] = wrapped
		needed := float64(len(wrapped))*col.LineHeight + padY*2
		if needed > maxH {
			maxH = needed
		}
	}

	// Cap single extreme row so it fits comfortably on one page
	maxAllowed := tableBodyTopY - tableMinBotY
	if maxH > maxAllowed {
		maxH = maxAllowed
	}

	return preparedRow{cells: cells, height: maxH}
}

func emptyPreparedRow(numCols int) preparedRow {
	return preparedRow{
		cells:  make([][]string, numCols),
		height: defaultRowH,
	}
}

// GenerateLogbookPDF creates an EASA Part-66 "MAINTENANCE EXPERIENCE RECORD" landscape A4 PDF.
func GenerateLogbookPDF(rows []LogbookRow, opts LogbookOptions) []byte {
	cols := activeLogbookColumns(opts.HideStampColumn)
	exportDate := strings.TrimSpace(opts.ExportDate)
	if exportDate == "" {
		exportDate = time.Now().Format("02/01/2006")
	} else {
		exportDate = formatDisplayDate(exportDate)
	}

	// Paginate rows cleanly while preserving the 10-row-per-page sheet layout
	availableH := tableBodyTopY - tableMinBotY
	var pages [][]preparedRow
	var currentPage []preparedRow
	usedH := 0.0

	for _, r := range rows {
		pr := prepareRow(r, cols)
		if len(currentPage) > 0 && (usedH+pr.height > availableH+0.1 || len(currentPage) >= rowsPerStdPage) {
			pages = append(pages, currentPage)
			currentPage = nil
			usedH = 0.0
		}
		currentPage = append(currentPage, pr)
		usedH += pr.height
	}

	if len(currentPage) > 0 || len(pages) == 0 {
		pages = append(pages, currentPage)
	}

	// Pad pages with blank rows when PadEmptyRows is enabled
	if opts.PadEmptyRows {
		for pi := range pages {
			sum := 0.0
			for _, pr := range pages[pi] {
				sum += pr.height
			}
			for len(pages[pi]) < rowsPerStdPage && sum+defaultRowH <= availableH+0.5 {
				pages[pi] = append(pages[pi], emptyPreparedRow(len(cols)))
				sum += defaultRowH
			}
		}
	}

	doc := NewDocument(pageW, pageH)
	totalPages := len(pages)

	if opts.CoverSheet != nil {
		coverPage := doc.AddPage()
		drawPart66CoverPage(coverPage, *opts.CoverSheet, totalPages)
	}

	for pageIdx, pageRows := range pages {
		pg := doc.AddPage()
		drawPageHeader(pg)
		drawTableHeader(pg, cols)
		drawTableRows(pg, pageRows, cols)
		drawPageFooter(pg, opts, exportDate, pageIdx+1, totalPages)
	}

	return doc.Bytes()
}

func drawPageHeader(pg *Page) {
	// Title on the left
	pg.DrawText(marginX, 523.0, "MAINTENANCE EXPERIENCE RECORD", FontBold, 11.5, colorTitle)

	// AVL brand mark on the right (bold dark navy + teal accent underline)
	xRight := pageW - marginX
	logoText := "AVL"
	logoSize := 20.5
	logoW := MeasureText(logoText, FontBold, logoSize)
	pg.DrawTextRight(xRight, 539.0, logoText, FontBold, logoSize, colorTitle)
	pg.FillRect(xRight-logoW-1.0, 529.5, logoW+2.0, 2.3, colorLogoBar)
}

func drawTableHeader(pg *Page, cols []columnSpec) {
	tableW := pageW - marginX*2
	headerBotY := tableTopY - headerH

	// Header shaded background
	pg.FillRect(marginX, headerBotY, tableW, headerH, colorHeaderBg)

	// Column titles & vertical separators
	x := marginX
	for i, col := range cols {
		cx := x + col.Width/2.0
		nLines := len(col.HeaderLines)
		lineStep := 10.5
		if nLines == 1 {
			// Optical vertical center for uppercase 7.5pt font
			pg.DrawTextCentered(cx, headerBotY+headerH/2.0-2.6, col.HeaderLines[0], FontBold, 7.5, colorHeaderText)
		} else {
			blockH := float64(nLines-1) * lineStep
			firstBaseline := headerBotY + headerH/2.0 + blockH/2.0 - 2.6
			for li, line := range col.HeaderLines {
				pg.DrawTextCentered(cx, firstBaseline-float64(li)*lineStep, line, FontBold, 7.5, colorHeaderText)
			}
		}

		if i > 0 {
			pg.DrawLine(x, headerBotY, x, tableTopY, colorBorder, 0.6)
		}
		x += col.Width
	}

	// Outer header frame
	pg.StrokeRect(marginX, headerBotY, tableW, headerH, colorBorder, 0.65)
}

func drawTableRows(pg *Page, pageRows []preparedRow, cols []columnSpec) {
	tableW := pageW - marginX*2

	// Pass 1: Row background fills and cell text
	yTop := tableBodyTopY
	rowBottoms := make([]float64, 0, len(pageRows))
	for ri, pr := range pageRows {
		yBot := yTop - pr.height
		rowBottoms = append(rowBottoms, yBot)

		bg := colorWhite
		if ri%2 == 1 {
			bg = colorRowAlt
		}
		pg.FillRect(marginX, yBot, tableW, pr.height, bg)

		x := marginX
		const padX = 4.0
		for ci, col := range cols {
			lines := pr.cells[ci]
			if len(lines) > 0 {
				blockH := float64(len(lines)-1) * col.LineHeight
				firstBaseline := yBot + pr.height/2.0 + blockH/2.0 - col.FontSize*0.33
				for li, line := range lines {
					ly := firstBaseline - float64(li)*col.LineHeight
					if col.Align == "left" {
						pg.DrawText(x+padX, ly, line, col.Font, col.FontSize, colorBodyText)
					} else {
						pg.DrawTextCentered(x+col.Width/2.0, ly, line, col.Font, col.FontSize, colorBodyText)
					}
				}
			}
			x += col.Width
		}
		yTop = yBot
	}

	// Pass 2: Draw all grid lines ON TOP of fills so borders stay uniformly crisp
	finalBotY := yTop
	totalBodyH := tableBodyTopY - finalBotY
	if totalBodyH <= 0 {
		return
	}

	// Horizontal row dividers
	for i := 0; i < len(rowBottoms)-1; i++ {
		pg.DrawLine(marginX, rowBottoms[i], marginX+tableW, rowBottoms[i], colorBorder, 0.6)
	}

	// Vertical column dividers spanning full body height
	x := marginX
	for ci, col := range cols {
		if ci > 0 {
			pg.DrawLine(x, finalBotY, x, tableBodyTopY, colorBorder, 0.6)
		}
		x += col.Width
	}

	// Crisp outer border around the entire body block
	pg.StrokeRect(marginX, finalBotY, tableW, totalBodyH, colorBorder, 0.7)
}

func drawPageFooter(pg *Page, opts LogbookOptions, exportDate string, pageNum, totalPages int) {
	xLeft := marginX
	xRight := pageW - marginX

	// Declaration text
	pg.DrawText(
		xLeft, 77.5,
		"I hereby declare that the information given on this logbook page is true in every respect",
		FontOblique, 7.6, colorDeclare,
	)

	// Name / Licence / Date row
	const metaY = 58.0
	pg.DrawText(xLeft, metaY, "Name:", FontBold, 8.0, colorHeaderText)
	if opts.EngineerName != "" {
		pg.DrawText(xLeft+34.0, metaY, opts.EngineerName, FontRegular, 8.0, colorBodyText)
	}

	const licX = 282.0
	pg.DrawText(licX, metaY, "Licence:", FontBold, 8.0, colorHeaderText)
	if opts.LicenceNumber != "" {
		pg.DrawText(licX+40.0, metaY, opts.LicenceNumber, FontRegular, 8.0, colorBodyText)
	}

	const dateX = 492.0
	pg.DrawText(dateX, metaY, "Date:", FontBold, 8.0, colorHeaderText)
	pg.DrawText(dateX+42.0, metaY, exportDate, FontRegular, 8.0, colorBodyText)

	// Signature line & page number
	const sigY = 34.5
	pg.DrawText(xLeft, sigY, "Signature:", FontBold, 8.0, colorHeaderText)
	pg.DrawLine(xLeft+62.0, sigY-1.5, xLeft+232.0, sigY-1.5, colorBorder, 0.65)

	pageLabel := fmt.Sprintf("AVLedger - Page %d of %d", pageNum, totalPages)
	pg.DrawTextRight(xRight, sigY-3.0, pageLabel, FontRegular, 7.5, colorFooterDim)
}
