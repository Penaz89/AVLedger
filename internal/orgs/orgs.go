package orgs

import (
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"fmt"
	"math/big"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"avledger/internal/auth"
)

const inviteAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

var codeCleanRe = regexp.MustCompile(`[^A-Z0-9-]+`)

type Organization struct {
	ID          int64  `json:"id"`
	Name        string `json:"name"`
	Code        string `json:"code"`
	Description string `json:"description"`
	InviteCode  string `json:"invite_code,omitempty"`
	CreatedBy   *int64 `json:"created_by,omitempty"`
	CreatedAt   string `json:"created_at"`
	UpdatedAt   string `json:"updated_at"`
	MemberCount int    `json:"member_count"`
	NotesCount  int    `json:"notes_count"`
	ToolsCount  int    `json:"tools_count"`
	MyRole      string `json:"my_role"` // LEAD | MEMBER | "" (admin non-member view)
	IsMember    bool   `json:"is_member"`
	CanManage   bool   `json:"can_manage"`
}

type Member struct {
	UserID        int64  `json:"user_id"`
	Username      string `json:"username"`
	FullName      string `json:"full_name"`
	LicenceNumber string `json:"licence_number"`
	Role          string `json:"role"` // LEAD | MEMBER
	IsAdmin       bool   `json:"is_admin"`
	IsModerator   bool   `json:"is_moderator"`
	JoinedAt      string `json:"joined_at"`
}

type UserCandidate struct {
	ID           int64  `json:"id"`
	Username     string `json:"username"`
	FullName     string `json:"full_name"`
	Organization string `json:"organization,omitempty"`
}

type HubSummary struct {
	OrgCount         int `json:"org_count"`
	ManagedCount     int `json:"managed_count"`
	SharedNotesCount int `json:"shared_notes_count"`
	SharedToolsCount int `json:"shared_tools_count"`
}

type Service struct {
	DB           *sql.DB
	Auth         *auth.Service
	OnOrgDeleted func()
}

func NewService(db *sql.DB, authSvc *auth.Service) *Service {
	return &Service{DB: db, Auth: authSvc}
}

func (s *Service) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/orgs", s.Auth.RequireAuthModule("orgs", s.handleListOrgs))
	mux.HandleFunc("POST /api/orgs", s.Auth.RequireAuthModule("orgs", s.handleCreateOrg))
	mux.HandleFunc("PUT /api/orgs/{id}", s.Auth.RequireAuthModule("orgs", s.handleUpdateOrg))
	mux.HandleFunc("DELETE /api/orgs/{id}", s.Auth.RequireAuthModule("orgs", s.handleDeleteOrg))
	mux.HandleFunc("POST /api/orgs/{id}/regenerate-code", s.Auth.RequireAuthModule("orgs", s.handleRegenerateInvite))
	mux.HandleFunc("POST /api/orgs/join", s.Auth.RequireAuthModule("orgs", s.handleJoinByCode))
	mux.HandleFunc("GET /api/orgs/candidates", s.Auth.RequireAuthModule("orgs", s.handleCandidates))
	mux.HandleFunc("GET /api/orgs/{id}/members", s.Auth.RequireAuthModule("orgs", s.handleListMembers))
	mux.HandleFunc("POST /api/orgs/{id}/members", s.Auth.RequireAuthModule("orgs", s.handleAddMember))
	mux.HandleFunc("PUT /api/orgs/{id}/members/{uid}", s.Auth.RequireAuthModule("orgs", s.handleUpdateMemberRole))
	mux.HandleFunc("DELETE /api/orgs/{id}/members/{uid}", s.Auth.RequireAuthModule("orgs", s.handleRemoveMember))
}

func isDemoUser(u *auth.User) bool {
	return u != nil && strings.EqualFold(u.Username, "demo")
}

func cleanOrgCode(code string) string {
	c := strings.ToUpper(strings.TrimSpace(code))
	c = codeCleanRe.ReplaceAllString(c, "")
	if len(c) > 12 {
		c = c[:12]
	}
	return c
}

func generateInviteCode(prefix string) (string, error) {
	p := strings.ReplaceAll(cleanOrgCode(prefix), "-", "")
	if len(p) > 4 {
		p = p[:4]
	}
	if len(p) < 2 {
		p = "AVL"
	}
	max := big.NewInt(int64(len(inviteAlphabet)))
	buf := make([]byte, 6)
	for i := range buf {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", err
		}
		buf[i] = inviteAlphabet[n.Int64()]
	}
	return fmt.Sprintf("%s-%s", p, string(buf)), nil
}

func (s *Service) generateUniqueInviteCode(prefix string) (string, error) {
	for i := 0; i < 10; i++ {
		code, err := generateInviteCode(prefix)
		if err != nil {
			return "", err
		}
		var exists int
		if err := s.DB.QueryRow("SELECT COUNT(*) FROM organizations WHERE invite_code = ?", code).Scan(&exists); err == nil && exists == 0 {
			return code, nil
		}
	}
	return "", fmt.Errorf("impossibile generare un codice invito univoco")
}

func (s *Service) getMemberRole(orgID, userID int64) (string, bool) {
	var role string
	err := s.DB.QueryRow(
		"SELECT role FROM organization_members WHERE org_id = ? AND user_id = ?",
		orgID, userID,
	).Scan(&role)
	if err != nil {
		return "", false
	}
	return role, true
}

func (s *Service) canManageOrg(u *auth.User, orgID int64) bool {
	if u == nil || isDemoUser(u) {
		return false
	}
	if u.IsAdmin {
		return true
	}
	role, ok := s.getMemberRole(orgID, u.ID)
	return ok && role == "LEAD"
}

func (s *Service) canViewCandidates(u *auth.User) bool {
	if u == nil || isDemoUser(u) {
		return false
	}
	if u.IsAdmin || u.IsModerator {
		return true
	}
	var cnt int
	_ = s.DB.QueryRow("SELECT COUNT(*) FROM organization_members WHERE user_id = ? AND role = 'LEAD'", u.ID).Scan(&cnt)
	return cnt > 0
}

func (s *Service) ComputeSummary(userID int64) (HubSummary, error) {
	var st HubSummary
	if err := s.DB.QueryRow(`
		SELECT COUNT(*),
		       COALESCE(SUM(CASE WHEN role = 'LEAD' THEN 1 ELSE 0 END), 0)
		FROM organization_members
		WHERE user_id = ?`, userID,
	).Scan(&st.OrgCount, &st.ManagedCount); err != nil {
		return st, err
	}
	_ = s.DB.QueryRow(`
		SELECT COUNT(*)
		FROM user_notes n
		JOIN organization_members m ON m.org_id = n.org_id AND m.user_id = ?
		WHERE n.org_id IS NOT NULL`, userID,
	).Scan(&st.SharedNotesCount)
	_ = s.DB.QueryRow(`
		SELECT COUNT(*)
		FROM user_tools t
		JOIN organization_members m ON m.org_id = t.org_id AND m.user_id = ?
		WHERE t.org_id IS NOT NULL`, userID,
	).Scan(&st.SharedToolsCount)
	return st, nil
}

func (s *Service) handleListOrgs(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)

	var rows *sql.Rows
	var err error
	if u.IsAdmin {
		rows, err = s.DB.Query(`
			SELECT o.id, o.name, o.code, o.description, o.invite_code, o.created_by, o.created_at, o.updated_at,
			       (SELECT COUNT(*) FROM organization_members m2 WHERE m2.org_id = o.id) AS member_count,
			       (SELECT COUNT(*) FROM user_notes n WHERE n.org_id = o.id) AS notes_count,
			       (SELECT COUNT(*) FROM user_tools t WHERE t.org_id = o.id) AS tools_count,
			       COALESCE(my.role, '') AS my_role
			FROM organizations o
			LEFT JOIN organization_members my ON my.org_id = o.id AND my.user_id = ?
			ORDER BY CASE WHEN my.user_id IS NOT NULL THEN 0 ELSE 1 END, LOWER(o.name) ASC, o.id ASC`,
			u.ID,
		)
	} else {
		rows, err = s.DB.Query(`
			SELECT o.id, o.name, o.code, o.description, o.invite_code, o.created_by, o.created_at, o.updated_at,
			       (SELECT COUNT(*) FROM organization_members m2 WHERE m2.org_id = o.id) AS member_count,
			       (SELECT COUNT(*) FROM user_notes n WHERE n.org_id = o.id) AS notes_count,
			       (SELECT COUNT(*) FROM user_tools t WHERE t.org_id = o.id) AS tools_count,
			       my.role AS my_role
			FROM organizations o
			JOIN organization_members my ON my.org_id = o.id AND my.user_id = ?
			ORDER BY LOWER(o.name) ASC, o.id ASC`,
			u.ID,
		)
	}
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento organizzazioni")
		return
	}
	defer rows.Close()

	list := []Organization{}
	for rows.Next() {
		var o Organization
		var invCode string
		var createdBy sql.NullInt64
		if err := rows.Scan(
			&o.ID, &o.Name, &o.Code, &o.Description, &invCode, &createdBy,
			&o.CreatedAt, &o.UpdatedAt, &o.MemberCount, &o.NotesCount, &o.ToolsCount, &o.MyRole,
		); err != nil {
			continue
		}
		if createdBy.Valid {
			v := createdBy.Int64
			o.CreatedBy = &v
		}
		o.IsMember = o.MyRole != ""
		o.CanManage = !isDemoUser(u) && (u.IsAdmin || o.MyRole == "LEAD")
		if o.CanManage {
			o.InviteCode = invCode
		}
		list = append(list, o)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"orgs":       list,
		"can_create": !isDemoUser(u) && (u.IsAdmin || u.IsModerator),
		"is_demo":    isDemoUser(u),
	})
}

type orgPayload struct {
	Name        string `json:"name"`
	Code        string `json:"code"`
	Description string `json:"description"`
}

func (s *Service) handleCreateOrg(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	if isDemoUser(u) {
		writeJSONError(w, http.StatusForbidden, "L'account demo non può creare organizzazioni")
		return
	}
	if !u.IsAdmin && !u.IsModerator {
		writeJSONError(w, http.StatusForbidden, "Solo Admin e Moderatori possono creare organizzazioni")
		return
	}

	var req orgPayload
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		writeJSONError(w, http.StatusBadRequest, "Il nome dell'organizzazione è obbligatorio")
		return
	}
	code := cleanOrgCode(req.Code)
	desc := strings.TrimSpace(req.Description)

	inviteCode, err := s.generateUniqueInviteCode(code)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	now := time.Now().Format("2006-01-02 15:04:05")
	tx, err := s.DB.Begin()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore database")
		return
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.Exec(`
		INSERT INTO organizations (name, code, description, invite_code, created_by, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		name, code, desc, inviteCode, u.ID, now, now,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore creazione organizzazione")
		return
	}
	orgID, _ := res.LastInsertId()

	if _, err := tx.Exec(`
		INSERT INTO organization_members (org_id, user_id, role, joined_at)
		VALUES (?, ?, 'LEAD', ?)`,
		orgID, u.ID, now,
	); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore assegnazione leader")
		return
	}

	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore commit organizzazione")
		return
	}

	createdBy := u.ID
	org := Organization{
		ID:          orgID,
		Name:        name,
		Code:        code,
		Description: desc,
		InviteCode:  inviteCode,
		CreatedBy:   &createdBy,
		CreatedAt:   now,
		UpdatedAt:   now,
		MemberCount: 1,
		NotesCount:  0,
		MyRole:      "LEAD",
		IsMember:    true,
		CanManage:   true,
	}
	writeJSON(w, http.StatusCreated, map[string]any{"org": org})
}

func (s *Service) handleUpdateOrg(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	orgID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || orgID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID organizzazione non valido")
		return
	}
	if !s.canManageOrg(u, orgID) {
		writeJSONError(w, http.StatusForbidden, "Permessi insufficienti per modificare questa organizzazione")
		return
	}

	var req orgPayload
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		writeJSONError(w, http.StatusBadRequest, "Il nome dell'organizzazione è obbligatorio")
		return
	}
	code := cleanOrgCode(req.Code)
	desc := strings.TrimSpace(req.Description)
	now := time.Now().Format("2006-01-02 15:04:05")

	res, err := s.DB.Exec(`
		UPDATE organizations SET name = ?, code = ?, description = ?, updated_at = ?
		WHERE id = ?`,
		name, code, desc, now, orgID,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore aggiornamento organizzazione")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Organizzazione non trovata")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"id":          orgID,
		"name":        name,
		"code":        code,
		"description": desc,
	})
}

func (s *Service) handleDeleteOrg(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	orgID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || orgID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID organizzazione non valido")
		return
	}
	if !s.canManageOrg(u, orgID) {
		writeJSONError(w, http.StatusForbidden, "Permessi insufficienti per eliminare questa organizzazione")
		return
	}

	keepQ := strings.TrimSpace(r.URL.Query().Get("keep_notes"))
	keepNotes := keepQ == "1" || strings.EqualFold(keepQ, "true")

	tx, err := s.DB.Begin()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore database")
		return
	}
	defer func() { _ = tx.Rollback() }()

	if keepNotes {
		if _, err := tx.Exec("UPDATE user_notes SET org_id = NULL WHERE org_id = ?", orgID); err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore conversione note in personali")
			return
		}
		if _, err := tx.Exec("UPDATE user_tools SET org_id = NULL WHERE org_id = ?", orgID); err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore conversione strumenti in personali")
			return
		}
	} else {
		if _, err := tx.Exec("DELETE FROM user_notes WHERE org_id = ?", orgID); err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore rimozione note organizzazione")
			return
		}
		if _, err := tx.Exec("DELETE FROM user_tools WHERE org_id = ?", orgID); err != nil {
			writeJSONError(w, http.StatusInternalServerError, "Errore rimozione strumenti organizzazione")
			return
		}
	}
	res, err := tx.Exec("DELETE FROM organizations WHERE id = ?", orgID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore eliminazione organizzazione")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Organizzazione non trovata")
		return
	}
	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore commit eliminazione")
		return
	}
	if !keepNotes && s.OnOrgDeleted != nil {
		go s.OnOrgDeleted()
	}

	notesAction := "deleted"
	if keepNotes {
		notesAction = "kept_personal"
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"status":       "deleted",
		"notes_action": notesAction,
	})
}

func (s *Service) handleRegenerateInvite(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	orgID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || orgID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID organizzazione non valido")
		return
	}
	if !s.canManageOrg(u, orgID) {
		writeJSONError(w, http.StatusForbidden, "Permessi insufficienti")
		return
	}

	var code string
	if err := s.DB.QueryRow("SELECT code FROM organizations WHERE id = ?", orgID).Scan(&code); err != nil {
		writeJSONError(w, http.StatusNotFound, "Organizzazione non trovata")
		return
	}
	nextInvite, err := s.generateUniqueInviteCode(code)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	now := time.Now().Format("2006-01-02 15:04:05")
	if _, err := s.DB.Exec("UPDATE organizations SET invite_code = ?, updated_at = ? WHERE id = ?", nextInvite, now, orgID); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore aggiornamento codice invito")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"invite_code": nextInvite})
}

func (s *Service) handleJoinByCode(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	if isDemoUser(u) {
		writeJSONError(w, http.StatusForbidden, "L'account demo non può unirsi a organizzazioni reali")
		return
	}

	var req struct {
		InviteCode string `json:"invite_code"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	code := strings.ToUpper(strings.TrimSpace(req.InviteCode))
	if code == "" {
		writeJSONError(w, http.StatusBadRequest, "Inserisci un codice invito valido")
		return
	}

	var orgID int64
	var orgName string
	if err := s.DB.QueryRow(
		"SELECT id, name FROM organizations WHERE UPPER(invite_code) = ?",
		code,
	).Scan(&orgID, &orgName); err != nil {
		writeJSONError(w, http.StatusNotFound, "Codice invito non valido o scaduto")
		return
	}

	if _, already := s.getMemberRole(orgID, u.ID); already {
		writeJSON(w, http.StatusOK, map[string]any{
			"org_id":         orgID,
			"org_name":       orgName,
			"already_member": true,
		})
		return
	}

	now := time.Now().Format("2006-01-02 15:04:05")
	if _, err := s.DB.Exec(`
		INSERT INTO organization_members (org_id, user_id, role, joined_at)
		VALUES (?, ?, 'MEMBER', ?)`,
		orgID, u.ID, now,
	); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore ingresso organizzazione")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"org_id":         orgID,
		"org_name":       orgName,
		"already_member": false,
	})
}

func (s *Service) handleCandidates(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	if !s.canViewCandidates(u) {
		writeJSONError(w, http.StatusForbidden, "Accesso riservato a moderatori e leader")
		return
	}

	q := strings.TrimSpace(r.URL.Query().Get("q"))
	orgID, _ := strconv.ParseInt(strings.TrimSpace(r.URL.Query().Get("org_id")), 10, 64)

	where := []string{"LOWER(username) <> 'demo'", "is_approved = 1"}
	args := []any{}

	if orgID > 0 {
		where = append(where, "NOT EXISTS (SELECT 1 FROM organization_members m WHERE m.org_id = ? AND m.user_id = users.id)")
		args = append(args, orgID)
	}

	orderBy := "LOWER(username) ASC"
	limitClause := ""
	if q != "" {
		like := "%" + strings.ToLower(q) + "%"
		prefix := strings.ToLower(q) + "%"
		where = append(where, "(LOWER(username) LIKE ? OR LOWER(full_name) LIKE ? OR LOWER(organization) LIKE ?)")
		args = append(args, like, like, like)
		orderBy = "CASE WHEN LOWER(username) LIKE ? THEN 0 WHEN LOWER(full_name) LIKE ? THEN 1 ELSE 2 END, LOWER(username) ASC"
		args = append(args, prefix, prefix)
		limitClause = " LIMIT 25"
	}

	query := fmt.Sprintf(`
		SELECT id, username, full_name, organization
		FROM users
		WHERE %s
		ORDER BY %s%s`,
		strings.Join(where, " AND "), orderBy, limitClause,
	)

	rows, err := s.DB.Query(query, args...)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento utenti")
		return
	}
	defer rows.Close()

	items := []UserCandidate{}
	for rows.Next() {
		var c UserCandidate
		if rows.Scan(&c.ID, &c.Username, &c.FullName, &c.Organization) == nil {
			items = append(items, c)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"users": items})
}

func (s *Service) handleListMembers(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	orgID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || orgID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID organizzazione non valido")
		return
	}

	_, isMember := s.getMemberRole(orgID, u.ID)
	if !u.IsAdmin && !isMember {
		writeJSONError(w, http.StatusForbidden, "Non sei membro di questa organizzazione")
		return
	}

	rows, err := s.DB.Query(`
		SELECT u.id, u.username, u.full_name, u.licence_number,
		       m.role, u.is_admin, u.is_moderator, m.joined_at
		FROM organization_members m
		JOIN users u ON u.id = m.user_id
		WHERE m.org_id = ?
		ORDER BY CASE WHEN m.role = 'LEAD' THEN 0 ELSE 1 END, LOWER(u.username) ASC`,
		orgID,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore caricamento membri")
		return
	}
	defer rows.Close()

	members := []Member{}
	for rows.Next() {
		var m Member
		if rows.Scan(
			&m.UserID, &m.Username, &m.FullName, &m.LicenceNumber,
			&m.Role, &m.IsAdmin, &m.IsModerator, &m.JoinedAt,
		) == nil {
			members = append(members, m)
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"members":    members,
		"can_manage": s.canManageOrg(u, orgID),
	})
}

func normalizeOrgRole(role string) string {
	if strings.EqualFold(strings.TrimSpace(role), "LEAD") {
		return "LEAD"
	}
	return "MEMBER"
}

func (s *Service) handleAddMember(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	orgID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || orgID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID organizzazione non valido")
		return
	}
	if !s.canManageOrg(u, orgID) {
		writeJSONError(w, http.StatusForbidden, "Permessi insufficienti per aggiungere membri")
		return
	}

	var req struct {
		Username string `json:"username"`
		Role     string `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	uname := strings.TrimSpace(req.Username)
	if uname == "" {
		writeJSONError(w, http.StatusBadRequest, "Specifica uno username")
		return
	}
	if strings.EqualFold(uname, "demo") {
		writeJSONError(w, http.StatusForbidden, "L'account demo non può essere aggiunto a un'organizzazione")
		return
	}

	var targetID int64
	var targetUsername string
	if err := s.DB.QueryRow("SELECT id, username FROM users WHERE LOWER(username) = LOWER(?)", uname).Scan(&targetID, &targetUsername); err != nil {
		writeJSONError(w, http.StatusNotFound, "Utente non trovato")
		return
	}

	role := normalizeOrgRole(req.Role)
	now := time.Now().Format("2006-01-02 15:04:05")
	_, err = s.DB.Exec(`
		INSERT INTO organization_members (org_id, user_id, role, joined_at)
		VALUES (?, ?, ?, ?)
		ON CONFLICT(org_id, user_id) DO UPDATE SET role = excluded.role`,
		orgID, targetID, role, now,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore aggiunta membro")
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"user_id":  targetID,
		"username": targetUsername,
		"role":     role,
	})
}

func (s *Service) handleUpdateMemberRole(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	orgID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || orgID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID organizzazione non valido")
		return
	}
	targetUID, err := strconv.ParseInt(r.PathValue("uid"), 10, 64)
	if err != nil || targetUID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID utente non valido")
		return
	}
	if !s.canManageOrg(u, orgID) {
		writeJSONError(w, http.StatusForbidden, "Permessi insufficienti")
		return
	}

	var req struct {
		Role string `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Payload JSON non valido")
		return
	}
	nextRole := normalizeOrgRole(req.Role)

	// Avoid leaving an org with zero leaders if non-admin demotes the last leader
	if nextRole == "MEMBER" && !u.IsAdmin {
		var leadCount int
		_ = s.DB.QueryRow("SELECT COUNT(*) FROM organization_members WHERE org_id = ? AND role = 'LEAD' AND user_id <> ?", orgID, targetUID).Scan(&leadCount)
		if leadCount == 0 {
			writeJSONError(w, http.StatusBadRequest, "L'organizzazione deve avere almeno un Leader")
			return
		}
	}

	res, err := s.DB.Exec(
		"UPDATE organization_members SET role = ? WHERE org_id = ? AND user_id = ?",
		nextRole, orgID, targetUID,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore aggiornamento ruolo")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Membro non trovato")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"user_id": targetUID, "role": nextRole})
}

func (s *Service) handleRemoveMember(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r)
	orgID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || orgID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID organizzazione non valido")
		return
	}
	targetUID, err := strconv.ParseInt(r.PathValue("uid"), 10, 64)
	if err != nil || targetUID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "ID utente non valido")
		return
	}

	isSelf := targetUID == u.ID
	if !isSelf && !s.canManageOrg(u, orgID) {
		writeJSONError(w, http.StatusForbidden, "Permessi insufficienti per rimuovere membri")
		return
	}

	// If the last LEAD tries to leave while other members exist, require transferring LEAD first (unless Admin)
	if isSelf && !u.IsAdmin {
		role, ok := s.getMemberRole(orgID, u.ID)
		if ok && role == "LEAD" {
			var otherLeads, otherMembers int
			_ = s.DB.QueryRow("SELECT COUNT(*) FROM organization_members WHERE org_id = ? AND role = 'LEAD' AND user_id <> ?", orgID, u.ID).Scan(&otherLeads)
			_ = s.DB.QueryRow("SELECT COUNT(*) FROM organization_members WHERE org_id = ? AND user_id <> ?", orgID, u.ID).Scan(&otherMembers)
			if otherLeads == 0 && otherMembers > 0 {
				writeJSONError(w, http.StatusBadRequest, "Nomina prima un altro Leader oppure elimina l'organizzazione")
				return
			}
		}
	}

	res, err := s.DB.Exec("DELETE FROM organization_members WHERE org_id = ? AND user_id = ?", orgID, targetUID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Errore rimozione membro")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "Membro non trovato")
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "removed"})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
