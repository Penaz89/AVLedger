package logbook

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"

	"avledger/internal/auth"
)

type AssessorItem struct {
	ID         int64   `json:"id"`
	UserID     int64   `json:"user_id"`
	Label      string  `json:"label"`
	FullName   string  `json:"full_name"`
	AuthNumber string  `json:"auth_number"`
	TaskCount  int     `json:"task_count"`
	TotalHours float64 `json:"total_hours"`
	CreatedAt  string  `json:"created_at"`
}

type assessorRequest struct {
	FullName   string `json:"full_name"`
	AuthNumber string `json:"auth_number"`
	Label      string `json:"label"`
}

func formatAssessorLabel(fullName, authNumber, explicitLabel string) (string, string, string, error) {
	fullName = strings.TrimSpace(fullName)
	authNumber = strings.TrimSpace(authNumber)
	label := strings.TrimSpace(explicitLabel)

	if fullName == "" && label != "" {
		fullName = label
		if idx := strings.Index(label, " - "); idx > 0 {
			fullName = strings.TrimSpace(label[:idx])
			authNumber = strings.TrimSpace(label[idx+3:])
		}
	}

	if fullName == "" {
		return "", "", "", fmt.Errorf("Il nome dell'assessor è obbligatorio")
	}

	if authNumber != "" {
		label = fmt.Sprintf("%s - %s", fullName, authNumber)
	} else {
		label = fullName
	}

	return label, fullName, authNumber, nil
}

func (s *Service) handleListAssessors(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)

	rows, err := s.DB.Query(`
		SELECT a.id, a.user_id, a.label, a.full_name, a.auth_number, a.created_at,
		       COUNT(le.id) AS task_count,
		       COALESCE(SUM(le.duration), 0) AS total_hours
		FROM user_assessors a
		LEFT JOIN logbook_entries le
		       ON le.user_id = a.user_id AND UPPER(le.verified_by) = UPPER(a.label)
		WHERE a.user_id = ?
		GROUP BY a.id
		ORDER BY a.label ASC`,
		u.ID,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento assessors")
		return
	}
	defer rows.Close()

	items := []AssessorItem{}
	for rows.Next() {
		var it AssessorItem
		if err := rows.Scan(
			&it.ID, &it.UserID, &it.Label, &it.FullName, &it.AuthNumber,
			&it.CreatedAt, &it.TaskCount, &it.TotalHours,
		); err != nil {
			continue
		}
		it.TotalHours = math.Round(it.TotalHours*100) / 100
		items = append(items, it)
	}

	writeJSON(w, http.StatusOK, map[string]any{"assessors": items})
}

func (s *Service) handleCreateAssessor(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)

	var req assessorRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	label, fullName, authNumber, err := formatAssessorLabel(req.FullName, req.AuthNumber, req.Label)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	res, err := s.DB.Exec(
		`INSERT INTO user_assessors (user_id, label, full_name, auth_number) VALUES (?, ?, ?, ?)`,
		u.ID, label, fullName, authNumber,
	)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			writeJSONError(w, http.StatusConflict, "Questo assessor è già presente nella lista")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio assessor")
		return
	}

	id, _ := res.LastInsertId()
	writeJSON(w, http.StatusCreated, map[string]any{
		"assessor": AssessorItem{
			ID:         id,
			UserID:     u.ID,
			Label:      label,
			FullName:   fullName,
			AuthNumber: authNumber,
		},
	})
}

func (s *Service) handleUpdateAssessor(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	var req assessorRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	label, fullName, authNumber, err := formatAssessorLabel(req.FullName, req.AuthNumber, req.Label)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	res, err := s.DB.Exec(
		`UPDATE user_assessors SET label = ?, full_name = ?, auth_number = ? WHERE id = ? AND user_id = ?`,
		label, fullName, authNumber, id, u.ID,
	)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			writeJSONError(w, http.StatusConflict, "Esiste già un assessor con questo nome/auth")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "Errore aggiornamento assessor")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Assessor non trovato")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"assessor": AssessorItem{
			ID:         id,
			UserID:     u.ID,
			Label:      label,
			FullName:   fullName,
			AuthNumber: authNumber,
		},
	})
}

func (s *Service) handleDeleteAssessor(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	res, err := s.DB.Exec(`DELETE FROM user_assessors WHERE id = ? AND user_id = ?`, id, u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore eliminazione assessor")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Assessor non trovato")
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}
