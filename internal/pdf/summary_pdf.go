package pdf

import (
	"fmt"
	"math"
	"strings"
	"time"
)

// SummaryBucket represents a count + hours grouping for charts and tables on the Part-66 cover sheet.
type SummaryBucket struct {
	Key   string
	Count int
	Hours float64
	Extra string // optional compact metadata (e.g. "3 regs / 12 ATA")
}

// SummaryATACount represents logged tasks & hours for a single 2-digit ATA 100 chapter.
type SummaryATACount struct {
	Code  string
	Count int
	Hours float64
}

// SummaryMonthCount represents aggregated tasks & hours for a single YYYY-MM month.
type SummaryMonthCount struct {
	Month string // YYYY-MM
	Count int
	Hours float64
}

// Part66SummaryData holds all pre-aggregated fields needed to render the A4 Landscape
// personal Maintenance Experience Summary Cover Sheet (self-declared attachment to Logbook).
type Part66SummaryData struct {
	EngineerName     string
	LicenceNumber    string
	Organization     string
	ExportDate       string // YYYY-MM-DD or DD/MM/YYYY; defaults to today
	Lang             string // "en" (default), "it", "es"
	Purpose          string // selects personal summary layout ("General", "Continuity 6-in-24M", "Aircraft Type & ATA")
	AircraftFilter   string // "" means All Aircraft
	CategoryFilter   string // "" means All Categories
	DateFrom         string // YYYY-MM-DD (filter or earliest entry)
	DateTo           string // YYYY-MM-DD (filter or latest entry)
	TotalTasks       int
	TotalHours       float64
	VerifiedTasks    int
	CRSTasks         int
	DistinctAircraft int
	DistinctRegs     int
	DistinctATAs     int
	ActiveMonths     int
	Recency24MMonths int
	Recency24MTarget int
	ByJobType        []SummaryBucket
	ByCategory       []SummaryBucket
	ByTaskType       []SummaryBucket
	ByPrivilege      []SummaryBucket
	ByAircraft       []SummaryBucket
	ByAssessor       []SummaryBucket
	ByATA            []SummaryATACount
	ByMonth          []SummaryMonthCount
}

type ataShortSpec struct {
	Code  string
	Label string
}

// All 48 standard EASA / ATA 100 chapters (matching web/js/ata.js 1:1).
var standardATA48 = []ataShortSpec{
	{"05", "Time Limits"},
	{"06", "Dimensions"},
	{"07", "Lifting/Shoring"},
	{"08", "Level/Weigh"},
	{"09", "Towing/Taxi"},
	{"10", "Parking/RTS"},
	{"11", "Placards"},
	{"12", "Servicing"},
	{"20", "Std Prac AF"},
	{"21", "Air Cond"},
	{"22", "Auto Flight"},
	{"23", "Comms"},
	{"24", "Electrical"},
	{"25", "Equip/Furn"},
	{"26", "Fire Prot"},
	{"27", "Flight Ctrl"},
	{"28", "Fuel"},
	{"29", "Hydraulic"},
	{"30", "Ice & Rain"},
	{"31", "Indicating"},
	{"32", "Landing Gear"},
	{"33", "Lights"},
	{"34", "Navigation"},
	{"35", "Oxygen"},
	{"36", "Pneumatic"},
	{"38", "Water/Waste"},
	{"45", "CMS / BITE"},
	{"46", "Info Systems"},
	{"47", "Inert Gas"},
	{"49", "APU"},
	{"51", "Structures"},
	{"52", "Doors"},
	{"53", "Fuselage"},
	{"54", "Nacelles"},
	{"55", "Stabilizers"},
	{"56", "Windows"},
	{"57", "Wings"},
	{"70", "Std Prac Eng"},
	{"71", "Power Plant"},
	{"72", "Engine"},
	{"73", "Eng Fuel"},
	{"74", "Ignition"},
	{"75", "Eng Air"},
	{"76", "Eng Controls"},
	{"77", "Eng Indic"},
	{"78", "Exhaust/TR"},
	{"79", "Oil"},
	{"80", "Starting"},
}

type coverTemplateKind string

const (
	tplGeneral    coverTemplateKind = "general"
	tplContinuity coverTemplateKind = "continuity"
	tplTypeATA    coverTemplateKind = "typeata"
)

func resolveCoverTemplate(purpose string) coverTemplateKind {
	p := strings.ToLower(strings.TrimSpace(purpose))
	switch {
	case strings.Contains(p, "continuity") || strings.Contains(p, "continuit") || strings.Contains(p, "continuidad") ||
		strings.Contains(p, "6-in-24") || strings.Contains(p, "6-en-24") || strings.Contains(p, "24-month") || strings.Contains(p, "24 mesi"):
		return tplContinuity
	case strings.Contains(p, "aircraft type") || strings.Contains(p, "type & ata") || strings.Contains(p, "aeromobile & ata") ||
		strings.Contains(p, "aeronave y ata") || strings.Contains(p, "breakdown"):
		return tplTypeATA
	default:
		return tplGeneral
	}
}

type coverPalette struct {
	Accent       RGB // top divider, badge fill, main accent
	AccentDark   RGB // title highlight / header text
	HeaderBg     RGB // section box header tint
	ATAFill      RGB // covered ATA cell fill
	ATAFillHigh  RGB // >=5 tasks ATA cell fill
	BarPrimary   RGB
	BarSecondary RGB
}

func getCoverPalette(tpl coverTemplateKind) coverPalette {
	switch tpl {
	case tplContinuity:
		return coverPalette{
			Accent:       RGB{0.098, 0.478, 0.255}, // Emerald Green #197A41
			AccentDark:   RGB{0.067, 0.341, 0.180},
			HeaderBg:     RGB{0.894, 0.949, 0.914}, // Soft Mint #E4F2E9
			ATAFill:      RGB{0.875, 0.945, 0.902},
			ATAFillHigh:  RGB{0.745, 0.890, 0.804},
			BarPrimary:   RGB{0.098, 0.478, 0.255},
			BarSecondary: RGB{0.086, 0.431, 0.545},
		}
	case tplTypeATA:
		return coverPalette{
			Accent:       RGB{0.761, 0.404, 0.039}, // Aviation Amber #C2670A
			AccentDark:   RGB{0.569, 0.290, 0.020},
			HeaderBg:     RGB{0.976, 0.937, 0.882}, // Soft Amber #F9EFE1
			ATAFill:      RGB{0.980, 0.937, 0.871},
			ATAFillHigh:  RGB{0.953, 0.859, 0.722},
			BarPrimary:   RGB{0.761, 0.404, 0.039},
			BarSecondary: RGB{0.086, 0.431, 0.545},
		}
	default: // tplGeneral
		return coverPalette{
			Accent:       RGB{0.086, 0.431, 0.545}, // AVLedger Teal #166E8B
			AccentDark:   RGB{0.059, 0.302, 0.388},
			HeaderBg:     colorHeaderBg,
			ATAFill:      RGB{0.855, 0.929, 0.957},
			ATAFillHigh:  RGB{0.733, 0.875, 0.925},
			BarPrimary:   RGB{0.086, 0.431, 0.545},
			BarSecondary: RGB{0.788, 0.412, 0.055},
		}
	}
}

type summaryStrings struct {
	DocTitle       string
	BadgeText      string
	PurposeDisplay string
	PurposeLbl     string
	AircraftLbl    string
	PeriodLbl      string
	AllAircraft    string
	AllPeriod      string
	NameLbl        string
	LicenceLbl     string
	OrgLbl         string
	DateLbl        string
	KpiTasks       string
	KpiHours       string
	KpiATA         string
	KpiAircraft    string
	KpiRecency     string
	KpiTypeVer     string
	TypesWord      string
	RegsWord       string
	MonthsWord     string
	ActiveWord     string
	LoggedWord     string
	VerifiersWord  string
	AvgTaskFmt     string
	RecencyOK      string
	RecencyWarn    string
	SecJobCat      string
	SecTaskPriv    string
	SecAllTasks    string
	SecJobPriv     string
	SecMonthly24M  string
	SecAircraft    string
	SecAssessors   string
	SecATAMatrix   string
	ATALegend      string
	ColAircraft    string
	ColScope       string
	ColTasks       string
	ColHours       string
	ColAssessor    string
	NoData         string
	NoMonthlyData  string
	Declaration    string
	Disclaimer     string
	SigEngineer    string
	SigPlaceDate   string
	FooterCover    string
	FooterAttached string
}

func getSummaryStrings(lang string, tpl coverTemplateKind) summaryStrings {
	l := strings.ToLower(strings.TrimSpace(lang))
	var s summaryStrings

	switch l {
	case "it":
		s = summaryStrings{
			PurposeLbl:    "Tipo",
			AircraftLbl:   "Aeromobile",
			PeriodLbl:     "Periodo",
			AllAircraft:   "Tutti gli aeromobili",
			AllPeriod:     "Storico completo",
			NameLbl:       "Nome:",
			LicenceLbl:    "Licenza AML:",
			OrgLbl:        "Organizzazione:",
			DateLbl:       "Data:",
			KpiTasks:      "TASK REGISTRATE",
			KpiHours:      "ORE TOTALI",
			KpiATA:        "COPERTURA ATA 100",
			KpiAircraft:   "FLOTTA / MARCHE",
			KpiRecency:    "CONTINUITÀ 6-IN-24M",
			KpiTypeVer:    "TASK CON VERIFIED BY",
			TypesWord:     "tipi",
			RegsWord:      "marche",
			MonthsWord:    "mesi",
			ActiveWord:    "attivi",
			LoggedWord:    "annotate",
			VerifiersWord: "riferimenti",
			AvgTaskFmt:    "media %s / task",
			RecencyOK:     "ALMENO 6 MESI",
			RecencyWarn:   "SOTTO 6 MESI",
			SecJobCat:     "DISTRIBUZIONE JOB TYPE & CATEGORIA",
			SecTaskPriv:   "TASK TYPES & PRIVILEGI",
			SecAllTasks:   "DETTAGLIO COMPLETO TASK TYPES (TUTTI GLI 8 CODICI)",
			SecJobPriv:    "AMBIENTE MANUTENZIONE & RUOLO / PRIVILEGIO",
			SecMonthly24M: "ANDAMENTO MENSILE ATTIVITÀ (CONTROLLO 6-IN-24M)",
			SecAircraft:   "ESPERIENZA PER AEROMOBILE / MOTORE",
			SecAssessors:  "RIFERIMENTI VERIFIED BY REGISTRATI NEL LOGBOOK",
			SecATAMatrix:  "MATRICE COPERTURA CAPITOLI ATA 100 (48 CAPITOLI STANDARD)",
			ATALegend:     "Colorato = Coperto (task x ore)  |  Bianco = Nessuna task",
			ColAircraft:   "AEROMOBILE / MOTORE",
			ColScope:      "REG / ATA",
			ColTasks:      "TASK",
			ColHours:      "ORE",
			ColAssessor:   "VERIFIED BY (REGISTRATO)",
			NoData:        "Nessun dato nel periodo selezionato",
			NoMonthlyData: "Nessuna attività mensile nel periodo",
			Declaration:   "Autodichiarazione del tecnico: dichiaro che il presente riepilogo rispecchia fedelmente le attività annotate nel mio Logbook personale allegato.",
			Disclaimer:    "Riepilogo personale di supporto al Logbook - documento autocertificato che non sostituisce i moduli ufficiali di MRO o Autorità competenti.",
			SigEngineer:   "Firma del Tecnico:",
			SigPlaceDate:  "Luogo e Data:",
		}
		switch tpl {
		case tplContinuity:
			s.DocTitle = "RIEPILOGO PERSONALE CONTINUITÀ ESPERIENZA (6-IN-24M)"
			s.BadgeText = "PERSONALE | 6-IN-24M"
			s.PurposeDisplay = "Riepilogo Personale Continuità 24 Mesi (6-in-24M)"
			s.FooterCover = "AVLedger - Riepilogo Personale Continuità 6-in-24M"
			s.FooterAttached = "AVLedger - Riepilogo Personale 6-in-24M (%d pagine Logbook allegate)"
		case tplTypeATA:
			s.DocTitle = "RIEPILOGO PERSONALE ESPERIENZA PER AEROMOBILE & ATA"
			s.BadgeText = "PERSONALE | TIPO & ATA"
			s.PurposeDisplay = "Riepilogo Tecnico Personale per Aeromobile & ATA"
			s.SecATAMatrix = "MATRICE COPERTURA ATA 100 PER AEROMOBILE / PERIODO (48 CAPITOLI)"
			s.FooterCover = "AVLedger - Riepilogo Personale Aeromobile & ATA"
			s.FooterAttached = "AVLedger - Riepilogo Personale Tipo/ATA (%d pagine Logbook allegate)"
		default:
			s.DocTitle = "RIEPILOGO PERSONALE ESPERIENZA DI MANUTENZIONE"
			s.BadgeText = "PERSONALE | RIEPILOGO"
			s.PurposeDisplay = "Riepilogo Generale Esperienza di Manutenzione"
			s.FooterCover = "AVLedger - Riepilogo Generale Esperienza (Personale)"
			s.FooterAttached = "AVLedger - Riepilogo Generale (%d pagine Logbook allegate)"
		}

	case "es":
		s = summaryStrings{
			PurposeLbl:    "Tipo",
			AircraftLbl:   "Aeronave",
			PeriodLbl:     "Periodo",
			AllAircraft:   "Todas las aeronaves",
			AllPeriod:     "Historial completo",
			NameLbl:       "Nombre:",
			LicenceLbl:    "Licencia AML:",
			OrgLbl:        "Organización:",
			DateLbl:       "Fecha:",
			KpiTasks:      "TAREAS REGISTRADAS",
			KpiHours:      "HORAS TOTALES",
			KpiATA:        "COBERTURA ATA 100",
			KpiAircraft:   "FLOTA / MATRÍCULAS",
			KpiRecency:    "CONTINUIDAD 6-EN-24M",
			KpiTypeVer:    "TAREAS CON VERIFIED BY",
			TypesWord:     "tipos",
			RegsWord:      "matr.",
			MonthsWord:    "meses",
			ActiveWord:    "activos",
			LoggedWord:    "anotadas",
			VerifiersWord: "referencias",
			AvgTaskFmt:    "media %s / tarea",
			RecencyOK:     "AL MENOS 6 MESES",
			RecencyWarn:   "BAJO 6 MESES",
			SecJobCat:     "DISTRIBUCIÓN JOB TYPE Y CATEGORÍA",
			SecTaskPriv:   "TASK TYPES Y PRIVILEGIOS",
			SecAllTasks:   "DETALLE COMPLETO DE TASK TYPES (LOS 8 CÓDIGOS)",
			SecJobPriv:    "ENTORNO MANTENIMIENTO Y ROL / PRIVILEGIO",
			SecMonthly24M: "ACTIVIDAD MENSUAL (CONTROL DE CONTINUIDAD 6-EN-24M)",
			SecAircraft:   "EXPERIENCIA POR AERONAVE / MOTOR",
			SecAssessors:  "REFERENCIAS VERIFIED BY REGISTRADAS EN EL LOGBOOK",
			SecATAMatrix:  "MATRIZ DE COBERTURA CAPÍTULOS ATA 100 (48 CAPÍTULOS)",
			ATALegend:     "Sombreado = Cubierto (tareas x horas)  |  Blanco = Sin registros",
			ColAircraft:   "AERONAVE / MOTOR",
			ColScope:      "REG / ATA",
			ColTasks:      "TAREAS",
			ColHours:      "HORAS",
			ColAssessor:   "VERIFIED BY (REGISTRADO)",
			NoData:        "Sin datos en el periodo seleccionado",
			NoMonthlyData: "Sin actividad mensual en el periodo",
			Declaration:   "Autodeclaración del técnico: declaro que este resumen personal refleja fielmente las tareas registradas en mi Logbook personal adjunto.",
			Disclaimer:    "Resumen personal de apoyo al Logbook - documento autodeclarado que no sustituye a los formularios oficiales de MRO o Autoridades.",
			SigEngineer:   "Firma del Técnico:",
			SigPlaceDate:  "Lugar y Fecha:",
		}
		switch tpl {
		case tplContinuity:
			s.DocTitle = "RESUMEN PERSONAL DE CONTINUIDAD (6-EN-24M)"
			s.BadgeText = "PERSONAL | 6-EN-24M"
			s.PurposeDisplay = "Resumen Personal de Continuidad 24 Meses (6-en-24M)"
			s.FooterCover = "AVLedger - Resumen Personal Continuidad 6-en-24M"
			s.FooterAttached = "AVLedger - Resumen Personal 6-en-24M (%d páginas Logbook adjuntas)"
		case tplTypeATA:
			s.DocTitle = "RESUMEN PERSONAL POR AERONAVE Y CAPÍTULOS ATA"
			s.BadgeText = "PERSONAL | TIPO Y ATA"
			s.PurposeDisplay = "Resumen Técnico Personal por Aeronave y ATA"
			s.SecATAMatrix = "MATRIZ COBERTURA ATA 100 POR AERONAVE / PERIODO (48 CAPÍTULOS)"
			s.FooterCover = "AVLedger - Resumen Personal Aeronave y ATA"
			s.FooterAttached = "AVLedger - Resumen Personal Tipo/ATA (%d páginas Logbook adjuntas)"
		default:
			s.DocTitle = "RESUMEN PERSONAL DE EXPERIENCIA DE MANTENIMIENTO"
			s.BadgeText = "PERSONAL | RESUMEN"
			s.PurposeDisplay = "Resumen General de Experiencia de Mantenimiento"
			s.FooterCover = "AVLedger - Resumen General de Experiencia (Personal)"
			s.FooterAttached = "AVLedger - Resumen General (%d páginas Logbook adjuntas)"
		}

	default: // English (EASA standard)
		s = summaryStrings{
			PurposeLbl:    "Sheet",
			AircraftLbl:   "Aircraft",
			PeriodLbl:     "Period",
			AllAircraft:   "All Aircraft Types",
			AllPeriod:     "Full History",
			NameLbl:       "Name:",
			LicenceLbl:    "AML Licence:",
			OrgLbl:        "Organization:",
			DateLbl:       "Date:",
			KpiTasks:      "LOGGED TASKS",
			KpiHours:      "TOTAL HOURS",
			KpiATA:        "ATA 100 COVERAGE",
			KpiAircraft:   "AIRCRAFT / REGS",
			KpiRecency:    "6-IN-24M CONTINUITY",
			KpiTypeVer:    "VERIFIED BY LOGGED",
			TypesWord:     "types",
			RegsWord:      "regs",
			MonthsWord:    "mos",
			ActiveWord:    "active",
			LoggedWord:    "logged",
			VerifiersWord: "refs",
			AvgTaskFmt:    "avg %s / task",
			RecencyOK:     "6+ MONTHS MET",
			RecencyWarn:   "BELOW 6 MOS",
			SecJobCat:     "JOB TYPE & CATEGORY DISTRIBUTION",
			SecTaskPriv:   "TASK TYPES & PRIVILEGES",
			SecAllTasks:   "COMPLETE TASK TYPE BREAKDOWN (ALL 8 CODES)",
			SecJobPriv:    "MAINTENANCE ENVIRONMENT & PRIVILEGE / ROLE",
			SecMonthly24M: "MONTHLY ACTIVITY TIMELINE (6-IN-24M SELF-CHECK)",
			SecAircraft:   "EXPERIENCE BY AIRCRAFT / ENGINE",
			SecAssessors:  "RECORDED VERIFIED-BY REFERENCES IN LOGBOOK",
			SecATAMatrix:  "ATA 100 CHAPTER COVERAGE MATRIX (48 STANDARD CHAPTERS)",
			ATALegend:     "Shaded = Covered (tasks x hours)  |  White = Not logged",
			ColAircraft:   "AIRCRAFT / ENGINE",
			ColScope:      "REGS / ATA",
			ColTasks:      "TASKS",
			ColHours:      "HOURS",
			ColAssessor:   "VERIFIED BY (RECORDED)",
			NoData:        "No entries in selected period",
			NoMonthlyData: "No monthly activity in selected period",
			Declaration:   "Engineer self-declaration: I hereby declare that this personal summary accurately reflects the maintenance tasks recorded in my attached Logbook.",
			Disclaimer:    "Personal Logbook supporting cover sheet - self-declared summary; does not replace official Competent Authority or Part-145 MRO forms.",
			SigEngineer:   "Engineer Signature:",
			SigPlaceDate:  "Place & Date:",
		}
		switch tpl {
		case tplContinuity:
			s.DocTitle = "PERSONAL MAINTENANCE CONTINUITY SUMMARY (6-IN-24M)"
			s.BadgeText = "PERSONAL | 6-IN-24M"
			s.PurposeDisplay = "Personal 24-Month Continuity Summary (6-in-24M)"
			s.FooterCover = "AVLedger - Personal Continuity Summary (6-in-24M)"
			s.FooterAttached = "AVLedger - Personal 6-in-24M Summary (%d Logbook pages attached)"
		case tplTypeATA:
			s.DocTitle = "PERSONAL AIRCRAFT TYPE & ATA BREAKDOWN SUMMARY"
			s.BadgeText = "PERSONAL | TYPE & ATA"
			s.PurposeDisplay = "Personal Aircraft Type & ATA Breakdown"
			s.SecATAMatrix = "ATA 100 CHAPTER COVERAGE BY AIRCRAFT / PERIOD (48 CHAPTERS)"
			s.FooterCover = "AVLedger - Personal Aircraft Type & ATA Summary"
			s.FooterAttached = "AVLedger - Personal Type/ATA Summary (%d Logbook pages attached)"
		default:
			s.DocTitle = "PERSONAL MAINTENANCE EXPERIENCE SUMMARY"
			s.BadgeText = "PERSONAL | SUMMARY"
			s.PurposeDisplay = "General Maintenance Experience Summary"
			s.FooterCover = "AVLedger - Personal General Experience Summary"
			s.FooterAttached = "AVLedger - Personal Summary (%d Logbook pages attached)"
		}
	}

	return s
}

var (
	colorSumTealBar   = RGB{0.086, 0.431, 0.545} // #166E8B
	colorSumAmberBar  = RGB{0.788, 0.412, 0.055} // #C9690E
	colorSumGreenBar  = RGB{0.114, 0.502, 0.247} // #1D803F
	colorSumTrack     = RGB{0.890, 0.918, 0.941} // #E3EAF0
	colorSumLightLine = RGB{0.745, 0.796, 0.843} // #BECBD7
	colorSumSoftBg    = RGB{0.953, 0.969, 0.980} // #F3F7FA
)

func drawTextCenter(pg *Page, x, y, boxW float64, text, font string, size float64, col RGB) {
	tw := MeasureText(text, font, size)
	pg.DrawText(x+(boxW-tw)/2.0, y, text, font, size, col)
}

func truncToWidth(s, font string, size, maxW float64) string {
	s = strings.TrimSpace(s)
	if MeasureText(s, font, size) <= maxW {
		return s
	}
	ell := "..."
	runes := []rune(s)
	for len(runes) > 1 {
		runes = runes[:len(runes)-1]
		cand := strings.TrimSpace(string(runes)) + ell
		if MeasureText(cand, font, size) <= maxW {
			return cand
		}
	}
	return ell
}

func formatSumHours(h float64) string {
	if h <= 0 {
		return "0h"
	}
	return formatDuration(h) + "h"
}

// GeneratePart66SummaryPDF creates a standalone 1-page A4 Landscape personal experience cover sheet PDF.
func GeneratePart66SummaryPDF(data Part66SummaryData) []byte {
	doc := NewDocument(pageW, pageH)
	pg := doc.AddPage()
	drawPart66CoverPage(pg, data, 0)
	return doc.Bytes()
}

// drawPart66CoverPage renders the full A4 Landscape personal Maintenance Experience Summary Cover Sheet.
// Only engineer self-certifiable layouts are generated; it does not imitate official Authority/MRO forms.
func drawPart66CoverPage(pg *Page, data Part66SummaryData, attachedLogbookPages int) {
	tpl := resolveCoverTemplate(data.Purpose)
	pal := getCoverPalette(tpl)
	str := getSummaryStrings(data.Lang, tpl)

	exportDate := strings.TrimSpace(data.ExportDate)
	if exportDate == "" {
		exportDate = time.Now().Format("02/01/2006")
	} else {
		exportDate = formatDisplayDate(exportDate)
	}

	usableW := pageW - marginX*2 // 785.89 pt
	xLeft := marginX
	xRight := pageW - marginX

	// Top template color accent strip
	pg.FillRect(xLeft, 570.5, usableW, 3.2, pal.Accent)

	// ── BAND 1: Header (y = 524 .. 568) ──
	pg.DrawText(xLeft, 550.5, truncToWidth(str.DocTitle, FontBold, 12.0, usableW-205), FontBold, 12.0, pal.AccentDark)

	acLabel := strings.TrimSpace(data.AircraftFilter)
	if acLabel == "" {
		acLabel = str.AllAircraft
	}
	if cat := strings.TrimSpace(data.CategoryFilter); cat != "" && !strings.EqualFold(cat, "ALL") {
		acLabel += "  [" + cat + "]"
	}
	periodLabel := str.AllPeriod
	if data.DateFrom != "" && data.DateTo != "" {
		periodLabel = formatDisplayDate(data.DateFrom) + " - " + formatDisplayDate(data.DateTo)
	} else if data.DateFrom != "" {
		periodLabel = ">= " + formatDisplayDate(data.DateFrom)
	} else if data.DateTo != "" {
		periodLabel = "<= " + formatDisplayDate(data.DateTo)
	}

	subLine := fmt.Sprintf("%s: %s   |   %s: %s   |   %s: %s",
		str.PurposeLbl, str.PurposeDisplay, str.AircraftLbl, acLabel, str.PeriodLbl, periodLabel)
	pg.DrawText(xLeft, 535.5, truncToWidth(subLine, FontRegular, 7.6, usableW-205), FontRegular, 7.6, colorLogoBar)

	// Right header: Personal template badge pill + AVL brand mark
	logoText := "AVL"
	logoSize := 20.0
	logoW := MeasureText(logoText, FontBold, logoSize)
	pg.DrawTextRight(xRight, 548.0, logoText, FontBold, logoSize, colorTitle)
	pg.FillRect(xRight-logoW-1.0, 538.5, logoW+2.0, 2.3, pal.Accent)

	badgeW := MeasureText(str.BadgeText, FontBold, 7.2) + 14.0
	badgeX := xRight - logoW - 14.0 - badgeW
	pg.FillRect(badgeX, 544.5, badgeW, 15.5, pal.Accent)
	drawTextCenter(pg, badgeX, 549.5, badgeW, str.BadgeText, FontBold, 7.2, colorWhite)

	pg.DrawLine(xLeft, 526.0, xRight, 526.0, pal.Accent, 1.1)

	// ── BAND 2: Engineer Profile Bar + 5 KPI Boxes (y = 455 .. 518) ──
	const profBotY = 499.0
	const profH = 19.0
	pg.FillRect(xLeft, profBotY, usableW, profH, pal.HeaderBg)
	pg.StrokeRect(xLeft, profBotY, usableW, profH, colorBorder, 0.55)

	metaY := profBotY + 6.2
	pg.DrawText(xLeft+7, metaY, str.NameLbl, FontBold, 7.6, pal.AccentDark)
	pg.DrawText(xLeft+42, metaY, truncToWidth(fallbackDash(data.EngineerName), FontRegular, 7.8, 170), FontRegular, 7.8, colorBodyText)

	pg.DrawText(xLeft+222, metaY, str.LicenceLbl, FontBold, 7.6, pal.AccentDark)
	pg.DrawText(xLeft+280, metaY, truncToWidth(fallbackDash(data.LicenceNumber), FontRegular, 7.8, 130), FontRegular, 7.8, colorBodyText)

	pg.DrawText(xLeft+420, metaY, str.OrgLbl, FontBold, 7.6, pal.AccentDark)
	pg.DrawText(xLeft+488, metaY, truncToWidth(fallbackDash(data.Organization), FontRegular, 7.8, 172), FontRegular, 7.8, colorBodyText)

	pg.DrawText(xLeft+670, metaY, str.DateLbl, FontBold, 7.6, pal.AccentDark)
	pg.DrawText(xLeft+700, metaY, exportDate, FontRegular, 7.8, colorBodyText)

	// 5 KPI cards (y = 455 .. 493, h = 38)
	const kpiBotY = 455.0
	const kpiH = 38.0
	const kpiGap = 7.0
	kpiW := (usableW - kpiGap*4) / 5.0

	ataPct := 0
	if len(standardATA48) > 0 {
		ataPct = int(math.Round(float64(data.DistinctATAs) * 100.0 / float64(len(standardATA48))))
	}
	recTarget := data.Recency24MTarget
	if recTarget <= 0 {
		recTarget = 6
	}
	recCompliant := data.Recency24MMonths >= recTarget
	recStatusShort := fmt.Sprintf("%d/%dM", data.Recency24MMonths, recTarget)
	recAccent := colorSumAmberBar
	if recCompliant {
		recAccent = colorSumGreenBar
	}

	verPct := 0
	if data.TotalTasks > 0 {
		verPct = int(math.Round(float64(data.VerifiedTasks) * 100.0 / float64(data.TotalTasks)))
	}

	type kpiBox struct {
		lbl    string
		val    string
		sub    string
		accent RGB
	}

	var kpi5 kpiBox
	switch tpl {
	case tplContinuity:
		statusWord := str.RecencyWarn
		if recCompliant {
			statusWord = str.RecencyOK
		}
		kpi5 = kpiBox{
			lbl:    str.KpiRecency,
			val:    fmt.Sprintf("%d / %d %s", data.Recency24MMonths, recTarget, str.MonthsWord),
			sub:    fmt.Sprintf("%s (%d %s %s)", statusWord, data.ActiveMonths, str.MonthsWord, str.ActiveWord),
			accent: recAccent,
		}
	case tplTypeATA:
		kpi5 = kpiBox{
			lbl:    str.KpiTypeVer,
			val:    fmt.Sprintf("%d%% %s", verPct, str.LoggedWord),
			sub:    fmt.Sprintf("%d/%d | %d %s", data.VerifiedTasks, data.TotalTasks, len(data.ByAssessor), str.VerifiersWord),
			accent: pal.Accent,
		}
	default:
		recWord := recStatusShort
		if recCompliant {
			recWord += " OK"
		}
		kpi5 = kpiBox{
			lbl:    str.KpiRecency,
			val:    fmt.Sprintf("%d %s", data.ActiveMonths, str.MonthsWord),
			sub:    "24M: " + recWord,
			accent: recAccent,
		}
	}

	kpis := []kpiBox{
		{str.KpiTasks, fmt.Sprintf("%d", data.TotalTasks), formatDateSpanSub(data.DateFrom, data.DateTo), pal.Accent},
		{str.KpiHours, formatSumHours(data.TotalHours), avgHoursPerTask(data.TotalHours, data.TotalTasks, str.AvgTaskFmt), colorSumAmberBar},
		{str.KpiATA, fmt.Sprintf("%d / %d", data.DistinctATAs, len(standardATA48)), fmt.Sprintf("%d%% ATA 100", ataPct), colorSumGreenBar},
		{str.KpiAircraft, fmt.Sprintf("%d / %d", data.DistinctAircraft, data.DistinctRegs), fmt.Sprintf("%s / %s", str.TypesWord, str.RegsWord), colorTitle},
		kpi5,
	}

	for i, k := range kpis {
		kx := xLeft + float64(i)*(kpiW+kpiGap)
		pg.FillRect(kx, kpiBotY, kpiW, kpiH, colorWhite)
		pg.FillRect(kx, kpiBotY, 3.0, kpiH, k.accent)
		pg.StrokeRect(kx, kpiBotY, kpiW, kpiH, colorSumLightLine, 0.55)
		pg.DrawText(kx+8, kpiBotY+28.5, truncToWidth(k.lbl, FontBold, 6.2, kpiW-11), FontBold, 6.2, colorFooterDim)
		pg.DrawText(kx+8, kpiBotY+14.5, truncToWidth(k.val, FontBold, 11.2, kpiW-11), FontBold, 11.2, k.accent)
		pg.DrawText(kx+8, kpiBotY+4.5, truncToWidth(k.sub, FontRegular, 6.5, kpiW-11), FontRegular, 6.5, colorFooterDim)
	}

	// ── BAND 3: Two-Column Analytical Breakdown (y = 304 .. 445) ──
	const colGap = 10.0
	leftW := 386.0
	rightX := xLeft + leftW + colGap
	rightW := usableW - leftW - colGap // 389.89 pt
	halfW := (leftW - 18.0) / 2.0

	switch tpl {
	case tplContinuity:
		// 3A: Job Type & Category
		drawSummarySectionBox(pg, xLeft, 378.0, leftW, 67.0, str.SecJobCat, pal)
		drawHorizontalBars(pg, xLeft+7, 424.0, halfW, data.ByJobType, data.TotalTasks, colorSumAmberBar, 4, str.NoData)
		pg.DrawLine(xLeft+leftW/2.0, 382.0, xLeft+leftW/2.0, 428.0, colorSumLightLine, 0.45)
		drawHorizontalBars(pg, xLeft+leftW/2.0+6, 424.0, halfW, data.ByCategory, data.TotalTasks, pal.Accent, 4, str.NoData)

		// 3B: Monthly Continuity Bar Chart (self-check for 6-in-24M continuity)
		drawSummarySectionBox(pg, xLeft, 304.0, leftW, 67.0, str.SecMonthly24M, pal)
		drawMonthlyMiniChart(pg, xLeft+7, 307.0, leftW-14.0, 46.5, data.ByMonth, pal.Accent, str.NoMonthlyData)

		// 3C: Experience by Aircraft / Engine
		drawSummarySectionBox(pg, rightX, 378.0, rightW, 67.0, str.SecAircraft, pal)
		drawCompactBucketTable(pg, rightX+6, 429.0, rightW-12, data.ByAircraft, str.ColAircraft, str.ColScope, str.ColTasks, str.ColHours, 4, str.NoData, pal.Accent)

		// 3D: Recorded Verified-By references
		drawSummarySectionBox(pg, rightX, 304.0, rightW, 67.0, str.SecAssessors, pal)
		drawCompactBucketTable(pg, rightX+6, 355.0, rightW-12, data.ByAssessor, str.ColAssessor, "", str.ColTasks, str.ColHours, 4, str.NoData, pal.Accent)

	case tplTypeATA:
		// 3A: Full 2-column Task Types breakdown (up to all 8 codes)
		drawSummarySectionBox(pg, xLeft, 378.0, leftW, 67.0, str.SecAllTasks, pal)
		drawTwoColHorizontalBars(pg, xLeft+7, 424.0, leftW-14.0, data.ByTaskType, data.TotalTasks, pal.Accent, str.NoData)

		// 3B: Maintenance Environment & Privilege
		drawSummarySectionBox(pg, xLeft, 304.0, leftW, 67.0, str.SecJobPriv, pal)
		drawHorizontalBars(pg, xLeft+7, 350.0, halfW, data.ByJobType, data.TotalTasks, pal.BarSecondary, 4, str.NoData)
		pg.DrawLine(xLeft+leftW/2.0, 308.0, xLeft+leftW/2.0, 354.0, colorSumLightLine, 0.45)
		drawHorizontalBars(pg, xLeft+leftW/2.0+6, 350.0, halfW, data.ByPrivilege, data.TotalTasks, colorSumGreenBar, 4, str.NoData)

		// 3C: Experience by Aircraft / Engine
		drawSummarySectionBox(pg, rightX, 378.0, rightW, 67.0, str.SecAircraft, pal)
		drawCompactBucketTable(pg, rightX+6, 429.0, rightW-12, data.ByAircraft, str.ColAircraft, str.ColScope, str.ColTasks, str.ColHours, 4, str.NoData, pal.Accent)

		// 3D: Recorded Verified-By references
		drawSummarySectionBox(pg, rightX, 304.0, rightW, 67.0, str.SecAssessors, pal)
		drawCompactBucketTable(pg, rightX+6, 355.0, rightW-12, data.ByAssessor, str.ColAssessor, "", str.ColTasks, str.ColHours, 4, str.NoData, pal.Accent)

	default: // tplGeneral
		drawSummarySectionBox(pg, xLeft, 378.0, leftW, 67.0, str.SecJobCat, pal)
		drawHorizontalBars(pg, xLeft+7, 424.0, halfW, data.ByJobType, data.TotalTasks, colorSumAmberBar, 4, str.NoData)
		pg.DrawLine(xLeft+leftW/2.0, 382.0, xLeft+leftW/2.0, 428.0, colorSumLightLine, 0.45)
		drawHorizontalBars(pg, xLeft+leftW/2.0+6, 424.0, halfW, data.ByCategory, data.TotalTasks, pal.Accent, 4, str.NoData)

		drawSummarySectionBox(pg, xLeft, 304.0, leftW, 67.0, str.SecTaskPriv, pal)
		drawHorizontalBars(pg, xLeft+7, 350.0, halfW, data.ByTaskType, data.TotalTasks, pal.Accent, 4, str.NoData)
		pg.DrawLine(xLeft+leftW/2.0, 308.0, xLeft+leftW/2.0, 354.0, colorSumLightLine, 0.45)
		drawHorizontalBars(pg, xLeft+leftW/2.0+6, 350.0, halfW, data.ByPrivilege, data.TotalTasks, colorSumGreenBar, 4, str.NoData)

		drawSummarySectionBox(pg, rightX, 378.0, rightW, 67.0, str.SecAircraft, pal)
		drawCompactBucketTable(pg, rightX+6, 429.0, rightW-12, data.ByAircraft, str.ColAircraft, str.ColScope, str.ColTasks, str.ColHours, 4, str.NoData, pal.Accent)

		drawSummarySectionBox(pg, rightX, 304.0, rightW, 67.0, str.SecAssessors, pal)
		drawCompactBucketTable(pg, rightX+6, 355.0, rightW-12, data.ByAssessor, str.ColAssessor, "", str.ColTasks, str.ColHours, 4, str.NoData, pal.Accent)
	}

	// ── BAND 4: Full 48-Chapter ATA 100 Coverage Visual Matrix (y = 104 .. 294) ──
	const ataBoxBotY = 104.0
	const ataBoxH = 190.0
	const ataHdrH = 16.0
	pg.FillRect(xLeft, ataBoxBotY+ataBoxH-ataHdrH, usableW, ataHdrH, pal.HeaderBg)
	pg.DrawText(xLeft+7, ataBoxBotY+ataBoxH-11.2, truncToWidth(str.SecATAMatrix, FontBold, 7.2, usableW-240), FontBold, 7.2, pal.AccentDark)
	pg.DrawTextRight(xRight-7, ataBoxBotY+ataBoxH-11.2, str.ATALegend, FontRegular, 6.5, colorDeclare)

	ataMap := make(map[string]SummaryATACount, len(data.ByATA))
	for _, a := range data.ByATA {
		code := strings.TrimSpace(a.Code)
		if len(code) >= 2 {
			code = code[:2]
		}
		if len(code) == 1 {
			code = "0" + code
		}
		cur := ataMap[code]
		cur.Code = code
		cur.Count += a.Count
		cur.Hours += a.Hours
		ataMap[code] = cur
	}

	const cols = 8
	const rows = 6
	gridTopY := ataBoxBotY + ataBoxH - ataHdrH // 278.0
	gridH := gridTopY - ataBoxBotY             // 174.0
	cellW := usableW / float64(cols)           // 98.236 pt
	cellH := gridH / float64(rows)             // 29.0 pt

	for idx, ch := range standardATA48 {
		r := idx / cols
		c := idx % cols
		cx := xLeft + float64(c)*cellW
		cyTop := gridTopY - float64(r)*cellH
		cyBot := cyTop - cellH

		hit := ataMap[ch.Code]
		if hit.Count > 0 {
			fill := pal.ATAFill
			if hit.Count >= 5 {
				fill = pal.ATAFillHigh
			}
			pg.FillRect(cx, cyBot, cellW, cellH, fill)
			pg.FillRect(cx, cyBot, 2.5, cellH, pal.Accent)

			pg.DrawText(cx+5.5, cyBot+17.5, "ATA "+ch.Code, FontBold, 7.3, pal.AccentDark)
			pg.DrawTextRight(cx+cellW-4.5, cyBot+17.5, fmt.Sprintf("%dx", hit.Count), FontBold, 7.3, pal.Accent)

			pg.DrawText(cx+5.5, cyBot+5.8, truncToWidth(ch.Label, FontRegular, 6.3, cellW-38), FontRegular, 6.3, colorBodyText)
			if hit.Hours > 0 {
				pg.DrawTextRight(cx+cellW-4.5, cyBot+5.8, formatSumHours(hit.Hours), FontRegular, 6.2, colorDeclare)
			}
		} else {
			pg.FillRect(cx, cyBot, cellW, cellH, colorWhite)
			pg.DrawText(cx+5.5, cyBot+17.5, "ATA "+ch.Code, FontBold, 7.0, colorFooterDim)
			pg.DrawTextRight(cx+cellW-4.5, cyBot+17.5, "-", FontRegular, 7.0, colorSumLightLine)
			pg.DrawText(cx+5.5, cyBot+5.8, truncToWidth(ch.Label, FontRegular, 6.2, cellW-10), FontRegular, 6.2, colorFooterDim)
		}
	}

	// Grid lines ON TOP of fills
	for c := 1; c < cols; c++ {
		gx := xLeft + float64(c)*cellW
		pg.DrawLine(gx, ataBoxBotY, gx, gridTopY, colorSumLightLine, 0.45)
	}
	for r := 1; r < rows; r++ {
		gy := gridTopY - float64(r)*cellH
		pg.DrawLine(xLeft, gy, xRight, gy, colorSumLightLine, 0.45)
	}
	pg.DrawLine(xLeft, gridTopY, xRight, gridTopY, colorBorder, 0.6)
	pg.StrokeRect(xLeft, ataBoxBotY, usableW, ataBoxH, colorBorder, 0.7)

	// ── BAND 5: Engineer Self-Declaration, Disclaimer & Signature (y = 26 .. 95) ──
	pg.DrawText(xLeft, 86.0, truncToWidth(str.Declaration, FontOblique, 7.5, usableW), FontOblique, 7.5, colorDeclare)
	pg.DrawText(xLeft, 74.5, truncToWidth(str.Disclaimer, FontRegular, 6.7, usableW), FontRegular, 6.7, colorFooterDim)

	const sigY = 47.0
	leftSigLblW := MeasureText(str.SigEngineer, FontBold, 8.0)
	pg.DrawText(xLeft, sigY, str.SigEngineer, FontBold, 8.0, pal.AccentDark)
	pg.DrawLine(xLeft+leftSigLblW+8.0, sigY-1.5, 430.0, sigY-1.5, colorBorder, 0.65)

	const pdX = 465.0
	pdLblW := MeasureText(str.SigPlaceDate, FontBold, 8.0)
	pg.DrawText(pdX, sigY, str.SigPlaceDate, FontBold, 8.0, pal.AccentDark)
	pg.DrawLine(pdX+pdLblW+8.0, sigY-1.5, xRight, sigY-1.5, colorBorder, 0.65)

	footerRight := str.FooterCover
	if attachedLogbookPages > 0 {
		footerRight = fmt.Sprintf(str.FooterAttached, attachedLogbookPages)
	}
	pg.DrawText(xLeft, 26.0, fmt.Sprintf("%s %s   |   %s %s", str.NameLbl, fallbackDash(data.EngineerName), str.LicenceLbl, fallbackDash(data.LicenceNumber)), FontRegular, 7.2, colorFooterDim)
	pg.DrawTextRight(xRight, 26.0, footerRight, FontRegular, 7.3, pal.AccentDark)
}

func drawSummarySectionBox(pg *Page, x, yBot, w, h float64, title string, pal coverPalette) {
	const hdrH = 14.5
	pg.FillRect(x, yBot, w, h, colorWhite)
	pg.FillRect(x, yBot+h-hdrH, w, hdrH, pal.HeaderBg)
	pg.FillRect(x, yBot+h-hdrH, 2.5, hdrH, pal.Accent)
	pg.DrawText(x+7.0, yBot+h-10.3, truncToWidth(title, FontBold, 6.8, w-12), FontBold, 6.8, pal.AccentDark)
	pg.DrawLine(x, yBot+h-hdrH, x+w, yBot+h-hdrH, colorBorder, 0.5)
	pg.StrokeRect(x, yBot, w, h, colorBorder, 0.6)
}

func drawHorizontalBars(pg *Page, x, yTop, w float64, items []SummaryBucket, totalTasks int, barColor RGB, maxRows int, emptyMsg string) {
	if len(items) == 0 || totalTasks <= 0 {
		pg.DrawText(x, yTop-14, emptyMsg, FontOblique, 6.8, colorFooterDim)
		return
	}
	if len(items) > maxRows {
		items = items[:maxRows]
	}
	const rowStep = 11.4
	const labelW = 54.0
	const statW = 56.0
	trackX := x + labelW
	trackW := w - labelW - statW
	if trackW < 24 {
		trackW = 24
	}

	for i, it := range items {
		ry := yTop - float64(i)*rowStep
		pct := float64(it.Count) / float64(totalTasks)
		if pct > 1 {
			pct = 1
		}
		pg.DrawText(x, ry-1.5, truncToWidth(it.Key, FontBold, 6.8, labelW-3), FontBold, 6.8, colorBodyText)
		pg.FillRect(trackX, ry-2.2, trackW, 5.5, colorSumTrack)
		fillW := trackW * pct
		if fillW > 0 && fillW < 2.0 {
			fillW = 2.0
		}
		if fillW > 0 {
			pg.FillRect(trackX, ry-2.2, fillW, 5.5, barColor)
		}
		stat := fmt.Sprintf("%d (%d%%) %s", it.Count, int(math.Round(pct*100)), formatSumHours(it.Hours))
		pg.DrawTextRight(x+w, ry-1.5, truncToWidth(stat, FontRegular, 6.2, statW+2), FontRegular, 6.2, colorDeclare)
	}
}

func drawTwoColHorizontalBars(pg *Page, x, yTop, w float64, items []SummaryBucket, totalTasks int, barColor RGB, emptyMsg string) {
	if len(items) == 0 || totalTasks <= 0 {
		pg.DrawText(x, yTop-14, emptyMsg, FontOblique, 6.8, colorFooterDim)
		return
	}
	if len(items) > 8 {
		items = items[:8]
	}
	colW := (w - 14.0) / 2.0
	leftItems := items
	var rightItems []SummaryBucket
	if len(items) > 4 {
		leftItems = items[:4]
		rightItems = items[4:]
	}
	drawHorizontalBars(pg, x, yTop, colW, leftItems, totalTasks, barColor, 4, emptyMsg)
	pg.DrawLine(x+colW+7.0, yTop-42.0, x+colW+7.0, yTop+4.0, colorSumLightLine, 0.45)
	if len(rightItems) > 0 {
		drawHorizontalBars(pg, x+colW+14.0, yTop, colW, rightItems, totalTasks, barColor, 4, "")
	}
}

func drawMonthlyMiniChart(pg *Page, x, yBot, w, h float64, months []SummaryMonthCount, barColor RGB, emptyMsg string) {
	if len(months) == 0 {
		pg.DrawText(x, yBot+h/2-2, emptyMsg, FontOblique, 6.9, colorFooterDim)
		return
	}
	visible := months
	if len(visible) > 16 {
		visible = visible[len(visible)-16:]
	}

	useHours := false
	maxVal := 0.0
	for _, m := range visible {
		if m.Hours > 0 {
			useHours = true
		}
	}
	for _, m := range visible {
		v := float64(m.Count)
		if useHours {
			v = m.Hours
		}
		if v > maxVal {
			maxVal = v
		}
	}
	if maxVal <= 0 {
		maxVal = 1
	}

	baseY := yBot + 10.5
	maxBarH := h - 19.5
	pg.DrawLine(x, baseY, x+w, baseY, colorSumLightLine, 0.5)

	n := len(visible)
	slotW := w / float64(n)
	barW := slotW * 0.56
	if barW > 18.0 {
		barW = 18.0
	}
	if barW < 6.0 {
		barW = 6.0
	}

	for i, m := range visible {
		v := float64(m.Count)
		valLbl := fmt.Sprintf("%dx", m.Count)
		if useHours {
			v = m.Hours
			valLbl = formatSumHours(m.Hours)
		}
		bh := maxBarH * (v / maxVal)
		if bh < 3.0 {
			bh = 3.0
		}
		cx := x + float64(i)*slotW
		bx := cx + (slotW-barW)/2.0

		pg.FillRect(bx, baseY, barW, bh, barColor)
		drawTextCenter(pg, cx, baseY+bh+2.0, slotW, valLbl, FontBold, 5.4, colorBodyText)

		shortMo := m.Month
		if parts := strings.Split(m.Month, "-"); len(parts) == 2 && len(parts[0]) == 4 {
			shortMo = parts[1] + "/" + parts[0][2:]
		}
		drawTextCenter(pg, cx, yBot+2.0, slotW, shortMo, FontRegular, 5.5, colorFooterDim)
	}
}

func drawCompactBucketTable(pg *Page, x, yTop, w float64, items []SummaryBucket, col1, col2, col3, col4 string, maxRows int, emptyMsg string, accent RGB) {
	const hrsW = 42.0
	const cntW = 32.0
	scopeW := 0.0
	if col2 != "" {
		scopeW = 68.0
	}
	nameW := w - hrsW - cntW - scopeW

	pg.FillRect(x, yTop-8.5, w, 9.5, colorSumSoftBg)
	pg.DrawText(x+2, yTop-6.3, col1, FontBold, 6.0, colorFooterDim)
	if col2 != "" {
		pg.DrawText(x+nameW+2, yTop-6.3, col2, FontBold, 6.0, colorFooterDim)
	}
	pg.DrawTextRight(x+w-hrsW-4, yTop-6.3, col3, FontBold, 6.0, colorFooterDim)
	pg.DrawTextRight(x+w-2, yTop-6.3, col4, FontBold, 6.0, colorFooterDim)
	pg.DrawLine(x, yTop-8.5, x+w, yTop-8.5, colorSumLightLine, 0.45)

	if len(items) == 0 {
		pg.DrawText(x+2, yTop-22, emptyMsg, FontOblique, 6.8, colorFooterDim)
		return
	}
	if len(items) > maxRows {
		items = items[:maxRows]
	}

	const rowStep = 9.6
	for i, it := range items {
		ry := yTop - 15.8 - float64(i)*rowStep
		if i%2 == 1 {
			pg.FillRect(x, ry-2.2, w, rowStep, colorSumSoftBg)
		}
		pg.DrawText(x+2, ry, truncToWidth(it.Key, FontRegular, 6.7, nameW-4), FontRegular, 6.7, colorBodyText)
		if col2 != "" && it.Extra != "" {
			pg.DrawText(x+nameW+2, ry, truncToWidth(it.Extra, FontRegular, 6.2, scopeW-4), FontRegular, 6.2, colorFooterDim)
		}
		pg.DrawTextRight(x+w-hrsW-4, ry, fmt.Sprintf("%d", it.Count), FontBold, 6.7, colorTitle)
		pg.DrawTextRight(x+w-2, ry, formatSumHours(it.Hours), FontRegular, 6.7, accent)
	}
}

func fallbackDash(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return "-"
	}
	return s
}

func formatDateSpanSub(from, to string) string {
	if from != "" && to != "" {
		return formatDisplayDate(from) + " - " + formatDisplayDate(to)
	}
	if from != "" {
		return formatDisplayDate(from)
	}
	if to != "" {
		return formatDisplayDate(to)
	}
	return "-"
}

func avgHoursPerTask(totalH float64, tasks int, fmtStr string) string {
	if tasks <= 0 || totalH <= 0 {
		return "-"
	}
	if fmtStr == "" {
		fmtStr = "avg %s / task"
	}
	return fmt.Sprintf(fmtStr, formatSumHours(totalH/float64(tasks)))
}
