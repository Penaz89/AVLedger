package roster

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"avledger/internal/auth"
)

var validFeedTokenRe = regexp.MustCompile(`^[0-9a-f]{64}$`)

type FeedConfig struct {
	Enabled        bool   `json:"enabled"`
	Token          string `json:"token,omitempty"`
	IncludeOff     bool   `json:"include_off"`
	IncludeNotes   bool   `json:"include_notes"`
	CalName        string `json:"cal_name"`
	CreatedAt      string `json:"created_at,omitempty"`
	UpdatedAt      string `json:"updated_at,omitempty"`
	LastAccessedAt string `json:"last_accessed_at,omitempty"`
}

type updateFeedConfigPayload struct {
	IncludeOff   *bool  `json:"include_off"`
	IncludeNotes *bool  `json:"include_notes"`
	CalName      string `json:"cal_name"`
	Regenerate   bool   `json:"regenerate"`
}

type icsBuildOptions struct {
	CalName         string
	IncludeOff      bool
	IncludeNotes    bool
	RefreshInterval string // e.g. "PT1H" for live subscription feeds
}

func isDemoUser(u *auth.User) bool {
	return u != nil && strings.EqualFold(u.Username, "demo")
}

func generateFeedToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func sanitizeCalName(raw string) string {
	s := strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(raw, "\r", " "), "\n", " "))
	if s == "" {
		return "AVLedger Roster"
	}
	runes := []rune(s)
	if len(runes) > 64 {
		s = strings.TrimSpace(string(runes[:64]))
	}
	if s == "" {
		return "AVLedger Roster"
	}
	return s
}

func buildICSCalendar(userID int64, days []RosterDay, opts icsBuildOptions) string {
	calName := sanitizeCalName(opts.CalName)

	var b strings.Builder
	b.WriteString("BEGIN:VCALENDAR\r\n")
	b.WriteString("VERSION:2.0\r\n")
	b.WriteString("PRODID:-//AVLedger//Roster Shift Calendar//EN\r\n")
	b.WriteString("CALSCALE:GREGORIAN\r\n")
	b.WriteString("METHOD:PUBLISH\r\n")
	fmt.Fprintf(&b, "X-WR-CALNAME:%s\r\n", escapeICS(calName))
	fmt.Fprintf(&b, "NAME:%s\r\n", escapeICS(calName))
	if tz := time.Now().Location().String(); tz != "" && tz != "Local" && tz != "UTC" {
		fmt.Fprintf(&b, "X-WR-TIMEZONE:%s\r\n", escapeICS(tz))
	}
	if opts.RefreshInterval != "" {
		fmt.Fprintf(&b, "REFRESH-INTERVAL;VALUE=DURATION:%s\r\n", opts.RefreshInterval)
		fmt.Fprintf(&b, "X-PUBLISHED-TTL:%s\r\n", opts.RefreshInterval)
	}

	stamp := time.Now().UTC().Format("20060102T150405Z")
	for _, d := range days {
		hasVisibleNotes := opts.IncludeNotes && strings.TrimSpace(d.Notes) != ""
		if !opts.IncludeOff && d.Category == "OFF" && !hasVisibleNotes && d.OvertimeHours == 0 {
			continue
		}
		dayTime, err := time.Parse("2006-01-02", d.ShiftDate)
		if err != nil {
			continue
		}

		summary := d.ShiftCode
		if d.ShiftName != "" && !strings.EqualFold(d.ShiftName, d.ShiftCode) {
			summary = fmt.Sprintf("[%s] %s", d.ShiftCode, d.ShiftName)
		}
		if d.OvertimeHours > 0 {
			summary += fmt.Sprintf(" (+%gh OT)", d.OvertimeHours)
		}

		var descParts []string
		if d.Hours > 0 {
			descParts = append(descParts, fmt.Sprintf("Hours: %gh", d.Hours))
		}
		if d.OvertimeHours > 0 {
			descParts = append(descParts, fmt.Sprintf("Overtime: +%gh", d.OvertimeHours))
		}
		if hasVisibleNotes {
			descParts = append(descParts, strings.TrimSpace(d.Notes))
		}

		b.WriteString("BEGIN:VEVENT\r\n")
		fmt.Fprintf(&b, "UID:avledger-roster-%d-%s-%d@avledger.app\r\n", userID, d.ShiftDate, d.ID)
		fmt.Fprintf(&b, "DTSTAMP:%s\r\n", stamp)

		if d.StartTime != "" && d.EndTime != "" && len(d.StartTime) == 5 && len(d.EndTime) == 5 {
			startCompact := strings.ReplaceAll(d.StartTime, ":", "") + "00"
			endCompact := strings.ReplaceAll(d.EndTime, ":", "") + "00"
			endDay := dayTime
			// Overnight shift (e.g., 22:00 -> 06:00) ends on the next calendar day
			if d.EndTime <= d.StartTime {
				endDay = dayTime.AddDate(0, 0, 1)
			}
			fmt.Fprintf(&b, "DTSTART:%sT%s\r\n", dayTime.Format("20060102"), startCompact)
			fmt.Fprintf(&b, "DTEND:%sT%s\r\n", endDay.Format("20060102"), endCompact)
		} else {
			fmt.Fprintf(&b, "DTSTART;VALUE=DATE:%s\r\n", dayTime.Format("20060102"))
			fmt.Fprintf(&b, "DTEND;VALUE=DATE:%s\r\n", dayTime.AddDate(0, 0, 1).Format("20060102"))
		}

		fmt.Fprintf(&b, "SUMMARY:%s\r\n", escapeICS(summary))
		if len(descParts) > 0 {
			fmt.Fprintf(&b, "DESCRIPTION:%s\r\n", escapeICS(strings.Join(descParts, "\n")))
		}
		b.WriteString("END:VEVENT\r\n")
	}

	b.WriteString("END:VCALENDAR\r\n")
	return b.String()
}

func (s *Service) getFeedConfig(userID int64) (FeedConfig, error) {
	var cfg FeedConfig
	var incOff, incNotes int
	err := s.DB.QueryRow(`
		SELECT token, include_off, include_notes, cal_name, created_at, updated_at, last_accessed_at
		FROM user_roster_feeds
		WHERE user_id = ?`, userID,
	).Scan(&cfg.Token, &incOff, &incNotes, &cfg.CalName, &cfg.CreatedAt, &cfg.UpdatedAt, &cfg.LastAccessedAt)
	if err == sql.ErrNoRows {
		return FeedConfig{
			Enabled:      false,
			IncludeOff:   false,
			IncludeNotes: true,
			CalName:      "AVLedger Roster",
		}, nil
	}
	if err != nil {
		return FeedConfig{}, err
	}
	cfg.Enabled = true
	cfg.IncludeOff = incOff != 0
	cfg.IncludeNotes = incNotes != 0
	cfg.CalName = sanitizeCalName(cfg.CalName)
	return cfg, nil
}

func (s *Service) handleGetFeedConfig(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	if isDemoUser(u) {
		writeJSON(w, http.StatusOK, map[string]any{
			"feed": FeedConfig{
				Enabled:      false,
				IncludeOff:   false,
				IncludeNotes: true,
				CalName:      "AVLedger Roster",
			},
			"demo_locked": true,
		})
		return
	}
	cfg, err := s.getFeedConfig(u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento configurazione feed calendario")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"feed": cfg})
}

func (s *Service) handleUpdateFeedConfig(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	if isDemoUser(u) {
		writeJSONError(w, http.StatusForbidden, "Il feed calendario live è disabilitato sull'account demo pubblico")
		return
	}

	var req updateFeedConfigPayload
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	cur, err := s.getFeedConfig(u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore lettura configurazione feed")
		return
	}

	incOff := cur.IncludeOff
	if req.IncludeOff != nil {
		incOff = *req.IncludeOff
	}
	incNotes := cur.IncludeNotes
	if req.IncludeNotes != nil {
		incNotes = *req.IncludeNotes
	}
	calName := cur.CalName
	if strings.TrimSpace(req.CalName) != "" {
		calName = sanitizeCalName(req.CalName)
	} else if calName == "" {
		calName = "AVLedger Roster"
	}

	token := cur.Token
	if !cur.Enabled || req.Regenerate || token == "" {
		newTok, err := generateFeedToken()
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore generazione token feed")
			return
		}
		token = newTok
	}

	incOffInt := 0
	if incOff {
		incOffInt = 1
	}
	incNotesInt := 0
	if incNotes {
		incNotesInt = 1
	}

	now := time.Now().UTC().Format(time.RFC3339)
	if !cur.Enabled {
		_, err = s.DB.Exec(`
			INSERT INTO user_roster_feeds (user_id, token, include_off, include_notes, cal_name, created_at, updated_at, last_accessed_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, '')`,
			u.ID, token, incOffInt, incNotesInt, calName, now, now,
		)
	} else {
		_, err = s.DB.Exec(`
			UPDATE user_roster_feeds
			SET token = ?, include_off = ?, include_notes = ?, cal_name = ?, updated_at = ?
			WHERE user_id = ?`,
			token, incOffInt, incNotesInt, calName, now, u.ID,
		)
	}
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio feed calendario")
		return
	}

	updated, err := s.getFeedConfig(u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore lettura feed aggiornato")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"feed": updated})
}

func (s *Service) handleDeleteFeedConfig(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	if isDemoUser(u) {
		writeJSONError(w, http.StatusForbidden, "Il feed calendario live è disabilitato sull'account demo pubblico")
		return
	}
	if _, err := s.DB.Exec(`DELETE FROM user_roster_feeds WHERE user_id = ?`, u.ID); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore revoca feed calendario")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status": "revoked",
		"feed": FeedConfig{
			Enabled:      false,
			IncludeOff:   false,
			IncludeNotes: true,
			CalName:      "AVLedger Roster",
		},
	})
}

// handleServeFeed serves the live read-only RFC 5545 .ics calendar feed authenticated solely
// by the user's revocable 256-bit secret token (compatible with Apple Calendar, Google Calendar, Outlook, ICSx5).
func (s *Service) handleServeFeed(w http.ResponseWriter, r *http.Request) {
	rawToken := strings.TrimSpace(r.PathValue("token"))
	token := strings.ToLower(strings.TrimSuffix(rawToken, ".ics"))
	if !validFeedTokenRe.MatchString(token) {
		http.NotFound(w, r)
		return
	}

	var (
		userID     int64
		username   string
		isApproved bool
		incOff     int
		incNotes   int
		calName    string
	)
	err := s.DB.QueryRow(`
		SELECT f.user_id, u.username, u.is_approved, f.include_off, f.include_notes, f.cal_name
		FROM user_roster_feeds f
		JOIN users u ON u.id = f.user_id
		WHERE f.token = ?`, token,
	).Scan(&userID, &username, &isApproved, &incOff, &incNotes, &calName)
	if err != nil || !isApproved || strings.EqualFold(username, "demo") {
		http.NotFound(w, r)
		return
	}

	now := time.Now()
	from := now.AddDate(0, -3, 0).Format("2006-01-02")
	to := now.AddDate(2, 0, 0).Format("2006-01-02")

	days, err := s.queryDaysRange(userID, from, to)
	if err != nil {
		http.Error(w, "calendar feed error", http.StatusInternalServerError)
		return
	}

	_, _ = s.DB.Exec(
		`UPDATE user_roster_feeds SET last_accessed_at = ? WHERE user_id = ?`,
		now.UTC().Format(time.RFC3339), userID,
	)

	icsBody := buildICSCalendar(userID, days, icsBuildOptions{
		CalName:         calName,
		IncludeOff:      incOff != 0,
		IncludeNotes:    incNotes != 0,
		RefreshInterval: "PT1H",
	})

	w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
	w.Header().Set("Content-Disposition", `inline; filename="AVLedger_Roster.ics"`)
	w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(icsBody))
}
