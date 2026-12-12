package pdf

import (
	"bytes"
	"fmt"
	"strings"
)

// Font identifiers corresponding to PDF Standard 14 Type1 fonts.
const (
	FontRegular     = "F1" // Helvetica
	FontBold        = "F2" // Helvetica-Bold
	FontOblique     = "F3" // Helvetica-Oblique
	FontBoldOblique = "F4" // Helvetica-BoldOblique
)

// Standard Helvetica AFM character widths (in 1/1000 em) for WinAnsi bytes 32..255.
var helveticaWidths = [256]int{
	// 0..31 unused
	0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
	0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
	// 32..47: space ! " # $ % & ' ( ) * + , - . /
	278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
	// 48..63: 0..9 : ; < = > ?
	556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
	// 64..79: @ A..O
	1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
	// 80..95: P..Z [ \ ] ^ _
	667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
	// 96..111: ` a..o
	333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
	// 112..127: p..z { | } ~ DEL
	556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 0,
	// 128..159 (WinAnsi specials)
	556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0,
	0, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 667,
	// 160..191
	278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333,
	400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611,
	// 192..223
	667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
	722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
	// 224..255
	556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278,
	556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500,
}

var helveticaBoldWidths = [256]int{
	0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
	0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
	// 32..47
	278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
	// 48..63
	556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
	// 64..79
	975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
	// 80..95
	667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
	// 96..111
	333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
	// 112..127
	611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 0,
	// 128..159
	556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0,
	0, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 667,
	// 160..191
	278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333,
	400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611,
	// 192..223
	722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
	722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
	// 224..255
	556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278,
	611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556,
}

type RGB struct {
	R, G, B float64
}

type Document struct {
	PageWidth  float64
	PageHeight float64
	pages      []*Page
}

type Page struct {
	buf bytes.Buffer
}

func NewDocument(width, height float64) *Document {
	return &Document{
		PageWidth:  width,
		PageHeight: height,
	}
}

func (d *Document) AddPage() *Page {
	p := &Page{}
	d.pages = append(d.pages, p)
	return p
}

// toWinAnsi converts a UTF-8 string to Windows-1252 (WinAnsiEncoding) bytes.
func toWinAnsi(s string) []byte {
	out := make([]byte, 0, len(s))
	for _, r := range s {
		switch {
		case r >= 0x20 && r <= 0x7E:
			out = append(out, byte(r))
		case r >= 0xA0 && r <= 0xFF:
			out = append(out, byte(r))
		case r == '\t':
			out = append(out, ' ')
		case r == 0x20AC: // €
			out = append(out, 0x80)
		case r == 0x201A: // ‚
			out = append(out, 0x82)
		case r == 0x201E: // „
			out = append(out, 0x84)
		case r == 0x2026: // …
			out = append(out, 0x85)
		case r == 0x2018: // ‘
			out = append(out, 0x91)
		case r == 0x2019: // ’
			out = append(out, 0x92)
		case r == 0x201C: // “
			out = append(out, 0x93)
		case r == 0x201D: // ”
			out = append(out, 0x94)
		case r == 0x2022: // •
			out = append(out, 0x95)
		case r == 0x2013: // –
			out = append(out, 0x96)
		case r == 0x2014: // —
			out = append(out, 0x97)
		case r == 0x2122: // ™
			out = append(out, 0x99)
		default:
			if r >= 0x20 {
				out = append(out, '?')
			}
		}
	}
	return out
}

func escapePDFBytes(raw []byte) string {
	var b strings.Builder
	b.Grow(len(raw) + 8)
	b.WriteByte('(')
	for _, c := range raw {
		switch c {
		case '\\', '(', ')':
			b.WriteByte('\\')
			b.WriteByte(c)
		default:
			if c >= 0x20 && c <= 0x7E {
				b.WriteByte(c)
			} else {
				fmt.Fprintf(&b, "\\%03o", c)
			}
		}
	}
	b.WriteByte(')')
	return b.String()
}

// MeasureText returns the rendered width in points for a string in the given font and size.
func MeasureText(text, font string, size float64) float64 {
	raw := toWinAnsi(text)
	table := &helveticaWidths
	if font == FontBold || font == FontBoldOblique {
		table = &helveticaBoldWidths
	}
	total := 0
	for _, c := range raw {
		w := table[c]
		if w == 0 {
			w = 556
		}
		total += w
	}
	return float64(total) * size / 1000.0
}

// WrapText splits text into lines fitting within maxWidth points, respecting explicit newlines.
func WrapText(text, font string, size, maxWidth float64) []string {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	paragraphs := strings.Split(text, "\n")

	var lines []string
	for _, para := range paragraphs {
		para = strings.TrimSpace(para)
		if para == "" {
			continue
		}
		words := strings.Fields(para)
		current := ""
		for _, w := range words {
			// Handle single extra-long tokens (like long WO/SB codes) by breaking on character boundary.
			if MeasureText(w, font, size) > maxWidth {
				if current != "" {
					lines = append(lines, current)
					current = ""
				}
				runes := []rune(w)
				chunk := ""
				for _, r := range runes {
					next := chunk + string(r)
					if chunk != "" && MeasureText(next, font, size) > maxWidth {
						lines = append(lines, chunk)
						chunk = string(r)
					} else {
						chunk = next
					}
				}
				current = chunk
				continue
			}

			candidate := w
			if current != "" {
				candidate = current + " " + w
			}
			if current != "" && MeasureText(candidate, font, size) > maxWidth {
				lines = append(lines, current)
				current = w
			} else {
				current = candidate
			}
		}
		if current != "" {
			lines = append(lines, current)
		}
	}
	return lines
}

func (p *Page) SetFillRGB(c RGB) {
	fmt.Fprintf(&p.buf, "%.4f %.4f %.4f rg\n", c.R, c.G, c.B)
}

func (p *Page) SetStrokeRGB(c RGB) {
	fmt.Fprintf(&p.buf, "%.4f %.4f %.4f RG\n", c.R, c.G, c.B)
}

func (p *Page) SetLineWidth(w float64) {
	fmt.Fprintf(&p.buf, "%.3f w\n", w)
}

func (p *Page) FillRect(x, y, w, h float64, c RGB) {
	p.SetFillRGB(c)
	fmt.Fprintf(&p.buf, "%.2f %.2f %.2f %.2f re f\n", x, y, w, h)
}

func (p *Page) StrokeRect(x, y, w, h float64, c RGB, lw float64) {
	p.SetStrokeRGB(c)
	p.SetLineWidth(lw)
	fmt.Fprintf(&p.buf, "%.2f %.2f %.2f %.2f re S\n", x, y, w, h)
}

func (p *Page) DrawLine(x1, y1, x2, y2 float64, c RGB, lw float64) {
	p.SetStrokeRGB(c)
	p.SetLineWidth(lw)
	fmt.Fprintf(&p.buf, "%.2f %.2f m %.2f %.2f l S\n", x1, y1, x2, y2)
}

func (p *Page) DrawText(x, y float64, text, font string, size float64, c RGB) {
	if text == "" {
		return
	}
	p.SetFillRGB(c)
	fmt.Fprintf(&p.buf, "BT /%s %.2f Tf 1 0 0 1 %.2f %.2f Tm %s Tj ET\n",
		font, size, x, y, escapePDFBytes(toWinAnsi(text)))
}

func (p *Page) DrawTextRight(xRight, y float64, text, font string, size float64, c RGB) {
	w := MeasureText(text, font, size)
	p.DrawText(xRight-w, y, text, font, size, c)
}

func (p *Page) DrawTextCentered(xCenter, y float64, text, font string, size float64, c RGB) {
	w := MeasureText(text, font, size)
	p.DrawText(xCenter-w/2.0, y, text, font, size, c)
}

// Bytes compiles the PDF 1.4 binary stream with complete cross-reference table.
func (d *Document) Bytes() []byte {
	// Object IDs:
	// 1: Catalog
	// 2: Pages
	// 3..6: Fonts (F1 Regular, F2 Bold, F3 Oblique, F4 BoldOblique)
	// For each page i (0-based):
	//   pageObj = 7 + i*2
	//   contentObj = 7 + i*2 + 1
	totalObjs := 6 + len(d.pages)*2
	offsets := make([]int, totalObjs+1)

	var out bytes.Buffer
	out.WriteString("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n")

	writeObj := func(id int, body string) {
		offsets[id] = out.Len()
		fmt.Fprintf(&out, "%d 0 obj\n%s\nendobj\n", id, body)
	}

	writeObj(1, "<< /Type /Catalog /Pages 2 0 R >>")

	var kids strings.Builder
	for i := range d.pages {
		fmt.Fprintf(&kids, "%d 0 R ", 7+i*2)
	}
	writeObj(2, fmt.Sprintf("<< /Type /Pages /Kids [ %s] /Count %d >>", kids.String(), len(d.pages)))

	writeObj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
	writeObj(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
	writeObj(5, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>")
	writeObj(6, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-BoldOblique /Encoding /WinAnsiEncoding >>")

	fontDict := "<< /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >>"

	for i, pg := range d.pages {
		pageObjID := 7 + i*2
		contentObjID := pageObjID + 1

		writeObj(pageObjID, fmt.Sprintf(
			"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.2f %.2f] /Resources << /Font %s >> /Contents %d 0 R >>",
			d.PageWidth, d.PageHeight, fontDict, contentObjID,
		))

		stream := pg.buf.Bytes()
		offsets[contentObjID] = out.Len()
		fmt.Fprintf(&out, "%d 0 obj\n<< /Length %d >>\nstream\n", contentObjID, len(stream))
		out.Write(stream)
		out.WriteString("endstream\nendobj\n")
	}

	xrefPos := out.Len()
	fmt.Fprintf(&out, "xref\n0 %d\n", totalObjs+1)
	out.WriteString("0000000000 65535 f \n")
	for id := 1; id <= totalObjs; id++ {
		fmt.Fprintf(&out, "%010d 00000 n \n", offsets[id])
	}

	fmt.Fprintf(&out, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", totalObjs+1, xrefPos)
	return out.Bytes()
}
