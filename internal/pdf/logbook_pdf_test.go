package pdf

import (
	"bytes"
	"math"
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

func TestGenerateLogbookPDF_HideStampColumn(t *testing.T) {
	expectedTableW := pageW - marginX*2
	for name, cols := range map[string][]columnSpec{
		"default_11col": logbookColumns,
		"nostamp_10col": logbookColumnsNoStamp,
	} {
		sum := 0.0
		for _, c := range cols {
			sum += c.Width
		}
		if math.Abs(sum-expectedTableW) > 0.01 {
			t.Fatalf("%s column width sum = %.2f, want %.2f", name, sum, expectedTableW)
		}
	}

	rows := []LogbookRow{
		{
			Date:         "2026-12-17",
			AircraftType: "Airbus A320-200 (CFM56-5B)",
			RegMarks:     "I-DEMO",
			TaskDetail:   "MLG WHEEL ASSY REPLACEMENT AND TORQUE CHECK IAW AMM 32-41-11",
			Category:     "B1.1",
			JobType:      "Line",
			ATA:          "32",
			WorkOrder:    "WO-7788",
			Duration:     2.0,
			VerifiedBy:   "Mario Rossi - IT.66.12345",
		},
	}

	withStamp := GenerateLogbookPDF(rows, LogbookOptions{
		EngineerName:    "Mario Rossi",
		LicenceNumber:   "IT.66.12345",
		ExportDate:      "17/12/2026",
		PadEmptyRows:    true,
		HideStampColumn: false,
	})
	if !bytes.Contains(withStamp, []byte("STAMP /")) || !bytes.Contains(withStamp, []byte("SIGNATURE")) {
		t.Fatalf("expected STAMP / SIGNATURE header when HideStampColumn=false")
	}

	noStamp := GenerateLogbookPDF(rows, LogbookOptions{
		EngineerName:    "Mario Rossi",
		LicenceNumber:   "IT.66.12345",
		ExportDate:      "17/12/2026",
		PadEmptyRows:    true,
		HideStampColumn: true,
	})
	if !bytes.HasPrefix(noStamp, []byte("%PDF-1.4\n")) {
		t.Fatalf("missing PDF header for HideStampColumn=true")
	}
	if !bytes.Contains(noStamp, []byte("VERIFIED BY")) || !bytes.Contains(noStamp, []byte("TASK DETAIL")) {
		t.Fatalf("missing expected columns in HideStampColumn=true PDF")
	}
	if bytes.Contains(noStamp, []byte("STAMP /")) || bytes.Contains(noStamp, []byte("SIGNATURE")) {
		t.Fatalf("did not expect STAMP / SIGNATURE header when HideStampColumn=true")
	}
}
