package pdf

import (
	"bytes"
	"testing"
)

func TestGenerateRosterMonthlyPDF(t *testing.T) {
	days := make([]RosterDayRow, 0, 31)
	for i := 1; i <= 31; i++ {
		wknd := i%7 == 6 || i%7 == 0
		row := RosterDayRow{
			Date:        "2026-12-" + string([]byte{byte('0' + i/10), byte('0' + i%10)}),
			Weekday:     "Lun",
			IsWeekend:   wknd,
			ShiftCodes:  "D",
			Description: "Day Shift (07:00-19:00)",
			BaseHours:   11,
			TotalHours:  11,
			DayPay:      275,
		}
		if i == 10 {
			row.ShiftCodes = "D + OT"
			row.Description = "Day Shift (07:00-19:00) + Overtime (19:00-22:00)"
			row.OTHours = 3
			row.TotalHours = 14
			row.DayPay = 395
			row.Notes = "AOG late departure recovery"
		}
		days = append(days, row)
	}

	out := GenerateRosterMonthlyPDF(RosterReportData{
		Year:           2026,
		Month:          12,
		Lang:           "it",
		EngineerName:   "Mario Rossi",
		LicenceNumber:  "IT.66.DEMO",
		Organization:   "IT.145.XXX.XX",
		IncludePay:     true,
		WorkShifts:     20,
		NightShifts:    4,
		OffDays:        11,
		BaseHours:      220,
		OvertimeHours:  3,
		TotalHours:     223,
		TotalPay:       5620,
		ScheduledDays:  31,
		TotalMonthDays: 31,
		Days:           days,
		Breakdown: []RosterBreakdownRow{
			{Code: "D", Name: "Day Shift", Count: 20, Hours: 220, Pay: 5500},
			{Code: "OT", Name: "Overtime", Count: 1, Hours: 3, Pay: 120},
		},
		Weeks: []RosterWeekRow{
			{Label: "W1", Range: "01/12-06/12", WorkShifts: 4, TotalHours: 44, TotalPay: 1100},
			{Label: "W2", Range: "07/12-13/12", WorkShifts: 5, TotalHours: 58, TotalPay: 1495},
		},
	})

	if !bytes.HasPrefix(out, []byte("%PDF-1.4")) {
		t.Fatalf("expected valid PDF header")
	}
	if !bytes.Contains(out, []byte("FOGLIO ORE MENSILE")) {
		t.Fatalf("expected Italian timesheet header")
	}
	if !bytes.Contains(out, []byte("D + OT")) {
		t.Fatalf("expected multi-shift D + OT row")
	}
	if !bytes.Contains(out, []byte("%%EOF")) {
		t.Fatalf("expected PDF EOF marker")
	}

	// Also verify hours-only English mode (IncludePay=false)
	outNoPay := GenerateRosterMonthlyPDF(RosterReportData{
		Year:           2026,
		Month:          12,
		Lang:           "en",
		IncludePay:     false,
		ScheduledDays:  1,
		TotalMonthDays: 31,
		Days:           days[:5],
	})
	if !bytes.HasPrefix(outNoPay, []byte("%PDF-1.4")) || !bytes.Contains(outNoPay, []byte("MONTHLY TIMESHEET")) {
		t.Fatalf("expected valid English no-pay PDF")
	}

	// Verify Spanish timesheet mode
	outES := GenerateRosterMonthlyPDF(RosterReportData{
		Year:           2026,
		Month:          12,
		Lang:           "es",
		IncludePay:     true,
		ScheduledDays:  1,
		TotalMonthDays: 31,
		Days:           days[:5],
	})
	if !bytes.HasPrefix(outES, []byte("%PDF-1.4")) || !bytes.Contains(outES, []byte("PARTE DE HORAS MENSUAL")) || !bytes.Contains(outES, []byte("DICIEMBRE 2026")) {
		t.Fatalf("expected valid Spanish PDF")
	}
}
