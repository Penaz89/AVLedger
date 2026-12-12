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

type AircraftItem struct {
	ID            int64   `json:"id"`
	UserID        int64   `json:"user_id"`
	Label         string  `json:"label"`
	AircraftModel string  `json:"aircraft_model"`
	EngineType    string  `json:"engine_type"`
	TaskCount     int     `json:"task_count"`
	TotalHours    float64 `json:"total_hours"`
	CreatedAt     string  `json:"created_at"`
}

type aircraftRequest struct {
	AircraftModel string `json:"aircraft_model"`
	EngineType    string `json:"engine_type"`
	Label         string `json:"label"`
}

func formatAircraftLabel(model, engine, explicitLabel string) (string, string, string, error) {
	model = strings.TrimSpace(model)
	engine = strings.TrimSpace(engine)
	label := strings.TrimSpace(explicitLabel)

	if model == "" && label != "" {
		// Allow direct full-label submission (e.g. from quick-save)
		model = label
		if idx := strings.LastIndex(label, "("); idx > 0 && strings.HasSuffix(label, ")") {
			model = strings.TrimSpace(label[:idx])
			engine = strings.TrimSpace(label[idx+1 : len(label)-1])
		}
	}

	if model == "" {
		return "", "", "", fmt.Errorf("Il modello dell'aeromobile è obbligatorio")
	}

	if engine != "" {
		label = fmt.Sprintf("%s (%s)", model, engine)
	} else {
		label = model
	}

	return label, model, engine, nil
}

func (s *Service) handleListAircraft(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)

	rows, err := s.DB.Query(`
		SELECT a.id, a.user_id, a.label, a.aircraft_model, a.engine_type, a.created_at,
		       COUNT(le.id) AS task_count,
		       COALESCE(SUM(le.duration), 0) AS total_hours
		FROM user_aircraft a
		LEFT JOIN logbook_entries le
		       ON le.user_id = a.user_id AND UPPER(le.aircraft_type) = UPPER(a.label)
		WHERE a.user_id = ?
		GROUP BY a.id
		ORDER BY a.label ASC`,
		u.ID,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento aeromobili")
		return
	}
	defer rows.Close()

	items := []AircraftItem{}
	for rows.Next() {
		var it AircraftItem
		if err := rows.Scan(
			&it.ID, &it.UserID, &it.Label, &it.AircraftModel, &it.EngineType,
			&it.CreatedAt, &it.TaskCount, &it.TotalHours,
		); err != nil {
			continue
		}
		it.TotalHours = math.Round(it.TotalHours*100) / 100
		items = append(items, it)
	}

	writeJSON(w, http.StatusOK, map[string]any{"aircraft": items})
}

func (s *Service) handleCreateAircraft(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)

	var req aircraftRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	label, model, engine, err := formatAircraftLabel(req.AircraftModel, req.EngineType, req.Label)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	res, err := s.DB.Exec(
		`INSERT INTO user_aircraft (user_id, label, aircraft_model, engine_type) VALUES (?, ?, ?, ?)`,
		u.ID, label, model, engine,
	)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			writeJSONError(w, http.StatusConflict, "Questo aeromobile è già presente nella lista")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio aeromobile")
		return
	}

	id, _ := res.LastInsertId()
	writeJSON(w, http.StatusCreated, map[string]any{
		"aircraft": AircraftItem{
			ID:            id,
			UserID:        u.ID,
			Label:         label,
			AircraftModel: model,
			EngineType:    engine,
		},
	})
}

func (s *Service) handleUpdateAircraft(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	var req aircraftRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	label, model, engine, err := formatAircraftLabel(req.AircraftModel, req.EngineType, req.Label)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	var oldLabel, oldModel, oldEngine string
	if err := s.DB.QueryRow(
		`SELECT label, aircraft_model, engine_type FROM user_aircraft WHERE id = ? AND user_id = ?`,
		id, u.ID,
	).Scan(&oldLabel, &oldModel, &oldEngine); err != nil {
		writeJSONError(w, http.StatusNotFound, "Aeromobile non trovato")
		return
	}

	res, err := s.DB.Exec(
		`UPDATE user_aircraft SET label = ?, aircraft_model = ?, engine_type = ? WHERE id = ? AND user_id = ?`,
		label, model, engine, id, u.ID,
	)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			writeJSONError(w, http.StatusConflict, "Esiste già un aeromobile con questo nome")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "Errore aggiornamento aeromobile")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Aeromobile non trovato")
		return
	}

	// Propagate updated label (including newly added engine) to existing logbook entries & user default
	if !strings.EqualFold(oldLabel, label) {
		_, _ = s.DB.Exec(
			`UPDATE logbook_entries SET aircraft_type = ?, updated_at = CURRENT_TIMESTAMP
			 WHERE user_id = ? AND UPPER(aircraft_type) = UPPER(?)`,
			label, u.ID, oldLabel,
		)
		if oldEngine == "" && engine != "" && !strings.EqualFold(oldModel, oldLabel) {
			_, _ = s.DB.Exec(
				`UPDATE logbook_entries SET aircraft_type = ?, updated_at = CURRENT_TIMESTAMP
				 WHERE user_id = ? AND UPPER(aircraft_type) = UPPER(?)`,
				label, u.ID, oldModel,
			)
		}
		_, _ = s.DB.Exec(
			`UPDATE users SET default_aircraft = ? WHERE id = ? AND UPPER(default_aircraft) = UPPER(?)`,
			label, u.ID, oldLabel,
		)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"aircraft": AircraftItem{
			ID:            id,
			UserID:        u.ID,
			Label:         label,
			AircraftModel: model,
			EngineType:    engine,
		},
	})
}

func (s *Service) handleDeleteAircraft(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID non valido")
		return
	}

	res, err := s.DB.Exec(`DELETE FROM user_aircraft WHERE id = ? AND user_id = ?`, id, u.ID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore eliminazione aeromobile")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Aeromobile non trovato")
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}
