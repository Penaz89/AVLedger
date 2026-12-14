package pdf

import (
	"bytes"
	"strings"
	"testing"
)

func TestGeneratePart66SummaryPDF(t *testing.T) {
	data := Part66SummaryData{
		EngineerName:     "Mario Rossi",
		LicenceNumber:    "IT.66.12345",
		Organization:     "IT.145.001",
		ExportDate:       "2026-12-14",
		Lang:             "en",
		Purpose:          "General Maintenance Experience Summary",
		AircraftFilter:   "Airbus A320-200 (CFM56-5B)",
		DateFrom:         "2025-01-01",
		DateTo:           "2026-12-14",
		TotalTasks:       42,
		TotalHours:       118.5,
		VerifiedTasks:    34,
		CRSTasks:         7,
		DistinctAircraft: 1,
		DistinctRegs:     7,
		DistinctATAs:     14,
		ActiveMonths:     9,
		Recency24MMonths: 8,
		Recency24MTarget: 6,
		ByJobType: []SummaryBucket{
			{Key: "Line", Count: 30, Hours: 72.5},
			{Key: "Base", Count: 12, Hours: 46.0},
		},
		ByCategory: []SummaryBucket{
			{Key: "B1.1", Count: 42, Hours: 118.5},
		},
		ByTaskType: []SummaryBucket{
			{Key: "R/I", Count: 18, Hours: 54.0},
			{Key: "FOT", Count: 12, Hours: 30.0},
			{Key: "INS", Count: 6, Hours: 16.5},
			{Key: "TS", Count: 3, Hours: 9.0},
			{Key: "MEL", Count: 2, Hours: 6.0},
			{Key: "MOD", Count: 1, Hours: 3.0},
		},
		ByPrivilege: []SummaryBucket{
			{Key: "Performed", Count: 35, Hours: 95.0},
			{Key: "CRS", Count: 7, Hours: 23.5},
		},
		ByAircraft: []SummaryBucket{
			{Key: "Airbus A320-200 (CFM56-5B)", Count: 42, Hours: 118.5, Extra: "7 regs / 14 ATA"},
		},
		ByAssessor: []SummaryBucket{
			{Key: "Marco Bianchi - IT.145.001.02", Count: 25, Hours: 70.0},
		},
		ByATA: []SummaryATACount{
			{Code: "32", Count: 10, Hours: 28.0},
			{Code: "29", Count: 6, Hours: 18.5},
			{Code: "72", Count: 4, Hours: 14.0},
		},
		ByMonth: []SummaryMonthCount{
			{Month: "2025-10", Count: 5, Hours: 14.0},
			{Month: "2026-01", Count: 8, Hours: 24.5},
			{Month: "2026-06", Count: 12, Hours: 36.0},
			{Month: "2026-12", Count: 17, Hours: 44.0},
		},
	}

	templates := []struct {
		purpose  string
		mustHave string
	}{
		{"General Maintenance Experience Summary", "SUMMARY"},
		{"24-Month Experience Continuity (6-in-24M)", "6-IN-24M"},
		{"Aircraft Type & ATA Breakdown", "TYPE & ATA"},
	}

	seen := map[string]string{}
	for _, tc := range templates {
		data.Purpose = tc.purpose
		for _, lang := range []string{"en", "it", "es"} {
			data.Lang = lang
			pdfBytes := GeneratePart66SummaryPDF(data)
			if !bytes.HasPrefix(pdfBytes, []byte("%PDF-1.4")) {
				t.Fatalf("purpose=%q lang=%s: invalid PDF header", tc.purpose, lang)
			}
			if !bytes.Contains(pdfBytes, []byte("%%EOF")) {
				t.Fatalf("purpose=%q lang=%s: missing %%EOF", tc.purpose, lang)
			}
			if !bytes.Contains(pdfBytes, []byte("Mario Rossi")) || !bytes.Contains(pdfBytes, []byte("ATA 32")) {
				t.Fatalf("purpose=%q lang=%s: expected engineer name and ATA 32 in PDF", tc.purpose, lang)
			}
			if lang == "en" {
				if !bytes.Contains(pdfBytes, []byte(tc.mustHave)) {
					t.Fatalf("purpose=%q lang=%s: expected template marker %q in PDF", tc.purpose, lang, tc.mustHave)
				}
				if !bytes.Contains(pdfBytes, []byte("does not replace official")) {
					t.Fatalf("purpose=%q: expected non-official disclaimer in PDF", tc.purpose)
				}
				key := string(pdfBytes)
				if prev, dup := seen[key]; dup {
					t.Fatalf("purpose=%q produced identical PDF to %q", tc.purpose, prev)
				}
				seen[key] = tc.purpose
			}
		}
	}

	data.Purpose = "General Maintenance Experience Summary"
	data.Lang = "en"

	// Verify combined package (Cover Sheet + Logbook sheets) produces 2 pages
	combined := GenerateLogbookPDF([]LogbookRow{
		{Date: "2026-12-10", AircraftType: "Airbus A320-200 (CFM56-5B)", RegMarks: "I-DEMO", TaskDetail: "MLG wheel change", Category: "B1.1", JobType: "Line", ATA: "32", Duration: 2.5},
	}, LogbookOptions{
		EngineerName:  "Mario Rossi",
		LicenceNumber: "IT.66.12345",
		PadEmptyRows:  true,
		CoverSheet:    &data,
	})
	if !bytes.HasPrefix(combined, []byte("%PDF-1.4")) {
		t.Fatalf("combined PDF: invalid header")
	}
	// /Count 2 in Pages dictionary
	if !strings.Contains(string(combined), "/Count 2") {
		t.Fatalf("expected 2 pages in combined Cover+Logbook PDF")
	}
}
