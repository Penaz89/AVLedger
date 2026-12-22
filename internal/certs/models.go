package certs

type Attachment struct {
	ID        int64  `json:"id"`
	CertID    int64  `json:"cert_id"`
	OrigName  string `json:"orig_name"`
	MimeType  string `json:"mime_type"`
	SizeBytes int64  `json:"size_bytes"`
	IsImage   bool   `json:"is_image"`
	CreatedAt string `json:"created_at"`
}

type Cert struct {
	ID          int64        `json:"id"`
	UserID      int64        `json:"user_id"`
	Category    string       `json:"category"` // LICENCE | AUTH | TRAINING | AIRSIDE | MEDICAL | OTHER
	Name        string       `json:"name"`
	CertNumber  string       `json:"cert_number"`
	Issuer      string       `json:"issuer"`
	IssueDate   string       `json:"issue_date"`  // YYYY-MM-DD (optional)
	ExpiryDate  string       `json:"expiry_date"` // YYYY-MM-DD (required)
	WarnDays    int          `json:"warn_days"`
	Notes       string       `json:"notes"`
	DaysLeft    int          `json:"days_left"`
	Status      string       `json:"status"` // OK | WARN | EXPIRED
	Attachments []Attachment `json:"attachments"`
	CreatedAt   string       `json:"created_at"`
	UpdatedAt   string       `json:"updated_at"`
}

type Summary struct {
	Total          int    `json:"total"`
	OK             int    `json:"ok"`
	Warn           int    `json:"warn"`
	Expired        int    `json:"expired"`
	NextExpiryName string `json:"next_expiry_name,omitempty"`
	NextExpiryDate string `json:"next_expiry_date,omitempty"`
	NextExpiryDays int    `json:"next_expiry_days"`
	RecencyMonths  int    `json:"recency_months"`
}

type MonthBucket struct {
	Key   string `json:"key"`   // YYYY-MM
	Label string `json:"label"` // e.g. DEC 26
	Tasks int    `json:"tasks"`
}

type AircraftRecency struct {
	AircraftType string  `json:"aircraft_type"`
	ActiveMonths int     `json:"active_months"`
	Tasks        int     `json:"tasks"`
	Hours        float64 `json:"hours"`
	LastDate     string  `json:"last_date"`
	Current      bool    `json:"current"` // >= 6 months in last 24 months
}

type Recency struct {
	WindowStart  string            `json:"window_start"`
	WindowEnd    string            `json:"window_end"`
	ActiveMonths int               `json:"active_months"`
	Required     int               `json:"required"` // EASA Part-66/145: 6 months in 24 months
	TotalTasks   int               `json:"total_tasks"`
	TotalHours   float64           `json:"total_hours"`
	LastDate     string            `json:"last_date"`
	Current      bool              `json:"current"`
	Timeline     []MonthBucket     `json:"timeline"`
	ByAircraft   []AircraftRecency `json:"by_aircraft"`
}
