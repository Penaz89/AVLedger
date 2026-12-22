package tooling

type Attachment struct {
	ID        int64  `json:"id"`
	ToolID    int64  `json:"tool_id"`
	OrigName  string `json:"orig_name"`
	MimeType  string `json:"mime_type"`
	SizeBytes int64  `json:"size_bytes"`
	IsImage   bool   `json:"is_image"`
	CreatedAt string `json:"created_at"`
}

type Tool struct {
	ID           int64        `json:"id"`
	UserID       int64        `json:"user_id"`
	OrgID        *int64       `json:"org_id"`
	OrgName      string       `json:"org_name,omitempty"`
	OrgCode      string       `json:"org_code,omitempty"`
	AuthorName   string       `json:"author_name,omitempty"`
	CanEdit      bool         `json:"can_edit"`
	CanManage    bool         `json:"can_manage"`
	Category     string       `json:"category"` // TORQUE | PRESSURE | ELECTRICAL | DIMENSIONAL | SPECIAL | OTHER
	Name         string       `json:"name"`
	PartNumber   string       `json:"part_number"`
	SerialNumber string       `json:"serial_number"`
	ToolID       string       `json:"tool_id"`
	MeasureRange string       `json:"measure_range"`
	CalDate      string       `json:"cal_date"` // YYYY-MM-DD (optional)
	CalDue       string       `json:"cal_due"`  // YYYY-MM-DD (required)
	WarnDays     int          `json:"warn_days"`
	Location     string       `json:"location"`
	Notes        string       `json:"notes"`
	DaysLeft     int          `json:"days_left"`
	Status       string       `json:"status"` // OK | WARN | EXPIRED
	Attachments  []Attachment `json:"attachments"`
	CreatedAt    string       `json:"created_at"`
	UpdatedAt    string       `json:"updated_at"`
}

type OrgOption struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Code string `json:"code"`
	Role string `json:"role"`
}

type Summary struct {
	Total       int    `json:"total"`
	OK          int    `json:"ok"`
	Warn        int    `json:"warn"`
	Expired     int    `json:"expired"`
	Personal    int    `json:"personal"`
	Shared      int    `json:"shared"`
	NextDueName string `json:"next_due_name,omitempty"`
	NextDueDate string `json:"next_due_date,omitempty"`
	NextDueDays int    `json:"next_due_days"`
}
