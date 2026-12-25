package auth

import (
	"encoding/json"
	"net/http"
	"strings"

	"avledger/internal/audit"
)

// ToggleableModules is the canonical list of modular Hub apps that can be toggled
// at instance level (by Admin) and per-user level (in Settings).
// Hub, Profile/Settings, and Admin Console are core system views and cannot be disabled.
var ToggleableModules = []string{
	"logbook",
	"tools",
	"mel",
	"notes",
	"certs",
	"tooling",
	"roster",
	"orgs",
}

var validModuleSet = map[string]struct{}{
	"logbook": {},
	"tools":   {},
	"mel":     {},
	"notes":   {},
	"certs":   {},
	"tooling": {},
	"roster":  {},
	"orgs":    {},
}

const appSettingDisabledModulesKey = "disabled_modules"

type updateModulesRequest struct {
	DisabledModules []string `json:"disabled_modules"`
}

// NormalizeDisabledModules filters, lowercases, deduplicates, and returns module IDs
// in canonical ToggleableModules order. Always returns a non-nil slice.
func NormalizeDisabledModules(in []string) []string {
	if len(in) == 0 {
		return []string{}
	}
	seen := make(map[string]struct{}, len(in))
	for _, raw := range in {
		id := strings.ToLower(strings.TrimSpace(raw))
		if _, ok := validModuleSet[id]; ok {
			seen[id] = struct{}{}
		}
	}
	out := make([]string, 0, len(seen))
	for _, id := range ToggleableModules {
		if _, ok := seen[id]; ok {
			out = append(out, id)
		}
	}
	return out
}

// ParseDisabledModules decodes a JSON array string stored in SQLite into a normalized slice.
func ParseDisabledModules(raw string) []string {
	s := strings.TrimSpace(raw)
	if s == "" || s == "[]" {
		return []string{}
	}
	var list []string
	if err := json.Unmarshal([]byte(s), &list); err != nil {
		return []string{}
	}
	return NormalizeDisabledModules(list)
}

func marshalDisabledModules(list []string) string {
	norm := NormalizeDisabledModules(list)
	b, err := json.Marshal(norm)
	if err != nil {
		return "[]"
	}
	return string(b)
}

func (s *Service) ensureInstanceModulesLoaded() {
	s.modMu.RLock()
	loaded := s.modLoaded
	s.modMu.RUnlock()
	if loaded {
		return
	}

	var raw string
	if s.DB != nil {
		_ = s.DB.QueryRow(
			"SELECT value FROM app_settings WHERE key = ?",
			appSettingDisabledModulesKey,
		).Scan(&raw)
	}
	list := ParseDisabledModules(raw)
	m := make(map[string]bool, len(list))
	for _, id := range list {
		m[id] = true
	}

	s.modMu.Lock()
	if !s.modLoaded {
		s.instanceDisabled = m
		s.modLoaded = true
	}
	s.modMu.Unlock()
}

// ReloadInstanceModules refreshes the cached Admin instance-wide module policy from SQLite.
// Must be called after an in-place database restore so restored module policies take effect immediately.
func (s *Service) ReloadInstanceModules() {
	var raw string
	if s.DB != nil {
		_ = s.DB.QueryRow(
			"SELECT value FROM app_settings WHERE key = ?",
			appSettingDisabledModulesKey,
		).Scan(&raw)
	}
	list := ParseDisabledModules(raw)
	m := make(map[string]bool, len(list))
	for _, id := range list {
		m[id] = true
	}
	s.modMu.Lock()
	s.instanceDisabled = m
	s.modLoaded = true
	s.modMu.Unlock()
}

// InstanceDisabledModules returns the canonical list of modules disabled instance-wide by Admin.
func (s *Service) InstanceDisabledModules() []string {
	s.ensureInstanceModulesLoaded()
	s.modMu.RLock()
	defer s.modMu.RUnlock()
	out := make([]string, 0, len(s.instanceDisabled))
	for _, id := range ToggleableModules {
		if s.instanceDisabled[id] {
			out = append(out, id)
		}
	}
	return out
}

// IsModuleAllowed reports whether moduleID is allowed at the instance level (Admin policy).
func (s *Service) IsModuleAllowed(moduleID string) bool {
	id := strings.ToLower(strings.TrimSpace(moduleID))
	if _, known := validModuleSet[id]; !known {
		return true
	}
	s.ensureInstanceModulesLoaded()
	s.modMu.RLock()
	disabled := s.instanceDisabled[id]
	s.modMu.RUnlock()
	return !disabled
}

// IsModuleEnabledForUser reports whether moduleID is enabled considering both the Admin
// instance policy and the user's personal module preferences.
func (s *Service) IsModuleEnabledForUser(u *User, moduleID string) bool {
	if !s.IsModuleAllowed(moduleID) {
		return false
	}
	if u == nil {
		return true
	}
	id := strings.ToLower(strings.TrimSpace(moduleID))
	for _, d := range u.DisabledModules {
		if d == id {
			return false
		}
	}
	return true
}

// RequireModule blocks access to an API handler with 403 Forbidden if the Admin has disabled
// the module at the instance level.
func (s *Service) RequireModule(moduleID string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.IsModuleAllowed(moduleID) {
			writeJSONError(w, http.StatusForbidden, "Modulo disabilitato dall'amministratore di questa istanza")
			return
		}
		next(w, r)
	}
}

// RequireAuthModule chains RequireAuth + RequireModule for concise route registration.
func (s *Service) RequireAuthModule(moduleID string, next http.HandlerFunc) http.HandlerFunc {
	return s.RequireAuth(s.RequireModule(moduleID, next))
}

// handleUpdateUserModules saves a user's personal disabled_modules preference.
func (s *Service) handleUpdateUserModules(w http.ResponseWriter, r *http.Request) {
	u := CurrentUser(r)
	if strings.EqualFold(u.Username, "demo") {
		writeJSONError(w, http.StatusForbidden, "Salvataggio preferenze moduli disabilitato sull'account demo pubblico")
		return
	}

	var req updateModulesRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	norm := NormalizeDisabledModules(req.DisabledModules)
	raw := marshalDisabledModules(norm)
	if _, err := s.DB.Exec("UPDATE users SET disabled_modules = ? WHERE id = ?", raw, u.ID); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio preferenze moduli")
		return
	}
	u.DisabledModules = norm

	writeJSON(w, http.StatusOK, map[string]any{
		"user":                      u,
		"disabled_modules":          norm,
		"instance_disabled_modules": s.InstanceDisabledModules(),
	})
}

// handleAdminGetModules returns the instance-wide Admin module policy.
func (s *Service) handleAdminGetModules(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"all_modules":      ToggleableModules,
		"disabled_modules": s.InstanceDisabledModules(),
	})
}

// handleAdminUpdateModules updates the instance-wide Admin module policy.
func (s *Service) handleAdminUpdateModules(w http.ResponseWriter, r *http.Request) {
	var req updateModulesRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}

	norm := NormalizeDisabledModules(req.DisabledModules)
	raw := marshalDisabledModules(norm)
	_, err := s.DB.Exec(`
		INSERT INTO app_settings (key, value, updated_at)
		VALUES (?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
		appSettingDisabledModulesKey, raw,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore salvataggio configurazione moduli")
		return
	}

	m := make(map[string]bool, len(norm))
	for _, id := range norm {
		m[id] = true
	}
	s.modMu.Lock()
	s.instanceDisabled = m
	s.modLoaded = true
	s.modMu.Unlock()

	detail := "All modules enabled"
	if len(norm) > 0 {
		detail = "Disabled: " + strings.Join(norm, ", ")
	}
	s.logAudit(audit.SeverityWarn, audit.CatAdmin, "MODULES_UPDATE", CurrentUser(r).Username, "", clientIP(r), detail)

	writeJSON(w, http.StatusOK, map[string]any{
		"all_modules":      ToggleableModules,
		"disabled_modules": norm,
	})
}
