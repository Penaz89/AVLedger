package pdf

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestGenerateLogbookPDF_SingleAndMultiPage(t *testing.T) {
	singleRow := []LogbookRow{
		{
			Date:         "2026-11-08",
			AircraftType: "A319-100 (CFM56)",
			RegMarks:     "EC-MTD",
			TaskDetail:   "REMOVAL OF A WIRELESS IN-FLIGHT ENTERTAINMENT SYSTEM ON THE AIRBUS A320 SERIES PERFORMED IAW H4AAI2728 (ACCOMPLISHMENT INSTRUCTIONS DOA MOD) REV. 02",
			Category:     "B1.1",
			JobType:      "Line",
			ATA:          "23",
			WorkOrder:    "381011201",
			Duration:     10,
			VerifiedBy:   "Mario Rossi - IT.145.XXX.XX",
		},
	}

	raw := GenerateLogbookPDF(singleRow, LogbookOptions{
		EngineerName:  "",
		LicenceNumber: "",
		ExportDate:    "03/12/2026",
		PadEmptyRows:  true,
	})

	if !bytes.HasPrefix(raw, []byte("%PDF-1.4\n")) {
		t.Fatalf("missing PDF header")
	}
	if !bytes.Contains(raw, []byte("MAINTENANCE EXPERIENCE RECORD")) {
		t.Fatalf("missing title in PDF stream")
	}
	if !bytes.Contains(raw, []byte("AVLedger - Page 1 of 1")) {
		t.Fatalf("missing page footer")
	}

	// Write sample PDF to scratch dir if requested via env var for visual inspection
	if outDir := os.Getenv("PDF_TEST_OUT"); outDir != "" {
		_ = os.MkdirAll(outDir, 0o755)
		if err := os.WriteFile(filepath.Join(outDir, "sample_1page.pdf"), raw, 0o644); err != nil {
			t.Fatalf("write sample_1page.pdf: %v", err)
		}
	}

	// Multi-page test (12 rows -> 2 pages, including Italian accents & decimal hours)
	multiRows := make([]LogbookRow, 0, 12)
	for i := 0; i < 12; i++ {
		multiRows = append(multiRows, LogbookRow{
			Date:         "2026-11-08",
			AircraftType: "A320-200 (CFM56)",
			RegMarks:     "EC-MTD",
			TaskDetail:   "ISPEZIONE E SOSTITUZIONE VALVOLA PNEUMATICA — VERIFICA PRESSIONE E TENUTA CONFORMITÀ AMM 36-11-00 REV. 42",
			Category:     "B1.1",
			JobType:      "Line",
			ATA:          "36",
			WorkOrder:    "381011299",
			Duration:     2.5,
			VerifiedBy:   "Mario Rossi - IT.145.XXX.XX",
		})
	}

	rawMulti := GenerateLogbookPDF(multiRows, LogbookOptions{
		EngineerName:  "Mario Rossi",
		LicenceNumber: "IT.66.12345",
		ExportDate:    "03/12/2026",
		PadEmptyRows:  true,
	})
	if !bytes.Contains(rawMulti, []byte("AVLedger - Page 1 of 2")) {
		t.Fatalf("missing page 1 of 2 footer")
	}
	if !bytes.Contains(rawMulti, []byte("AVLedger - Page 2 of 2")) {
		t.Fatalf("missing page 2 of 2 footer")
	}

	if outDir := os.Getenv("PDF_TEST_OUT"); outDir != "" {
		if err := os.WriteFile(filepath.Join(outDir, "sample_2page.pdf"), rawMulti, 0o644); err != nil {
			t.Fatalf("write sample_2page.pdf: %v", err)
		}
	}
}
