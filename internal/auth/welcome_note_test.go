package auth

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"avledger/internal/db"
)

func TestWelcomeMarkdownNoteSeededOnNewUsers(t *testing.T) {
	conn, err := db.Open(":memory:")
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	defer conn.Close()

	svc := NewService(conn, false)
	svc.RegistrationMode = "open"
	svc.SeedAdmin("admin", "admin1234")

	// 1. SeedAdmin should create the default English welcome note
	var adminID int64
	if err := conn.QueryRow("SELECT id FROM users WHERE username = 'admin'").Scan(&adminID); err != nil {
		t.Fatalf("lookup admin: %v", err)
	}
	var title, ref, kind, body string
	if err := conn.QueryRow(
		"SELECT title, reference_code, kind, body FROM user_notes WHERE user_id = ?",
		adminID,
	).Scan(&title, &ref, &kind, &body); err != nil {
		t.Fatalf("expected welcome note for seeded admin: %v", err)
	}
	if kind != "REF" || ref != "MARKDOWN" || !strings.Contains(title, "Markdown") || !strings.Contains(body, "- [ ]") {
		t.Fatalf("unexpected admin welcome note: kind=%q ref=%q title=%q", kind, ref, title)
	}

	mux := http.NewServeMux()
	svc.RegisterRoutes(mux)

	// 2. Self-registration in IT / ES / default EN
	cases := []struct {
		user      string
		lang      string
		wantTitle string
	}{
		{user: "tech_it", lang: "it", wantTitle: "Guida rapida Markdown & Notes"},
		{user: "tech_es", lang: "es", wantTitle: "Guía rápida de Markdown y Notas"},
		{user: "tech_en", lang: "", wantTitle: "Markdown & Notes Quick Guide"},
	}

	for _, tc := range cases {
		payload, _ := json.Marshal(map[string]any{
			"username":         tc.user,
			"password":         "password123",
			"lang":             tc.lang,
			"privacy_accepted": true,
		})
		req := httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewReader(payload))
		req.RemoteAddr = "198.51.100.10:12345"
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("register %s: status=%d body=%s", tc.user, rec.Code, rec.Body.String())
		}

		var gotTitle, gotRef string
		err := conn.QueryRow(`
			SELECT n.title, n.reference_code
			FROM user_notes n
			JOIN users u ON u.id = n.user_id
			WHERE u.username = ?`, tc.user).Scan(&gotTitle, &gotRef)
		if err != nil {
			t.Fatalf("lookup welcome note for %s: %v", tc.user, err)
		}
		if gotTitle != tc.wantTitle || gotRef != "MARKDOWN" {
			t.Fatalf("user %s: got (%q, %q), want (%q, MARKDOWN)", tc.user, gotTitle, gotRef, tc.wantTitle)
		}
	}

	// 3. Admin-created user gets welcome note, while admin-created "demo" does not
	token, _, err := svc.createSession(adminID)
	if err != nil {
		t.Fatalf("createSession: %v", err)
	}
	for _, tc := range []struct {
		username  string
		lang      string
		wantNotes int
	}{
		{username: "b1_engineer", lang: "it", wantNotes: 1},
		{username: "demo", lang: "en", wantNotes: 0},
	} {
		payload, _ := json.Marshal(map[string]any{
			"username": tc.username,
			"password": "password123",
			"lang":     tc.lang,
		})
		req := httptest.NewRequest(http.MethodPost, "/api/admin/users", bytes.NewReader(payload))
		req.AddCookie(&http.Cookie{Name: SessionCookieName, Value: token})
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("admin create %s: status=%d body=%s", tc.username, rec.Code, rec.Body.String())
		}
		var cnt int
		if err := conn.QueryRow(`
			SELECT COUNT(*) FROM user_notes n
			JOIN users u ON u.id = n.user_id
			WHERE u.username = ?`, tc.username).Scan(&cnt); err != nil {
			t.Fatalf("count notes for %s: %v", tc.username, err)
		}
		if cnt != tc.wantNotes {
			t.Fatalf("user %s: got %d notes, want %d", tc.username, cnt, tc.wantNotes)
		}
	}
}
