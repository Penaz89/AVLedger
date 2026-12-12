package logbook

type Entry struct {
	ID           int64   `json:"id"`
	UserID       int64   `json:"user_id"`
	Date         string  `json:"date"`          // YYYY-MM-DD
	AircraftType string  `json:"aircraft_type"` // e.g. A319-100 (CFM56)
	RegMarks     string  `json:"reg_marks"`     // e.g. EC-MTD
	TaskDetail   string  `json:"task_detail"`
	Category     string  `json:"category"`   // A, B1.1, B1.2, B2, C, etc.
	JobType      string  `json:"job_type"`   // Line, Base, Workshop, AOG, Shop
	ATA          string  `json:"ata"`        // e.g. 23 or 23-30
	WorkOrder    string  `json:"work_order"` // e.g. 381011201
	Duration     float64 `json:"duration"`   // Hours
	VerifiedBy   string  `json:"verified_by"`
	TaskType     string  `json:"task_type"` // Optional ECAM tag: INS, FOT, SGH, R/I, MEL, TS, MOD, REP
	Privilege    string  `json:"privilege"` // Optional: Performed, Supervised, Inspected, CRS
	Station      string  `json:"station"`   // Optional IATA station e.g. VRN
	Notes        string  `json:"notes"`     // Internal notes (excluded from EASA PDF)
	CreatedAt    string  `json:"created_at"`
	UpdatedAt    string  `json:"updated_at"`
}

type BucketStat struct {
	Key   string  `json:"key"`
	Count int     `json:"count"`
	Hours float64 `json:"hours"`
}

type Suggestions struct {
	AircraftTypes []string `json:"aircraft_types"`
	RegMarks      []string `json:"reg_marks"`
	VerifiedBys   []string `json:"verified_bys"`
	Stations      []string `json:"stations"`
	Categories    []string `json:"categories"`
	JobTypes      []string `json:"job_types"`
}

type Stats struct {
	TotalEntries     int          `json:"total_entries"`
	TotalHours       float64      `json:"total_hours"`
	DistinctAircraft int          `json:"distinct_aircraft"`
	DistinctRegs     int          `json:"distinct_regs"`
	DistinctATAs     int          `json:"distinct_atas"`
	LastEntryDate    string       `json:"last_entry_date"`
	ByCategory       []BucketStat `json:"by_category"`
	ByJobType        []BucketStat `json:"by_job_type"`
	ByATA            []BucketStat `json:"by_ata"`
	Suggestions      Suggestions  `json:"suggestions"`
}
