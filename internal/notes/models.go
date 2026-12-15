package notes

type Attachment struct {
	ID        int64  `json:"id"`
	NoteID    int64  `json:"note_id"`
	OrigName  string `json:"orig_name"`
	MimeType  string `json:"mime_type"`
	SizeBytes int64  `json:"size_bytes"`
	IsImage   bool   `json:"is_image"`
	CreatedAt string `json:"created_at"`
}

type Note struct {
	ID            int64        `json:"id"`
	UserID        int64        `json:"user_id"`
	OrgID         *int64       `json:"org_id"`
	OrgName       string       `json:"org_name,omitempty"`
	OrgCode       string       `json:"org_code,omitempty"`
	AuthorName    string       `json:"author_name,omitempty"`
	CanEdit       bool         `json:"can_edit"`
	CanManage     bool         `json:"can_manage"`
	Kind          string       `json:"kind"` // NOTE | REF | PN | DRAFT
	Title         string       `json:"title"`
	Body          string       `json:"body"`
	AircraftType  string       `json:"aircraft_type"`
	RegMarks      string       `json:"reg_marks"`
	ATA           string       `json:"ata"`
	ReferenceCode string       `json:"reference_code"`
	Pinned        bool         `json:"pinned"`
	Attachments   []Attachment `json:"attachments"`
	CreatedAt     string       `json:"created_at"`
	UpdatedAt     string       `json:"updated_at"`
}

type OrgOption struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Code string `json:"code"`
	Role string `json:"role"`
}

type Stats struct {
	Total    int `json:"total"`
	Pinned   int `json:"pinned"`
	Drafts   int `json:"drafts"`
	Personal int `json:"personal"`
	Shared   int `json:"shared"`
}
