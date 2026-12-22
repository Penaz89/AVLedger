package demo

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"math"
	"strings"

	"avledger/internal/pdf"
)

// Minimal crisp 5x7 uppercase bitmap font (only standard ASCII needed for demo schematics).
var glyph5x7 = map[rune][7]string{
	' ': {"00000", "00000", "00000", "00000", "00000", "00000", "00000"},
	'-': {"00000", "00000", "00000", "11111", "00000", "00000", "00000"},
	'.': {"00000", "00000", "00000", "00000", "00000", "01100", "01100"},
	'/': {"00001", "00010", "00100", "00100", "01000", "10000", "00000"},
	':': {"00000", "01100", "01100", "00000", "01100", "01100", "00000"},
	'(': {"00010", "00100", "01000", "01000", "01000", "00100", "00010"},
	')': {"01000", "00100", "00010", "00010", "00010", "00100", "01000"},
	'+': {"00000", "00100", "00100", "11111", "00100", "00100", "00000"},
	'0': {"01110", "10001", "10011", "10101", "11001", "10001", "01110"},
	'1': {"00100", "01100", "00100", "00100", "00100", "00100", "01110"},
	'2': {"01110", "10001", "00001", "00110", "01000", "10000", "11111"},
	'3': {"11110", "00001", "00001", "01110", "00001", "00001", "11110"},
	'4': {"00010", "00110", "01010", "10010", "11111", "00010", "00010"},
	'5': {"11111", "10000", "11110", "00001", "00001", "10001", "01110"},
	'6': {"01110", "10000", "11110", "10001", "10001", "10001", "01110"},
	'7': {"11111", "00001", "00010", "00100", "01000", "01000", "01000"},
	'8': {"01110", "10001", "10001", "01110", "10001", "10001", "01110"},
	'9': {"01110", "10001", "10001", "01111", "00001", "00001", "01110"},
	'A': {"01110", "10001", "10001", "11111", "10001", "10001", "10001"},
	'B': {"11110", "10001", "10001", "11110", "10001", "10001", "11110"},
	'C': {"01110", "10001", "10000", "10000", "10000", "10001", "01110"},
	'D': {"11100", "10010", "10001", "10001", "10001", "10010", "11100"},
	'E': {"11111", "10000", "10000", "11110", "10000", "10000", "11111"},
	'F': {"11111", "10000", "10000", "11110", "10000", "10000", "10000"},
	'G': {"01110", "10001", "10000", "10111", "10001", "10001", "01110"},
	'H': {"10001", "10001", "10001", "11111", "10001", "10001", "10001"},
	'I': {"01110", "00100", "00100", "00100", "00100", "00100", "01110"},
	'J': {"00111", "00010", "00010", "00010", "10010", "10010", "01100"},
	'K': {"10001", "10010", "10100", "11000", "10100", "10010", "10001"},
	'L': {"10000", "10000", "10000", "10000", "10000", "10000", "11111"},
	'M': {"10001", "11011", "10101", "10101", "10001", "10001", "10001"},
	'N': {"10001", "11001", "10101", "10011", "10001", "10001", "10001"},
	'O': {"01110", "10001", "10001", "10001", "10001", "10001", "01110"},
	'P': {"11110", "10001", "10001", "11110", "10000", "10000", "10000"},
	'Q': {"01110", "10001", "10001", "10001", "10101", "10010", "01101"},
	'R': {"11110", "10001", "10001", "11110", "10100", "10010", "10001"},
	'S': {"01111", "10000", "10000", "01110", "00001", "00001", "11110"},
	'T': {"11111", "00100", "00100", "00100", "00100", "00100", "00100"},
	'U': {"10001", "10001", "10001", "10001", "10001", "10001", "01110"},
	'V': {"10001", "10001", "10001", "10001", "10001", "01010", "00100"},
	'W': {"10001", "10001", "10001", "10101", "10101", "11011", "10001"},
	'X': {"10001", "10001", "01010", "00100", "01010", "10001", "10001"},
	'Y': {"10001", "10001", "01010", "00100", "00100", "00100", "00100"},
	'Z': {"11111", "00001", "00010", "00100", "01000", "10000", "11111"},
}

func fillRect(img *image.RGBA, x, y, w, h int, c color.RGBA) {
	b := img.Bounds()
	for yy := y; yy < y+h; yy++ {
		if yy < b.Min.Y || yy >= b.Max.Y {
			continue
		}
		for xx := x; xx < x+w; xx++ {
			if xx >= b.Min.X && xx < b.Max.X {
				img.SetRGBA(xx, yy, c)
			}
		}
	}
}

func strokeRect(img *image.RGBA, x, y, w, h, t int, c color.RGBA) {
	fillRect(img, x, y, w, t, c)
	fillRect(img, x, y+h-t, w, t, c)
	fillRect(img, x, y, t, h, c)
	fillRect(img, x+w-t, y, t, h, c)
}

func drawCircle(img *image.RGBA, cx, cy, r, thickness int, c color.RGBA) {
	b := img.Bounds()
	rOut := float64(r) + float64(thickness)/2.0
	rIn := float64(r) - float64(thickness)/2.0
	minX := int(math.Floor(float64(cx) - rOut - 1))
	maxX := int(math.Ceil(float64(cx) + rOut + 1))
	minY := int(math.Floor(float64(cy) - rOut - 1))
	maxY := int(math.Ceil(float64(cy) + rOut + 1))
	for y := minY; y <= maxY; y++ {
		if y < b.Min.Y || y >= b.Max.Y {
			continue
		}
		for x := minX; x <= maxX; x++ {
			if x < b.Min.X || x >= b.Max.X {
				continue
			}
			d := math.Hypot(float64(x-cx), float64(y-cy))
			if d >= rIn && d <= rOut {
				img.SetRGBA(x, y, c)
			}
		}
	}
}

func fillCircle(img *image.RGBA, cx, cy, r int, c color.RGBA) {
	b := img.Bounds()
	for y := cy - r; y <= cy+r; y++ {
		if y < b.Min.Y || y >= b.Max.Y {
			continue
		}
		for x := cx - r; x <= cx+r; x++ {
			if x >= b.Min.X && x < b.Max.X && (x-cx)*(x-cx)+(y-cy)*(y-cy) <= r*r {
				img.SetRGBA(x, y, c)
			}
		}
	}
}

func drawLine(img *image.RGBA, x0, y0, x1, y1, thickness int, c color.RGBA) {
	dx := float64(x1 - x0)
	dy := float64(y1 - y0)
	steps := int(math.Max(math.Abs(dx), math.Abs(dy)))
	if steps == 0 {
		fillCircle(img, x0, y0, thickness, c)
		return
	}
	half := thickness / 2
	for i := 0; i <= steps; i++ {
		t := float64(i) / float64(steps)
		x := int(math.Round(float64(x0) + dx*t))
		y := int(math.Round(float64(y0) + dy*t))
		fillRect(img, x-half, y-half, thickness, thickness, c)
	}
}

func drawText(img *image.RGBA, x, y, scale int, s string, c color.RGBA) {
	cx := x
	for _, r := range strings.ToUpper(s) {
		g, ok := glyph5x7[r]
		if !ok {
			g = glyph5x7[' ']
		}
		for row := 0; row < 7; row++ {
			for col := 0; col < 5; col++ {
				if g[row][col] == '1' {
					fillRect(img, cx+col*scale, y+row*scale, scale, scale, c)
				}
			}
		}
		cx += 6 * scale
	}
}

// buildDemoWheelSchematicPNG generates a clean, public-safe synthetic ECAM/blueprint wheel hub torque sequence PNG.
func buildDemoWheelSchematicPNG() []byte {
	const w, h = 1100, 680
	img := image.NewRGBA(image.Rect(0, 0, w, h))

	bg := color.RGBA{10, 16, 22, 255}
	panel := color.RGBA{16, 26, 35, 255}
	grid := color.RGBA{22, 36, 48, 255}
	border := color.RGBA{44, 72, 92, 255}
	cyan := color.RGBA{56, 197, 220, 255}
	amber := color.RGBA{255, 165, 31, 255}
	green := color.RGBA{56, 217, 74, 255}
	textLight := color.RGBA{228, 238, 244, 255}
	textDim := color.RGBA{136, 162, 180, 255}

	fillRect(img, 0, 0, w, h, bg)
	for gx := 40; gx < w; gx += 40 {
		fillRect(img, gx, 0, 1, h, grid)
	}
	for gy := 40; gy < h; gy += 40 {
		fillRect(img, 0, gy, w, 1, grid)
	}

	// Top title bar
	fillRect(img, 24, 24, w-48, 74, panel)
	strokeRect(img, 24, 24, w-48, 74, 2, border)
	fillRect(img, 24, 24, 6, 74, cyan)
	drawText(img, 48, 40, 3, "ATA 32 - MLG WHEEL HUB TORQUE SEQUENCE", textLight)
	drawText(img, 48, 72, 2, "AVLEDGER DEMO SCHEMATIC - FOR ILLUSTRATION ONLY", amber)

	// Left schematic panel: Wheel hub + 8-bolt cross-torque star pattern
	fillRect(img, 24, 118, 540, 480, panel)
	strokeRect(img, 24, 118, 540, 480, 2, border)
	cx, cy := 294, 358
	drawCircle(img, cx, cy, 196, 4, border)
	drawCircle(img, cx, cy, 174, 3, cyan)
	drawCircle(img, cx, cy, 78, 3, amber)
	drawCircle(img, cx, cy, 42, 2, textDim)

	// Crosshair
	drawLine(img, cx-210, cy, cx+210, cy, 1, grid)
	drawLine(img, cx, cy-210, cx, cy+210, 1, grid)

	// 8 bolt positions arranged in star-torquing order (1 opposite 2, 3 opposite 4, etc.)
	type bolt struct {
		angleDeg float64
		num      string
	}
	bolts := []bolt{
		{-90, "1"}, {90, "2"},
		{0, "3"}, {180, "4"},
		{-45, "5"}, {135, "6"},
		{45, "7"}, {-135, "8"},
	}
	pts := make([][2]int, len(bolts))
	for i, b := range bolts {
		rad := b.angleDeg * math.Pi / 180.0
		bx := cx + int(math.Round(math.Cos(rad)*128))
		by := cy + int(math.Round(math.Sin(rad)*128))
		pts[i] = [2]int{bx, by}
	}
	// Draw star cross-torque sequence lines
	for i := 0; i < len(pts); i += 2 {
		drawLine(img, pts[i][0], pts[i][1], pts[i+1][0], pts[i+1][1], 2, border)
	}
	for i, b := range bolts {
		bx, by := pts[i][0], pts[i][1]
		fillCircle(img, bx, by, 20, bg)
		drawCircle(img, bx, by, 20, 3, cyan)
		drawText(img, bx-6, by-9, 3, b.num, textLight)
	}
	drawText(img, cx-36, cy-7, 2, "AXLE", amber)

	// Right technical callout cards
	fillRect(img, 584, 118, w-608, 150, panel)
	strokeRect(img, 584, 118, w-608, 150, 2, border)
	drawText(img, 606, 136, 2, "1. DEMO TORQUE SEQUENCE", cyan)
	drawText(img, 606, 170, 2, "INITIAL SEATING : 320 NM", textLight)
	drawText(img, 606, 198, 2, "BACK OFF NUT    : FULL TURN", textDim)
	drawText(img, 606, 226, 2, "FINAL TORQUE    : 150 NM", green)

	fillRect(img, 584, 286, w-608, 146, panel)
	strokeRect(img, 584, 286, w-608, 146, 2, border)
	drawText(img, 606, 304, 2, "2. COLD TIRE PRESSURE (N2)", cyan)
	drawText(img, 606, 338, 2, "NOMINAL COLD : 206 PSI", textLight)
	drawText(img, 606, 366, 2, "SERVICE BAND : 0 / +5 PCT", green)
	drawText(img, 606, 394, 2, "CHECK TEMP COMPENSATION", textDim)

	fillRect(img, 584, 450, w-608, 148, panel)
	strokeRect(img, 584, 450, w-608, 148, 2, amber)
	drawText(img, 606, 468, 2, "CAUTION - DEMO DATA ONLY", amber)
	drawText(img, 606, 502, 2, "VALUES ARE SYNTHETIC EXAMPLES.", textLight)
	drawText(img, 606, 530, 2, "ALWAYS VERIFY CURRENT APPROVED", textDim)
	drawText(img, 606, 556, 2, "AIRCRAFT AMM BEFORE SERVICING.", textDim)

	// Bottom footer bar
	drawText(img, 26, h-46, 2, "TIP: PINCH TO ZOOM / DOUBLE-TAP / ROTATE 90 DEG IN AVLEDGER LIGHTBOX", textDim)

	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

// buildDemoSealDiagramPNG generates a clean synthetic O-ring identification diagram PNG.
func buildDemoSealDiagramPNG() []byte {
	const w, h = 960, 560
	img := image.NewRGBA(image.Rect(0, 0, w, h))

	bg := color.RGBA{10, 16, 22, 255}
	panel := color.RGBA{16, 26, 35, 255}
	border := color.RGBA{44, 72, 92, 255}
	cyan := color.RGBA{56, 197, 220, 255}
	amber := color.RGBA{255, 165, 31, 255}
	green := color.RGBA{56, 217, 74, 255}
	textLight := color.RGBA{228, 238, 244, 255}
	textDim := color.RGBA{136, 162, 180, 255}

	fillRect(img, 0, 0, w, h, bg)
	fillRect(img, 24, 24, w-48, 68, panel)
	strokeRect(img, 24, 24, w-48, 68, 2, border)
	fillRect(img, 24, 24, 6, 68, green)
	drawText(img, 46, 38, 3, "ATA 79 - O-RING PACKING ID GUIDE", textLight)
	drawText(img, 46, 68, 2, "P/N MS29513-138 - DEMO ILLUSTRATION ONLY", amber)

	fillRect(img, 24, 112, 430, 410, panel)
	strokeRect(img, 24, 112, 430, 410, 2, border)
	cx, cy := 239, 316
	drawCircle(img, cx, cy, 130, 26, cyan)
	drawCircle(img, cx, cy, 143, 2, textLight)
	drawCircle(img, cx, cy, 117, 2, textLight)
	// ID dimension line
	drawLine(img, cx-114, cy, cx+114, cy, 2, amber)
	drawText(img, cx-48, cy-26, 2, "ID MEASURE", amber)
	// CS callout
	drawLine(img, cx+117, cy+70, cx+143, cy+70, 3, green)
	drawText(img, cx+124, cy+84, 2, "CS", green)

	fillRect(img, 474, 112, w-498, 410, panel)
	strokeRect(img, 474, 112, w-498, 410, 2, border)
	drawText(img, 498, 136, 2, "INSPECTION CHECKPOINTS", cyan)
	drawText(img, 498, 178, 2, "- VERIFY P/N AND CURE DATE", textLight)
	drawText(img, 498, 212, 2, "- CHECK FOR NICKS OR TWIST", textLight)
	drawText(img, 498, 246, 2, "- LIGHT ENGINE OIL FILM ONLY", textLight)
	drawText(img, 498, 280, 2, "- NEVER REUSE OLD PACKINGS", amber)
	drawText(img, 498, 336, 2, "DEMO SAMPLE REFERENCE CARD", textDim)
	drawText(img, 498, 366, 2, "ALWAYS CONSULT APPROVED IPC", textDim)
	drawText(img, 498, 396, 2, "AND AMM BEFORE INSTALLATION.", textDim)

	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

// buildDemoReferencePDF generates a clean 2-page pure-Go PDF reference sheet so demo users
// can test the multi-page in-app PDF.js viewer (scroll, pinch-to-zoom, rotate, download).
func buildDemoReferencePDF() []byte {
	const (
		w      = 595.28 // A4 Portrait
		h      = 841.89
		margin = 40.0
	)
	navy := pdf.RGB{R: 0.06, G: 0.14, B: 0.22}
	teal := pdf.RGB{R: 0.08, G: 0.45, B: 0.56}
	amber := pdf.RGB{R: 0.78, G: 0.42, B: 0.02}
	bgSoft := pdf.RGB{R: 0.94, G: 0.96, B: 0.98}
	warnBg := pdf.RGB{R: 1.0, G: 0.96, B: 0.89}
	border := pdf.RGB{R: 0.72, G: 0.78, B: 0.84}
	body := pdf.RGB{R: 0.12, G: 0.16, B: 0.22}
	dim := pdf.RGB{R: 0.42, G: 0.48, B: 0.55}
	white := pdf.RGB{R: 1, G: 1, B: 1}

	doc := pdf.NewDocument(w, h)

	// ── PAGE 1: Quick Reference Sheet ──
	p1 := doc.AddPage()
	p1.FillRect(0, h-88, w, 88, navy)
	p1.FillRect(0, h-92, w, 4, teal)
	p1.DrawText(margin, h-40, "AVLEDGER DEMO REFERENCE SHEET", pdf.FontBold, 16, white)
	p1.DrawText(margin, h-62, "ATA 32 - MLG Wheel, Tire & Torque Quick Reference (Sample Document)", pdf.FontRegular, 10, pdf.RGB{R: 0.72, G: 0.86, B: 0.92})
	p1.DrawTextRight(w-margin, h-40, "PAGE 1 / 2", pdf.FontBold, 10, white)

	// Disclaimer banner
	p1.FillRect(margin, h-156, w-margin*2, 46, warnBg)
	p1.StrokeRect(margin, h-156, w-margin*2, 46, amber, 1.0)
	p1.DrawText(margin+12, h-128, "PUBLIC DEMO SAMPLE - NOT FOR OPERATIONAL USE", pdf.FontBold, 9.5, amber)
	p1.DrawText(margin+12, h-144, "All figures below are illustrative demo data. Always consult current approved AMM/IPC documentation.", pdf.FontRegular, 8.5, body)

	// Reference parameters table
	y := h - 196
	p1.DrawText(margin, y, "1. ILLUSTRATIVE SERVICING PARAMETERS", pdf.FontBold, 11, navy)
	y -= 18
	rowH := 26.0
	col1W := 240.0
	col2W := w - margin*2 - col1W
	rows := [][2]string{
		{"PARAMETER", "SAMPLE DEMO VALUE"},
		{"Aircraft Type (Demo Fleet)", "Airbus A320-200 (CFM56-5B)"},
		{"ATA Chapter / Reference", "ATA 32 - AMM 32-41-11 (Demo Ref)"},
		{"Cold Tire Pressure (N2)", "206 PSI (verify weight variant & ambient temp)"},
		{"Axle Nut Initial Seating Torque", "320 N.m (spin wheel while tightening)"},
		{"Axle Nut Final Torque", "Back off, then torque to 150 N.m + lock bolt"},
		{"Calibrated Tooling Example", "Stahlwille 730N/20 (40-200 N.m) / PG-021 Gauge"},
	}
	for i, r := range rows {
		top := y - float64(i+1)*rowH
		if i == 0 {
			p1.FillRect(margin, top, w-margin*2, rowH, navy)
			p1.DrawText(margin+10, top+9, r[0], pdf.FontBold, 9, white)
			p1.DrawText(margin+col1W+10, top+9, r[1], pdf.FontBold, 9, white)
		} else {
			if i%2 == 0 {
				p1.FillRect(margin, top, w-margin*2, rowH, bgSoft)
			}
			p1.StrokeRect(margin, top, col1W, rowH, border, 0.6)
			p1.StrokeRect(margin+col1W, top, col2W, rowH, border, 0.6)
			p1.DrawText(margin+10, top+9, r[0], pdf.FontBold, 8.8, body)
			p1.DrawText(margin+col1W+10, top+9, r[1], pdf.FontRegular, 8.8, body)
		}
	}

	y = y - float64(len(rows))*rowH - 34
	p1.DrawText(margin, y, "2. IN-APP PDF VIEWER DEMO TIPS", pdf.FontBold, 11, navy)
	y -= 20
	tips := []string{
		"- Scroll vertically to inspect Page 2 (Servicing & Turnaround Checklist).",
		"- On mobile/tablet, pinch with two fingers or double-tap to zoom sharply without zooming the page.",
		"- Tap the rotate button (90 deg) in the top bar for landscape wiring diagrams and schematics.",
		"- Tap DOWNLOAD anytime to save this PDF locally, or search 'ATA32_MLG_QuickRef' in Ctrl+K Global Search.",
	}
	for _, line := range tips {
		p1.DrawText(margin+8, y, line, pdf.FontRegular, 9.2, body)
		y -= 18
	}

	p1.DrawLine(margin, 52, w-margin, 52, border, 0.7)
	p1.DrawText(margin, 36, "AVLedger Public Demo Attachment - Synthetic Educational Sample", pdf.FontOblique, 8, dim)
	p1.DrawTextRight(w-margin, 36, "Page 1 of 2", pdf.FontRegular, 8, dim)

	// ── PAGE 2: Turnaround Checklist ──
	p2 := doc.AddPage()
	p2.FillRect(0, h-72, w, 72, navy)
	p2.FillRect(0, h-76, w, 4, teal)
	p2.DrawText(margin, h-36, "ATA 32 - LINE TURNAROUND CHECKLIST (DEMO)", pdf.FontBold, 14, white)
	p2.DrawText(margin, h-54, "Sample Page 2 - Multi-page scroll & zoom verification", pdf.FontRegular, 9.5, pdf.RGB{R: 0.72, G: 0.86, B: 0.92})
	p2.DrawTextRight(w-margin, h-36, "PAGE 2 / 2", pdf.FontBold, 10, white)

	y = h - 116
	steps := [][2]string{
		{"STEP 01", "Install landing gear safety pins, chock aircraft, and release parking brake as required."},
		{"STEP 02", "Verify axle jack rating, jack pad cleanliness, and clear area beneath MLG bogie."},
		{"STEP 03", "Inspect wheel half tie-bolts, thermal fuse plugs, brake heat-pack wear pins, and axle sleeve."},
		{"STEP 04", "Mount serviceable wheel assembly; apply initial seating torque while rotating wheel."},
		{"STEP 05", "Back off axle nut, apply final torque with calibrated torque wrench, and secure locking bolt."},
		{"STEP 06", "Verify N2 cold tire pressure with calibrated gauge (compensate for ambient temperature in AVLedger Utilities)."},
		{"STEP 07", "Perform FOD / tool count check, lower jack, remove safety pins, and record task in AVLedger Logbook."},
	}
	for _, st := range steps {
		p2.FillRect(margin, y-44, w-margin*2, 46, bgSoft)
		p2.StrokeRect(margin, y-44, w-margin*2, 46, border, 0.7)
		p2.FillRect(margin, y-44, 68, 46, teal)
		p2.DrawTextCentered(margin+34, y-25, st[0], pdf.FontBold, 9, white)
		wrapped := pdf.WrapText(st[1], pdf.FontRegular, 9.2, w-margin*2-86)
		ty := y - 18
		for _, wl := range wrapped {
			p2.DrawText(margin+78, ty, wl, pdf.FontRegular, 9.2, body)
			ty -= 13
		}
		y -= 58
	}

	p2.FillRect(margin, 96, w-margin*2, 48, warnBg)
	p2.StrokeRect(margin, 96, w-margin*2, 48, amber, 0.9)
	p2.DrawText(margin+12, 126, "REMINDER: PUBLIC DEMO SANDBOX", pdf.FontBold, 9, amber)
	p2.DrawText(margin+12, 110, "Uploading or deleting attachments is intentionally disabled on the public demo account.", pdf.FontRegular, 8.5, body)

	p2.DrawLine(margin, 52, w-margin, 52, border, 0.7)
	p2.DrawText(margin, 36, "AVLedger Public Demo Attachment - Synthetic Educational Sample", pdf.FontOblique, 8, dim)
	p2.DrawTextRight(w-margin, 36, "Page 2 of 2", pdf.FontRegular, 8, dim)

	return doc.Bytes()
}

// buildDemoCertPDF generates a clean 1-page synthetic Part-66 AML sample PDF for demo Certs & Currency.
func buildDemoCertPDF() []byte {
	const (
		w      = 595.28
		h      = 841.89
		margin = 40.0
	)
	navy := pdf.RGB{R: 0.06, G: 0.14, B: 0.22}
	teal := pdf.RGB{R: 0.08, G: 0.45, B: 0.56}
	amber := pdf.RGB{R: 0.78, G: 0.42, B: 0.02}
	bgSoft := pdf.RGB{R: 0.94, G: 0.96, B: 0.98}
	warnBg := pdf.RGB{R: 1.0, G: 0.96, B: 0.89}
	border := pdf.RGB{R: 0.72, G: 0.78, B: 0.84}
	body := pdf.RGB{R: 0.12, G: 0.16, B: 0.22}
	dim := pdf.RGB{R: 0.42, G: 0.48, B: 0.55}
	white := pdf.RGB{R: 1, G: 1, B: 1}

	doc := pdf.NewDocument(w, h)
	p := doc.AddPage()
	p.FillRect(0, h-88, w, 88, navy)
	p.FillRect(0, h-92, w, 4, teal)
	p.DrawText(margin, h-40, "AIRCRAFT MAINTENANCE LICENCE - DEMO SAMPLE", pdf.FontBold, 15, white)
	p.DrawText(margin, h-62, "AVLedger Certs & Currency - Inline PDF Portfolio Preview", pdf.FontRegular, 10, pdf.RGB{R: 0.72, G: 0.86, B: 0.92})

	p.FillRect(margin, h-156, w-margin*2, 46, warnBg)
	p.StrokeRect(margin, h-156, w-margin*2, 46, amber, 1.0)
	p.DrawText(margin+12, h-128, "SYNTHETIC PUBLIC DEMO DOCUMENT - NOT AN OFFICIAL LICENCE", pdf.FontBold, 9.5, amber)
	p.DrawText(margin+12, h-144, "Attach your real AML scans, EWIS/HF/FTS training certificates, or airport badges on your own instance.", pdf.FontRegular, 8.5, body)

	y := h - 196
	p.DrawText(margin, y, "SAMPLE CERTIFICATE SUMMARY", pdf.FontBold, 11, navy)
	y -= 18
	rowH := 28.0
	col1W := 200.0
	col2W := w - margin*2 - col1W
	rows := [][2]string{
		{"FIELD", "DEMO VALUE"},
		{"Holder Name", "Mario Rossi (Demo Account)"},
		{"Licence Number", "IT.66.DEMO"},
		{"Category", "B1.1 (Aeroplanes Turbine)"},
		{"Issuing Authority", "ENAC (Illustrative Demo Entry)"},
		{"Type Ratings (Sample)", "Airbus A320 (CFM56) / Boeing 737-800 (CFM56)"},
	}
	for i, r := range rows {
		top := y - float64(i+1)*rowH
		if i == 0 {
			p.FillRect(margin, top, w-margin*2, rowH, navy)
			p.DrawText(margin+10, top+10, r[0], pdf.FontBold, 9, white)
			p.DrawText(margin+col1W+10, top+10, r[1], pdf.FontBold, 9, white)
		} else {
			if i%2 == 0 {
				p.FillRect(margin, top, w-margin*2, rowH, bgSoft)
			}
			p.StrokeRect(margin, top, col1W, rowH, border, 0.6)
			p.StrokeRect(margin+col1W, top, col2W, rowH, border, 0.6)
			p.DrawText(margin+10, top+10, r[0], pdf.FontBold, 9, body)
			p.DrawText(margin+col1W+10, top+10, r[1], pdf.FontRegular, 9, body)
		}
	}

	p.DrawLine(margin, 52, w-margin, 52, border, 0.7)
	p.DrawText(margin, 36, "AVLedger Public Demo Attachment - Certs & Currency Sample PDF", pdf.FontOblique, 8, dim)
	p.DrawTextRight(w-margin, 36, "Page 1 of 1", pdf.FontRegular, 8, dim)
	return doc.Bytes()
}

// buildDemoCalCertPDF generates a clean 1-page synthetic Calibration Certificate PDF for demo Tooling.
func buildDemoCalCertPDF() []byte {
	const (
		w      = 595.28
		h      = 841.89
		margin = 40.0
	)
	navy := pdf.RGB{R: 0.06, G: 0.14, B: 0.22}
	teal := pdf.RGB{R: 0.08, G: 0.45, B: 0.56}
	green := pdf.RGB{R: 0.08, G: 0.52, B: 0.24}
	amber := pdf.RGB{R: 0.78, G: 0.42, B: 0.02}
	bgSoft := pdf.RGB{R: 0.94, G: 0.96, B: 0.98}
	warnBg := pdf.RGB{R: 1.0, G: 0.96, B: 0.89}
	border := pdf.RGB{R: 0.72, G: 0.78, B: 0.84}
	body := pdf.RGB{R: 0.12, G: 0.16, B: 0.22}
	dim := pdf.RGB{R: 0.42, G: 0.48, B: 0.55}
	white := pdf.RGB{R: 1, G: 1, B: 1}

	doc := pdf.NewDocument(w, h)
	p := doc.AddPage()
	p.FillRect(0, h-88, w, 88, navy)
	p.FillRect(0, h-92, w, 4, teal)
	p.DrawText(margin, h-40, "CERTIFICATE OF CALIBRATION - DEMO SAMPLE", pdf.FontBold, 15, white)
	p.DrawText(margin, h-62, "AVLedger Tooling Crib - Traceable Calibration Sheet Preview", pdf.FontRegular, 10, pdf.RGB{R: 0.72, G: 0.86, B: 0.92})

	p.FillRect(margin, h-156, w-margin*2, 46, warnBg)
	p.StrokeRect(margin, h-156, w-margin*2, 46, amber, 1.0)
	p.DrawText(margin+12, h-128, "SYNTHETIC PUBLIC DEMO DOCUMENT - NOT A REAL LAB CERTIFICATE", pdf.FontBold, 9.5, amber)
	p.DrawText(margin+12, h-144, "Attach official ISO/IEC 17025 lab calibration PDFs or sticker photos to personal and Org tools.", pdf.FontRegular, 8.5, body)

	y := h - 196
	p.DrawText(margin, y, "1. INSTRUMENT IDENTIFICATION", pdf.FontBold, 11, navy)
	y -= 18
	rowH := 26.0
	col1W := 200.0
	col2W := w - margin*2 - col1W
	rows := [][2]string{
		{"PARAMETER", "DEMO SPECIFICATION"},
		{"Description", "Stahlwille Manoskop 730N/20 Torque Wrench"},
		{"Part Number / Tool ID", "P/N 50181020  |  ID: TW-014"},
		{"Serial Number", "SN-88412"},
		{"Measurement Range", "40 - 200 N.m (CW / CCW)"},
		{"Calibration Standard", "ISO 6789-2:2017 (Illustrative Demo)"},
		{"Result", "PASS - WITHIN +/- 3% TOLERANCE"},
	}
	for i, r := range rows {
		top := y - float64(i+1)*rowH
		if i == 0 {
			p.FillRect(margin, top, w-margin*2, rowH, navy)
			p.DrawText(margin+10, top+9, r[0], pdf.FontBold, 9, white)
			p.DrawText(margin+col1W+10, top+9, r[1], pdf.FontBold, 9, white)
		} else {
			if i%2 == 0 {
				p.FillRect(margin, top, w-margin*2, rowH, bgSoft)
			}
			p.StrokeRect(margin, top, col1W, rowH, border, 0.6)
			p.StrokeRect(margin+col1W, top, col2W, rowH, border, 0.6)
			p.DrawText(margin+10, top+9, r[0], pdf.FontBold, 8.8, body)
			clr := body
			if i == len(rows)-1 {
				clr = green
			}
			p.DrawText(margin+col1W+10, top+9, r[1], pdf.FontBold, 8.8, clr)
		}
	}

	p.DrawLine(margin, 52, w-margin, 52, border, 0.7)
	p.DrawText(margin, 36, "AVLedger Public Demo Attachment - Tooling Calibration Sample PDF", pdf.FontOblique, 8, dim)
	p.DrawTextRight(w-margin, 36, "Page 1 of 1", pdf.FontRegular, 8, dim)
	return doc.Bytes()
}
