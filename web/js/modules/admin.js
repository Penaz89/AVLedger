import { apiFetch, downloadFile, esc, toast } from '../api.js';
import { t, L, getLang } from '../i18n.js';
import { openDeleteOrgModal } from './orgs.js?v=__APP_VERSION__';

const state = {
    activeTab: 'users', // 'users' | 'invites' | 'modules' | 'backups' | 'orgs'
};

export async function renderAdmin(root, ctx, params = {}) {
    const user = ctx?.user || {};
    if (!user.is_admin) {
        root.innerHTML = `<div class="empty-state text-crit">${L('Accesso riservato agli amministratori.', 'Administrator access required.', 'Acceso reservado a administradores.')}</div>`;
        ctx?.navigate?.('hub');
        return;
    }

    if (params && ['users', 'invites', 'modules', 'backups', 'orgs'].includes(params.tab)) {
        state.activeTab = params.tab;
    }

    const regMode = (ctx?.registrationMode?.() || 'closed').toUpperCase();
    const regBadgeCls = regMode === 'CLOSED' ? 'badge-dim' : (regMode === 'OPEN' ? 'badge-warn' : '');

    root.innerHTML = `
        <div class="header-bar">
            <div>
                <div class="header-title">ADMIN CONSOLE</div>
                <div class="header-sub">${L(
                    'GESTIONE UTENTI & INVITI · BACKUP & RIPRISTINO SQLITE · ORGANIZZAZIONI',
                    'USERS & INVITES · SQLITE BACKUP & RESTORE · ORGANIZATIONS',
                    'USUARIOS E INVITACIONES · BACKUP Y RESTAURACIÓN SQLITE · ORGANIZACIONES'
                )}</div>
            </div>
            <div class="header-actions">
                <span class="badge ${regBadgeCls}" title="REGISTRATION_MODE">REG: ${esc(regMode)}</span>
                <span class="badge badge-warn">⛨ ADMIN · ${esc(user.username)}</span>
                ${ctx.demoEnabled?.() !== false ? `<button type="button" class="btn-ghost btn-sm" id="adm-reset-demo-btn">${L('↺ RESET DEMO ORA', '↺ RESET DEMO NOW', '↺ REINICIAR DEMO AHORA')}</button>` : ''}
            </div>
        </div>

        <div class="kpi-grid" id="adm-kpi-strip">
            <div class="kpi-card">
                <div class="kpi-label">${L('UTENTI TOTALI', 'TOTAL USERS', 'USUARIOS TOTALES')}</div>
                <div class="kpi-value" id="adm-kpi-users">—</div>
                <div class="kpi-sub" id="adm-kpi-roles">—</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">${L('ORGANIZZAZIONI', 'ORGANIZATIONS', 'ORGANIZACIONES')}</div>
                <div class="kpi-value ok" id="adm-kpi-orgs">—</div>
                <div class="kpi-sub" id="adm-kpi-org-notes">—</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">${L('TASK LOGBOOK (SERVER)', 'LOGBOOK TASKS (ALL)', 'TAREAS LOGBOOK (TOTAL)')}</div>
                <div class="kpi-value warn" id="adm-kpi-tasks">—</div>
                <div class="kpi-sub">${L('CUMULATIVO UTENTI', 'ACROSS ALL USERS', 'ACUMULADO USUARIOS')}</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">${L('DATABASE & BACKUP', 'DATABASE & BACKUPS', 'BASE DE DATOS Y BACKUPS')}</div>
                <div class="kpi-value" id="adm-kpi-db">—</div>
                <div class="kpi-sub" id="adm-kpi-bk">—</div>
            </div>
        </div>

        <div class="subtabs-bar" role="tablist">
            <button type="button" class="subtab-btn" data-adm-tab="users">
                <span>◎ ${L('UTENTI & RUOLI', 'USERS & ROLES', 'USUARIOS Y ROLES')}</span>
                <span class="subtab-count hidden" id="adm-tab-pending-badge" style="color:var(--warn); border-color:rgba(255,165,31,0.5);">0</span>
            </button>
            <button type="button" class="subtab-btn" data-adm-tab="invites">
                <span>✉ ${L('INVITI', 'INVITES', 'INVITACIONES')}</span>
                <span class="subtab-count" id="adm-tab-invites-count">0</span>
            </button>
            <button type="button" class="subtab-btn" data-adm-tab="modules">
                <span>◈ ${L('MODULI ISTANZA', 'INSTANCE MODULES', 'MÓDULOS INSTANCIA')}</span>
                <span class="subtab-count" id="adm-tab-mods-count">8/8</span>
            </button>
            <button type="button" class="subtab-btn" data-adm-tab="backups"><span>⛁ ${L('BACKUP & RESTORE', 'BACKUP & RESTORE', 'BACKUP Y RESTAURACIÓN')}</span></button>
            <button type="button" class="subtab-btn" data-adm-tab="orgs"><span>⬡ ${L('ORGANIZZAZIONI', 'ORGANIZATIONS', 'ORGANIZACIONES')}</span></button>
        </div>

        <!-- TAB 1: USERS & ROLES -->
        <div id="adm-pane-users">
            <div id="admin-pending-box"></div>
            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label text-warn">${esc(t('admin_title'))}</span>
                    <button type="button" class="btn-ghost btn-sm" id="adm-refresh-users-btn">↻ ${L('AGGIORNA STATO', 'REFRESH STATUS', 'ACTUALIZAR ESTADO')}</button>
                </div>
                <div id="admin-users-list" style="margin-bottom:14px;"></div>

                <form id="admin-create-form" style="border-top:1px solid var(--line); padding-top:14px;">
                    <div class="field-label" style="margin-bottom:8px;">${L('+ CREA NUOVO UTENTE', '+ CREATE NEW USER', '+ CREAR NUEVO USUARIO')}</div>
                    <div class="form-grid-3">
                        <div class="field-group">
                            <label class="field-label" for="adm-user">${L('USERNAME *', 'USERNAME *', 'USUARIO *')}</label>
                            <input type="text" id="adm-user" required class="field-input" placeholder="engineer01">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="adm-pass">${L('PASSWORD INIZIALE *', 'INITIAL PASSWORD *', 'CONTRASEÑA INICIAL *')}</label>
                            <input type="password" id="adm-pass" required minlength="4" class="field-input" placeholder="${esc(t('ph_min4'))}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="adm-name">${L('NOME COMPLETO', 'FULL NAME', 'NOMBRE COMPLETO')}</label>
                            <input type="text" id="adm-name" class="field-input" placeholder="${L('Opzionale', 'Optional', 'Opcional')}">
                        </div>
                    </div>
                    <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-top:10px;">
                        <div style="display:flex; flex-wrap:wrap; gap:14px;">
                            <label class="check-row">
                                <input type="checkbox" id="adm-ismod">
                                <span>${L('Moderatore organizzazioni', 'Organizations moderator', 'Moderador de organizaciones')}</span>
                            </label>
                            <label class="check-row">
                                <input type="checkbox" id="adm-isadmin">
                                <span>${L('Privilegi amministratore', 'Administrator privileges', 'Privilegios de administrador')}</span>
                            </label>
                        </div>
                        <button type="submit" class="btn-amber">${esc(t('admin_create'))}</button>
                    </div>
                </form>
            </div>
        </div>

        <!-- TAB 1B: REGISTRATION INVITES -->
        <div id="adm-pane-invites" class="hidden">
            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label text-label">${L('CODICI INVITO REGISTRAZIONE', 'REGISTRATION INVITE CODES', 'CÓDIGOS DE INVITACIÓN DE REGISTRO')}</span>
                    <span class="dim-small">REGISTRATION_MODE=${esc(regMode.toLowerCase())}</span>
                </div>
                ${regMode !== 'INVITE' ? `
                    <div class="disclaimer-note" style="margin-bottom:12px;">
                        ${L(
                            `Modalità attuale: <strong>${esc(regMode)}</strong>. Per richiedere un codice invito alla registrazione, imposta <code>REGISTRATION_MODE=invite</code> nel docker-compose.yml.`,
                            `Current mode: <strong>${esc(regMode)}</strong>. To require an invite code at sign-up, set <code>REGISTRATION_MODE=invite</code> in docker-compose.yml.`,
                            `Modo actual: <strong>${esc(regMode)}</strong>. Para exigir código de invitación al registrarse, configura <code>REGISTRATION_MODE=invite</code> en docker-compose.yml.`
                        )}
                    </div>
                ` : ''}
                <form id="adm-invite-form" style="margin-bottom:14px; padding-bottom:14px; border-bottom:1px solid var(--line);">
                    <div class="form-grid-3">
                        <div class="field-group">
                            <label class="field-label" for="adm-inv-label">${L('ETICHETTA / NOTE (OPZ.)', 'LABEL / NOTE (OPT.)', 'ETIQUETA / NOTA (OPC.)')}</label>
                            <input type="text" id="adm-inv-label" class="field-input" placeholder="${L('es. Team Linea FCO', 'e.g. Line Team', 'ej. Equipo Línea MAD')}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="adm-inv-max">${L('MAX UTILIZZI (0 = ILLIMITATI)', 'MAX USES (0 = UNLIMITED)', 'MÁX. USOS (0 = ILIMITADOS)')}</label>
                            <input type="number" id="adm-inv-max" class="field-input" min="0" value="1">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="adm-inv-exp">${L('SCADENZA (OPZ.)', 'EXPIRY DATE (OPT.)', 'CADUCIDAD (OPC.)')}</label>
                            <input type="date" id="adm-inv-exp" class="field-input">
                        </div>
                    </div>
                    <div style="display:flex; justify-content:flex-end; margin-top:10px;">
                        <button type="submit" class="btn-primary btn-sm">+ ${L('GENERA CODICE INVITO', 'GENERATE INVITE CODE', 'GENERAR CÓDIGO DE INVITACIÓN')}</button>
                    </div>
                </form>
                <div id="admin-invites-list"></div>
            </div>
        </div>

        <!-- TAB 1C: INSTANCE MODULES POLICY -->
        <div id="adm-pane-modules" class="hidden">
            <div class="panel">
                <div class="panel-header sess-panel-head">
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        <span class="panel-label text-warn">${L('POLICY MODULI ISTANZA (GLOBALE)', 'INSTANCE MODULES POLICY (GLOBAL)', 'POLÍTICA DE MÓDULOS DE INSTANCIA (GLOBAL)')}</span>
                        <span class="badge badge-dim tabular" id="adm-mods-count-badge">—</span>
                    </div>
                    <button type="button" class="btn-ghost btn-sm hidden" id="adm-mods-enable-all">✓ ${L('CONSENTI TUTTI', 'ALLOW ALL', 'PERMITIR TODOS')}</button>
                </div>
                <div class="dim-small" style="margin-bottom:12px; line-height:1.5;">
                    ${L(
                        'Controlla quali moduli sono <strong>consentiti su questa istanza</strong>. I moduli disabilitati qui vengono bloccati (anche lato API) per tutti gli utenti; i moduli consentiti restano attivabili o nascondibili liberamente da ciascun utente nelle proprie Impostazioni. <strong>Nessun dato esistente viene eliminato.</strong>',
                        'Control which modules are <strong>allowed on this instance</strong>. Modules disabled here are blocked (including API routes) for all users; allowed modules can still be toggled individually by each user in Settings. <strong>No existing data is deleted.</strong>',
                        'Controla qué módulos están <strong>permitidos en esta instancia</strong>. Los módulos deshabilitados aquí quedan bloqueados (incluso en la API) para todos los usuarios; los permitidos pueden activarse o ocultarse individualmente en Ajustes. <strong>No se elimina ningún dato existente.</strong>'
                    )}
                </div>
                <div id="admin-modules-grid" class="mod-toggle-grid"></div>
            </div>
        </div>

        <!-- TAB 2: BACKUP & RESTORE -->
        <div id="adm-pane-backups" class="hidden">
            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label text-label">${L('BACKUP COMPLETO & SNAPSHOT DATABASE', 'FULL INSTANCE BACKUP & DB SNAPSHOTS', 'BACKUP COMPLETO Y SNAPSHOTS DE BD')}</span>
                    <span class="dim-small" id="adm-backup-meta">VACUUM INTO · WAL SAFE</span>
                </div>
                <div style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
                    <button type="button" class="btn-amber btn-sm" id="adm-backup-full-btn">${L('↓ BACKUP COMPLETO (.ZIP)', '↓ FULL BACKUP (.ZIP)', '↓ BACKUP COMPLETO (.ZIP)')}</button>
                    <button type="button" class="btn-primary btn-sm" id="adm-backup-now-btn">${L('+ CREA SNAPSHOT DB', '+ CREATE DB SNAPSHOT', '+ CREAR SNAPSHOT BD')}</button>
                    <button type="button" class="btn-ghost btn-sm" id="adm-backup-live-btn">${L('↓ SOLO DB (.DB)', '↓ DB ONLY (.DB)', '↓ SOLO BD (.DB)')}</button>
                    <button type="button" class="btn-ghost btn-sm" id="adm-backup-upload-btn">${L('↑ RIPRISTINA (.ZIP / .DB)', '↑ RESTORE (.ZIP / .DB)', '↑ RESTAURAR (.ZIP / .DB)')}</button>
                    <input type="file" id="adm-backup-file-input" accept=".zip,.db,.sqlite,.sqlite3" style="display:none;">
                </div>
                <div class="dim-small" style="margin-bottom:12px; line-height:1.5;">
                    ${L(
                        '<strong>Backup Completo (.ZIP)</strong> include il database SQLite + tutti gli allegati fisici (PDF e foto di Note, Certificati e Tooling) per disaster recovery completo. Gli <strong>snapshot (.DB)</strong> salvano rapidamente il solo database.',
                        '<strong>Full Backup (.ZIP)</strong> bundles the SQLite database + all physical attachments (Notes, Certs & Tooling PDFs/photos) for full disaster recovery. <strong>Snapshots (.DB)</strong> back up the database only.',
                        '<strong>Backup Completo (.ZIP)</strong> incluye la base de datos SQLite + todos los adjuntos físicos (PDF y fotos de Notas, Certificados y Tooling) para recuperación total. Los <strong>snapshots (.DB)</strong> guardan solo la base de datos.'
                    )}
                </div>
                <div id="admin-backups-list"></div>
            </div>
        </div>

        <!-- TAB 3: ORGANIZATIONS OVERVIEW -->
        <div id="adm-pane-orgs" class="hidden">
            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label text-ok">${L('TUTTE LE ORGANIZZAZIONI SUL SERVER', 'ALL ORGANIZATIONS ON SERVER', 'TODAS LAS ORGANIZACIONES DEL SERVIDOR')}</span>
                    <button type="button" class="btn-primary btn-sm" id="adm-open-orgs-btn">${L('APRI MODULO ORG / TEAM →', 'OPEN ORG / TEAM MODULE →', 'ABRIR MÓDULO ORG / TEAM →')}</button>
                </div>
                <div id="admin-orgs-list"></div>
            </div>
        </div>
    `;

    applyTab();
    bindEvents(ctx);
    await Promise.all([loadAdminUsers(ctx), loadAdminInvites(), loadAdminModules(ctx), loadAdminBackups(), loadAdminOrgs(ctx)]);
}

function applyTab() {
    document.querySelectorAll('[data-adm-tab]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.admTab === state.activeTab);
    });
    ['users', 'invites', 'modules', 'backups', 'orgs'].forEach(id => {
        document.getElementById(`adm-pane-${id}`)?.classList.toggle('hidden', id !== state.activeTab);
    });
}

function bindEvents(ctx) {
    document.querySelectorAll('[data-adm-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.activeTab = btn.dataset.admTab;
            applyTab();
        });
    });

    document.getElementById('adm-open-orgs-btn')?.addEventListener('click', () => {
        ctx?.navigate?.('orgs');
    });

    document.getElementById('adm-refresh-users-btn')?.addEventListener('click', () => {
        loadAdminUsers(ctx);
    });

    document.getElementById('adm-invite-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
            const res = await apiFetch('/api/admin/invites', {
                method: 'POST',
                body: JSON.stringify({
                    label: document.getElementById('adm-inv-label').value.trim(),
                    max_uses: parseInt(document.getElementById('adm-inv-max').value, 10) || 0,
                    expires_at: document.getElementById('adm-inv-exp').value,
                }),
            });
            ev.target.reset();
            const maxEl = document.getElementById('adm-inv-max');
            if (maxEl) maxEl.value = '1';
            toast(`${L('Codice invito creato', 'Invite code created', 'Código de invitación creado')}: ${res.invite?.code || ''}`, 'ok');
            loadAdminInvites();
        } catch (err) {
            toast(err.message, 'error');
        }
    });

    document.getElementById('admin-create-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
            await apiFetch('/api/admin/users', {
                method: 'POST',
                body: JSON.stringify({
                    username: document.getElementById('adm-user').value.trim(),
                    password: document.getElementById('adm-pass').value,
                    full_name: document.getElementById('adm-name').value.trim(),
                    is_admin: document.getElementById('adm-isadmin').checked,
                    is_moderator: document.getElementById('adm-ismod').checked,
                    lang: getLang(),
                }),
            });
            ev.target.reset();
            toast(L('Utente creato', 'User created', 'Usuario creado'), 'ok');
            await loadAdminUsers(ctx);
        } catch (err) {
            toast(err.message, 'error');
        }
    });

    document.getElementById('adm-reset-demo-btn')?.addEventListener('click', async () => {
        const ok = confirm(L(
            'Ripristinare subito l\'account "demo" con i dati di esempio? (Gli altri utenti non verranno toccati)',
            'Reset the "demo" account to fresh sample data now? (Other users are untouched)',
            '¿Reiniciar ahora la cuenta "demo" con los datos de ejemplo? (Los demás usuarios no se verán afectados)'
        ));
        if (!ok) return;
        const btn = document.getElementById('adm-reset-demo-btn');
        if (btn) btn.disabled = true;
        try {
            await apiFetch('/api/admin/demo/reset', { method: 'POST' });
            toast(L('Account demo ripristinato', 'Demo account reset', 'Cuenta demo reiniciada'), 'ok');
            await loadAdminUsers(ctx);
        } catch (err) {
            toast(err.message, 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    document.getElementById('adm-backup-now-btn')?.addEventListener('click', async () => {
        const btn = document.getElementById('adm-backup-now-btn');
        if (btn) btn.disabled = true;
        try {
            await apiFetch('/api/admin/backups', { method: 'POST' });
            toast(L('Snapshot SQLite creato', 'SQLite snapshot created', 'Snapshot SQLite creado'), 'ok');
            await loadAdminBackups();
        } catch (err) {
            toast(err.message, 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    document.getElementById('adm-backup-full-btn')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (btn) btn.disabled = true;
        try {
            await downloadFile('/api/admin/backups/full', 'avledger_full_backup.zip');
            toast(L('Backup completo (.ZIP con DB + allegati) scaricato', 'Full backup (.ZIP with DB + attachments) downloaded', 'Backup completo (.ZIP con BD + adjuntos) descargado'), 'ok');
        } catch (err) {
            toast(err.message || L('Errore download backup completo', 'Full backup download failed', 'Error al descargar el backup completo'), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    document.getElementById('adm-backup-live-btn')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (btn) btn.disabled = true;
        try {
            await downloadFile('/api/admin/backups/live', 'avledger_backup.db');
            toast(L('Backup SQLite scaricato', 'SQLite backup downloaded', 'Backup SQLite descargado'), 'ok');
        } catch (err) {
            toast(err.message || L('Errore download backup', 'Backup download failed', 'Error al descargar el backup'), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    const fileInput = document.getElementById('adm-backup-file-input');
    document.getElementById('adm-backup-upload-btn')?.addEventListener('click', () => {
        if (fileInput) {
            fileInput.value = '';
            fileInput.click();
        }
    });
    fileInput?.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        const isZip = file.name.toLowerCase().endsWith('.zip');
        const ok = confirm(isZip
            ? L(
                `Ripristinare l'intera istanza (database + tutti gli allegati PDF/foto) dal backup completo "${file.name}"?\n\nVerrà creato automaticamente uno snapshot DB di sicurezza pre-ripristino prima di sovrascrivere i dati attuali.`,
                `Restore the full instance (database + all PDF/photo attachments) from "${file.name}"?\n\nAn automatic pre-restore DB safety snapshot will be created before overwriting current data.`,
                `¿Restaurar toda la instancia (base de datos + todos los adjuntos PDF/fotos) desde "${file.name}"?\n\nSe creará automáticamente un snapshot de seguridad previo antes de sobrescribir los datos actuales.`
            )
            : L(
                `Ripristinare il solo database dal file "${file.name}"?\n\nVerrà creato automaticamente uno snapshot di sicurezza pre-ripristino prima di sovrascrivere i dati attuali.`,
                `Restore the database only from "${file.name}"?\n\nAn automatic pre-restore safety snapshot will be created before overwriting current data.`,
                `¿Restaurar solo la base de datos desde el archivo "${file.name}"?\n\nSe creará automáticamente un snapshot de seguridad previo antes de sobrescribir los datos actuales.`
            ));
        if (!ok) return;

        const btn = document.getElementById('adm-backup-upload-btn');
        if (btn) btn.disabled = true;
        try {
            const fd = new FormData();
            fd.append('file', file);
            const resp = await fetch('/api/admin/backups/restore-upload', {
                method: 'POST',
                body: fd,
                credentials: 'same-origin',
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
            const msg = data.format === 'zip'
                ? L(
                    `Backup completo ripristinato (${data.attachments_restored || 0} allegati)! Ricaricamento...`,
                    `Full backup restored (${data.attachments_restored || 0} attachments)! Reloading...`,
                    `¡Backup completo restaurado (${data.attachments_restored || 0} adjuntos)! Recargando...`
                )
                : L('Database ripristinato! Ricaricamento...', 'Database restored! Reloading...', '¡Base de datos restaurada! Recargando...');
            toast(msg, 'ok');
            setTimeout(() => window.location.reload(), 900);
        } catch (err) {
            toast(err.message, 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });
}

function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatBackupTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

async function loadAdminUsers(ctx) {
    const list = document.getElementById('admin-users-list');
    if (!list) return;
    try {
        const res = await apiFetch('/api/admin/users');
        const users = res.users || [];

        const admins = users.filter(u => u.is_admin).length;
        const mods = users.filter(u => u.is_moderator).length;
        const pendingUsers = users.filter(u => u.is_approved === false);
        const onlineCount = users.filter(u => u.is_online).length;
        const totalTasks = users.reduce((s, u) => s + (u.entry_count || 0), 0);
        const uEl = document.getElementById('adm-kpi-users');
        const rEl = document.getElementById('adm-kpi-roles');
        const tEl = document.getElementById('adm-kpi-tasks');
        if (uEl) uEl.textContent = String(users.length);
        if (rEl) rEl.innerHTML = `<span class="text-ok">● ${onlineCount} ONLINE</span> · ${admins} ADMIN · ${mods} MOD${pendingUsers.length ? ` · <span class="text-warn">${pendingUsers.length} PENDING</span>` : ''}`;
        if (tEl) tEl.textContent = String(totalTasks);

        const pendBadge = document.getElementById('adm-tab-pending-badge');
        if (pendBadge) {
            pendBadge.textContent = `!${pendingUsers.length}`;
            pendBadge.classList.toggle('hidden', pendingUsers.length === 0);
        }

        const pendBox = document.getElementById('admin-pending-box');
        if (pendBox) {
            if (pendingUsers.length === 0) {
                pendBox.innerHTML = '';
            } else {
                pendBox.innerHTML = `
                    <div class="panel" style="margin-bottom:14px; border-color:rgba(255,165,31,0.55); border-left:3px solid var(--warn);">
                        <div class="panel-header">
                            <span class="panel-label text-warn">⏳ ${L('RICHIESTE DI REGISTRAZIONE IN ATTESA', 'PENDING REGISTRATION REQUESTS', 'SOLICITUDES DE REGISTRO PENDIENTES')} (${pendingUsers.length})</span>
                        </div>
                        ${pendingUsers.map(u => `
                            <div class="admin-user-row">
                                <div style="min-width:0;">
                                    <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
                                        <span class="badge badge-warn">PENDING</span>
                                        <span class="mono" style="font-size:12.5px; font-weight:600;">${esc(u.username)}</span>
                                        ${u.full_name ? `<span class="dim" style="font-size:11.5px;">${esc(u.full_name)}</span>` : ''}
                                        ${u.organization ? `<span class="badge badge-dim">${esc(u.organization)}</span>` : ''}
                                    </div>
                                    <div class="dim-small" style="margin-top:2px;">${L('Registrato il', 'Requested', 'Solicitado')}: ${formatBackupTime(u.created_at)}</div>
                                </div>
                                <div style="display:flex; gap:6px; flex-shrink:0;">
                                    <button type="button" class="btn-primary btn-sm" data-adm-approve="${u.id}" data-adm-name="${esc(u.username)}">✓ ${L('APPROVA', 'APPROVE', 'APROBAR')}</button>
                                    <button type="button" class="btn-danger btn-sm" data-adm-del="${u.id}" data-adm-name="${esc(u.username)}">✕ ${L('RIFIUTA', 'REJECT', 'RECHAZAR')}</button>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                `;
                pendBox.querySelectorAll('[data-adm-approve]').forEach(btn => {
                    btn.addEventListener('click', async () => {
                        try {
                            await apiFetch(`/api/admin/users/${btn.dataset.admApprove}/approve`, { method: 'POST' });
                            toast(L(`Utente "${btn.dataset.admName}" approvato!`, `User "${btn.dataset.admName}" approved!`, `¡Usuario "${btn.dataset.admName}" aprobado!`), 'ok');
                            loadAdminUsers(ctx);
                        } catch (err) {
                            toast(err.message, 'error');
                        }
                    });
                });
                pendBox.querySelectorAll('[data-adm-del]').forEach(btn => {
                    btn.addEventListener('click', async () => {
                        if (!confirm(L(
                            `Rifiutare ed eliminare la richiesta di "${btn.dataset.admName}"?`,
                            `Reject and delete registration request for "${btn.dataset.admName}"?`,
                            `¿Rechazar y eliminar la solicitud de "${btn.dataset.admName}"?`
                        ))) return;
                        try {
                            await apiFetch(`/api/admin/users/${btn.dataset.admDel}`, { method: 'DELETE' });
                            toast(L('Richiesta rifiutata', 'Request rejected', 'Solicitud rechazada'), 'warn');
                            loadAdminUsers(ctx);
                        } catch (err) {
                            toast(err.message, 'error');
                        }
                    });
                });
            }
        }

        list.innerHTML = users.map(u => {
            const isDemo = u.username.toLowerCase() === 'demo';
            const statusTitle = u.is_online
                ? L('Connesso ora', 'Online now', 'Conectado ahora')
                : (u.last_seen_at
                    ? `${L('Offline · ultimo accesso', 'Offline · last seen', 'Offline · última conexión')}: ${formatBackupTime(u.last_seen_at)}`
                    : L('Offline · mai connesso', 'Offline · never seen', 'Offline · nunca conectado'));
            const statusLabel = u.is_online
                ? `<span class="mono text-ok" style="font-size:10px; font-weight:600;">ONLINE</span>`
                : `<span class="dim-small">${u.last_seen_at ? `${L('Ultimo', 'Last', 'Último')}: ${formatBackupTime(u.last_seen_at)}` : 'OFFLINE'}</span>`;
            const orgsHtml = (u.orgs && u.orgs.length > 0)
                ? u.orgs.map(o => `
                    <span class="badge badge-org" title="${esc(o.name)} (${esc(o.role)})">
                        👥 ${esc(o.code || o.name)}${o.role === 'LEAD' ? ' ★' : ''}
                    </span>
                `).join('')
                : `<span class="dim-small">${L('Nessuna org', 'No org', 'Sin org')}</span>`;

            return `
            <div class="admin-user-row">
                <div style="min-width:0;">
                    <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
                        <span class="presence-dot ${u.is_online ? 'online' : 'offline'}" title="${esc(statusTitle)}" aria-label="${esc(statusTitle)}"></span>
                        <span class="mono" style="font-size:12.5px; font-weight:600;">${esc(u.username)}</span>
                        ${u.full_name ? `<span class="dim" style="font-size:11.5px;">${esc(u.full_name)}</span>` : ''}
                        ${u.is_approved === false ? `<span class="badge badge-warn">PENDING</span>` : ''}
                        ${u.is_admin ? `<span class="badge badge-warn">ADMIN</span>` : ''}
                        ${u.is_moderator ? `<span class="badge badge-org">MOD</span>` : ''}
                        ${u.totp_enabled ? `<span class="badge badge-ok" title="${L('Autenticazione 2FA attiva', '2FA authentication enabled', 'Autenticación 2FA activa')}">🔐 2FA</span>` : ''}
                        <span class="badge badge-dim">${u.entry_count || 0} ${L('TASK', 'TASKS', 'TAREAS')}</span>
                        ${statusLabel}
                    </div>
                    <div class="adm-user-orgs">
                        ${orgsHtml}
                    </div>
                </div>
                <div style="display:flex; gap:6px; flex-wrap:wrap; flex-shrink:0;">
                    ${u.is_approved === false ? `<button type="button" class="btn-primary btn-sm" data-adm-approve="${u.id}" data-adm-name="${esc(u.username)}">✓ ${L('APPROVA', 'APPROVE', 'APROBAR')}</button>` : ''}
                    ${!u.is_admin && !isDemo ? `
                        <button type="button" class="${u.is_moderator ? 'btn-amber' : 'btn-ghost'} btn-sm"
                                data-adm-mod="${u.id}" data-adm-next="${u.is_moderator ? '0' : '1'}" data-adm-name="${esc(u.username)}"
                                title="${u.is_moderator ? L('Revoca moderatore organizzazioni', 'Revoke organizations moderator', 'Revocar moderador de organizaciones') : L('Nomina moderatore organizzazioni', 'Make organizations moderator', 'Nombrar moderador de organizaciones')}">
                            ${u.is_moderator ? '★ MOD' : '+ MOD'}
                        </button>
                    ` : ''}
                    <button type="button" class="btn-ghost btn-sm" data-adm-reset="${u.id}" data-adm-name="${esc(u.username)}">RESET PW</button>
                    ${u.totp_enabled ? `<button type="button" class="btn-amber btn-sm" data-adm-reset-2fa="${u.id}" data-adm-name="${esc(u.username)}" title="${L('Disattiva 2FA in caso di smarrimento smartphone', 'Disable 2FA if user lost phone & recovery codes', 'Desactivar 2FA en caso de pérdida del teléfono')}">RESET 2FA</button>` : ''}
                    ${u.id !== ctx.user.id ? `<button type="button" class="btn-danger btn-sm" data-adm-del="${u.id}" data-adm-name="${esc(u.username)}">${esc(t('btn_delete'))}</button>` : ''}
                </div>
            </div>
        `;
        }).join('');

        list.querySelectorAll('[data-adm-approve]').forEach(btn => {
            btn.addEventListener('click', async () => {
                try {
                    await apiFetch(`/api/admin/users/${btn.dataset.admApprove}/approve`, { method: 'POST' });
                    toast(L(`Utente "${btn.dataset.admName}" approvato!`, `User "${btn.dataset.admName}" approved!`, `¡Usuario "${btn.dataset.admName}" aprobado!`), 'ok');
                    loadAdminUsers(ctx);
                } catch (err) {
                    toast(err.message, 'error');
                }
            });
        });

        list.querySelectorAll('[data-adm-mod]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const next = btn.dataset.admNext === '1';
                try {
                    await apiFetch(`/api/admin/users/${btn.dataset.admMod}/role`, {
                        method: 'PUT',
                        body: JSON.stringify({ is_moderator: next }),
                    });
                    toast(next
                        ? L(`"${btn.dataset.admName}" nominato Moderatore`, `"${btn.dataset.admName}" is now Moderator`, `"${btn.dataset.admName}" nombrado Moderador`)
                        : L(`Ruolo Moderatore revocato a "${btn.dataset.admName}"`, `Moderator role revoked for "${btn.dataset.admName}"`, `Rol de Moderador revocado a "${btn.dataset.admName}"`),
                    'ok');
                    loadAdminUsers(ctx);
                } catch (err) {
                    toast(err.message, 'error');
                }
            });
        });

        list.querySelectorAll('[data-adm-del]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const msg = L(
                    `Eliminare l'utente "${btn.dataset.admName}" e tutti i suoi dati?`,
                    `Delete user "${btn.dataset.admName}" and all their data?`,
                    `¿Eliminar al usuario "${btn.dataset.admName}" y todos sus datos?`
                );
                if (!confirm(msg)) return;
                try {
                    await apiFetch(`/api/admin/users/${btn.dataset.admDel}`, { method: 'DELETE' });
                    toast(L('Utente eliminato', 'User deleted', 'Usuario eliminado'), 'warn');
                    loadAdminUsers(ctx);
                } catch (err) {
                    toast(err.message, 'error');
                }
            });
        });

        list.querySelectorAll('[data-adm-reset]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const pw = prompt(L(
                    `Nuova password temporanea per "${btn.dataset.admName}" (min. 4 caratteri):`,
                    `New temporary password for "${btn.dataset.admName}" (min. 4 characters):`,
                    `Nueva contraseña temporal para "${btn.dataset.admName}" (mín. 4 caracteres):`
                ));
                if (!pw) return;
                try {
                    await apiFetch(`/api/admin/users/${btn.dataset.admReset}/reset-password`, {
                        method: 'POST',
                        body: JSON.stringify({ new_password: pw }),
                    });
                    toast(L('Password resettata', 'Password reset', 'Contraseña restablecida'), 'ok');
                } catch (err) {
                    toast(err.message, 'error');
                }
            });
        });

        list.querySelectorAll('[data-adm-reset-2fa]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const ok = confirm(L(
                    `Disattivare la 2FA (e revocare le sessioni attive) per l'utente "${btn.dataset.admName}"? Usare solo se l'utente ha perso l'app Authenticator e i codici di recupero.`,
                    `Disable 2FA (and revoke active sessions) for user "${btn.dataset.admName}"? Use only if the user lost both their Authenticator app and recovery codes.`,
                    `¿Desactivar la 2FA (y revocar sesiones activas) para "${btn.dataset.admName}"? Usar solo si el usuario perdió su app Authenticator y códigos de recuperación.`
                ));
                if (!ok) return;
                try {
                    await apiFetch(`/api/admin/users/${btn.dataset.admReset2fa}/reset-2fa`, { method: 'POST' });
                    toast(L(`2FA resettata per "${btn.dataset.admName}"`, `2FA reset for "${btn.dataset.admName}"`, `2FA restablecida para "${btn.dataset.admName}"`), 'warn');
                    loadAdminUsers(ctx);
                } catch (err) {
                    toast(err.message, 'error');
                }
            });
        });
    } catch (err) {
        list.innerHTML = `<div class="error-msg">${esc(err.message)}</div>`;
    }
}

async function loadAdminBackups() {
    const list = document.getElementById('admin-backups-list');
    const meta = document.getElementById('adm-backup-meta');
    if (!list) return;
    try {
        const res = await apiFetch('/api/admin/backups');
        const backups = res.backups || [];
        const cfg = res.config || {};

        const dbEl = document.getElementById('adm-kpi-db');
        const bkEl = document.getElementById('adm-kpi-bk');
        const attCount = cfg.attachments_count || 0;
        const attBytes = cfg.attachments_size_bytes || 0;
        const totalBytes = (cfg.db_size_bytes || 0) + attBytes;
        if (dbEl) dbEl.textContent = formatBytes(totalBytes);
        if (bkEl) bkEl.textContent = `DB ${formatBytes(cfg.db_size_bytes)} · 📎 ${attCount} (${formatBytes(attBytes)}) · ${backups.length} SNAP`;

        if (meta) {
            const sched = cfg.interval_hours > 0
                ? L(`AUTO OGNI ${cfg.interval_hours}H · RETENTION ${cfg.retention_days}G`, `AUTO EVERY ${cfg.interval_hours}H · RETENTION ${cfg.retention_days}D`, `AUTO CADA ${cfg.interval_hours}H · RETENCIÓN ${cfg.retention_days}D`)
                : L('AUTO DISATTIVATO', 'AUTO DISABLED', 'AUTO DESACTIVADO');
            meta.textContent = `DB ${formatBytes(cfg.db_size_bytes)} · 📎 ${attCount} (${formatBytes(attBytes)}) · ${sched}`;
        }
        if (backups.length === 0) {
            list.innerHTML = `<div class="empty-state">${L('Nessuno snapshot presente. Clicca "+ CREA SNAPSHOT ORA" per il primo backup.', 'No snapshots yet. Click "+ CREATE SNAPSHOT NOW" to create the first backup.', 'No hay ningún snapshot todavía. Pulsa "+ CREAR SNAPSHOT AHORA" para crear el primer backup.')}</div>`;
            return;
        }
        list.innerHTML = backups.map(b => {
            const badgeCls = b.kind === 'auto' ? 'badge-ok' : b.kind === 'pre_restore' ? 'badge-dim' : 'badge-warn';
            const badgeTxt = b.kind === 'auto' ? 'AUTO' : b.kind === 'pre_restore' ? 'PRE-RESTORE' : 'MANUAL';
            return `
            <div class="admin-user-row">
                <div style="min-width:0;">
                    <div class="mono" style="font-size:11.5px; font-weight:600; word-break:break-all;">${esc(b.name)}</div>
                    <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin-top:3px;">
                        <span class="badge ${badgeCls}">${badgeTxt}</span>
                        <span class="dim-small">${formatBackupTime(b.created_at)}</span>
                        <span class="dim-small">${formatBytes(b.size_bytes)}</span>
                    </div>
                </div>
                <div style="display:flex; gap:6px; flex-shrink:0; flex-wrap:wrap;">
                    <button type="button" class="btn-amber btn-sm" data-bk-restore="${esc(b.name)}">${L('↺ RIPRISTINA', '↺ RESTORE', '↺ RESTAURAR')}</button>
                    <a class="btn-ghost btn-sm" href="/api/admin/backups/${encodeURIComponent(b.name)}/download" download style="text-decoration:none;">↓ DB</a>
                    <button type="button" class="btn-icon danger" data-bk-del="${esc(b.name)}" title="${L('Elimina', 'Delete', 'Eliminar')}">✕</button>
                </div>
            </div>
        `;
        }).join('');

        list.querySelectorAll('[data-bk-restore]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const name = btn.dataset.bkRestore;
                const ok = confirm(L(
                    `Ripristinare il database dallo snapshot "${name}"?\n\nVerrà creato automaticamente uno snapshot di sicurezza (PRE-RESTORE) dei dati attuali prima del ripristino.`,
                    `Restore the database from snapshot "${name}"?\n\nAn automatic safety snapshot (PRE-RESTORE) of current data will be created first.`,
                    `¿Restaurar la base de datos desde el snapshot "${name}"?\n\nSe creará primero un snapshot de seguridad automático (PRE-RESTORE) de los datos actuales.`
                ));
                if (!ok) return;
                btn.disabled = true;
                try {
                    await apiFetch(`/api/admin/backups/${encodeURIComponent(name)}/restore`, { method: 'POST' });
                    toast(L('Database ripristinato! Ricaricamento...', 'Database restored! Reloading...', '¡Base de datos restaurada! Recargando...'), 'ok');
                    setTimeout(() => window.location.reload(), 900);
                } catch (err) {
                    toast(err.message, 'error');
                    btn.disabled = false;
                }
            });
        });

        list.querySelectorAll('[data-bk-del]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const name = btn.dataset.bkDel;
                if (!confirm(L(`Eliminare il backup "${name}"?`, `Delete backup "${name}"?`, `¿Eliminar el backup "${name}"?`))) return;
                try {
                    await apiFetch(`/api/admin/backups/${encodeURIComponent(name)}`, { method: 'DELETE' });
                    toast(L('Backup eliminato', 'Backup deleted', 'Backup eliminado'), 'warn');
                    loadAdminBackups();
                } catch (err) {
                    toast(err.message, 'error');
                }
            });
        });
    } catch (err) {
        list.innerHTML = `<div class="error-msg">${esc(err.message)}</div>`;
    }
}

async function loadAdminModules(ctx) {
    const grid = document.getElementById('admin-modules-grid');
    const badge = document.getElementById('adm-mods-count-badge');
    const tabCnt = document.getElementById('adm-tab-mods-count');
    const allowAllBtn = document.getElementById('adm-mods-enable-all');
    if (!grid) return;

    const catalog = ctx.moduleCatalog?.() || [];
    const renderPolicy = (disabledList) => {
        const disSet = new Set(disabledList || []);
        const allowedCount = catalog.filter(m => !disSet.has(m.id)).length;
        if (badge) badge.textContent = `${allowedCount}/${catalog.length} ${L('CONSENTITI', 'ALLOWED', 'PERMITIDOS')}`;
        if (tabCnt) tabCnt.textContent = `${allowedCount}/${catalog.length}`;
        allowAllBtn?.classList.toggle('hidden', disSet.size === 0);

        grid.innerHTML = catalog.map(m => {
            const allowed = !disSet.has(m.id);
            return `
                <label class="mod-toggle-card ${allowed ? 'is-on' : 'is-off'}">
                    <div class="mod-toggle-icon">${m.icon}</div>
                    <div class="mod-toggle-info">
                        <div class="mod-toggle-head">
                            <span class="mod-toggle-name">${esc(L(m.nameIT, m.nameEN, m.nameES))}</span>
                            <span class="mod-toggle-code mono">${esc(m.code)}</span>
                        </div>
                        <div class="mod-toggle-desc">${esc(L(m.descIT, m.descEN, m.descES))}</div>
                    </div>
                    <span class="avl-switch">
                        <input type="checkbox" data-adm-mod-toggle="${esc(m.id)}" ${allowed ? 'checked' : ''}>
                        <span class="avl-switch-track"></span>
                    </span>
                </label>
            `;
        }).join('');

        grid.querySelectorAll('input[data-adm-mod-toggle]').forEach(cb => {
            cb.addEventListener('change', async () => {
                const modId = cb.dataset.admModToggle;
                const next = new Set(ctx.instanceDisabledModules?.() || []);
                if (cb.checked) next.delete(modId);
                else next.add(modId);
                cb.disabled = true;
                await saveAdminModules(Array.from(next));
            });
        });
    };

    const saveAdminModules = async (nextDisabled) => {
        try {
            const res = await apiFetch('/api/admin/modules', {
                method: 'PUT',
                body: JSON.stringify({ disabled_modules: nextDisabled }),
            });
            const updated = res.disabled_modules || nextDisabled;
            ctx.setInstanceDisabledModules?.(updated);
            renderPolicy(updated);
            loadAdminOrgs(ctx);
            toast(L('Policy moduli istanza aggiornata', 'Instance module policy updated', 'Política de módulos actualizada'), 'ok');
        } catch (err) {
            toast(err.message || L('Errore salvataggio policy moduli', 'Failed to update module policy', 'Error al guardar política de módulos'), 'error');
            renderPolicy(ctx.instanceDisabledModules?.() || []);
        }
    };

    if (allowAllBtn) {
        allowAllBtn.onclick = () => saveAdminModules([]);
    }

    try {
        const res = await apiFetch('/api/admin/modules');
        const list = res.disabled_modules || [];
        ctx.setInstanceDisabledModules?.(list);
        renderPolicy(list);
    } catch (err) {
        grid.innerHTML = `<div class="error-msg">${esc(err.message)}</div>`;
    }
}

async function loadAdminOrgs(ctx) {
    const list = document.getElementById('admin-orgs-list');
    if (!list) return;
    if (ctx.isModuleAllowed && !ctx.isModuleAllowed('orgs')) {
        const oEl = document.getElementById('adm-kpi-orgs');
        const onEl = document.getElementById('adm-kpi-org-notes');
        if (oEl) oEl.textContent = 'OFF';
        if (onEl) onEl.textContent = L('Modulo disabilitato', 'Module disabled', 'Módulo deshabilitado');
        list.innerHTML = `<div class="empty-state">${L('Il modulo Org / Team è attualmente disabilitato a livello istanza. Riattivalo nel tab Moduli Istanza per gestire le organizzazioni.', 'The Org / Team module is currently disabled instance-wide. Re-enable it in the Instance Modules tab to manage organizations.', 'El módulo Org / Team está deshabilitado a nivel de instancia. Reactívalo en la pestaña Módulos Instancia para gestionar organizaciones.')}</div>`;
        return;
    }
    try {
        const res = await apiFetch('/api/orgs');
        const orgs = res.orgs || [];
        const totalNotes = orgs.reduce((s, o) => s + (o.notes_count || 0), 0);
        const totalTools = orgs.reduce((s, o) => s + (o.tools_count || 0), 0);
        const oEl = document.getElementById('adm-kpi-orgs');
        const onEl = document.getElementById('adm-kpi-org-notes');
        if (oEl) oEl.textContent = String(orgs.length);
        if (onEl) onEl.textContent = `${totalNotes} ${L('NOTE', 'NOTES', 'NOTAS')} · ${totalTools} ${L('STRUMENTI', 'TOOLS', 'HERRAMIENTAS')}`;

        if (orgs.length === 0) {
            list.innerHTML = `<div class="empty-state">${L('Nessuna organizzazione creata sul server.', 'No organizations created on server yet.', 'Aún no hay organizaciones creadas en el servidor.')}</div>`;
            return;
        }

        list.innerHTML = orgs.map(o => `
            <div class="admin-user-row">
                <div style="min-width:0;">
                    <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                        ${o.code ? `<span class="badge badge-org">${esc(o.code)}</span>` : ''}
                        <span class="mono" style="font-size:12.5px; font-weight:600;">${esc(o.name)}</span>
                        <span class="badge badge-dim">👥 ${o.member_count}</span>
                        <span class="badge badge-dim">✎ ${o.notes_count}</span>
                        <span class="badge badge-dim">⚒ ${o.tools_count || 0}</span>
                    </div>
                    <div class="dim-small" style="margin-top:2px;">
                        ${o.invite_code ? `${L('INVITO', 'INVITE', 'INVITACIÓN')}: <span class="mono text-warn">${esc(o.invite_code)}</span>` : ''}
                        ${o.description ? ` · ${esc(o.description)}` : ''}
                    </div>
                </div>
                <div style="display:flex; gap:6px; flex-shrink:0;">
                    <button type="button" class="btn-ghost btn-sm" data-adm-org-open="${o.id}">${L('GESTISCI →', 'MANAGE →', 'GESTIONAR →')}</button>
                    <button type="button" class="btn-danger btn-sm" data-adm-org-del="${o.id}" data-adm-org-name="${esc(o.name)}" data-adm-org-notes="${o.notes_count}">${esc(t('btn_delete'))}</button>
                </div>
            </div>
        `).join('');

        list.querySelectorAll('[data-adm-org-open]').forEach(btn => {
            btn.addEventListener('click', () => ctx?.navigate?.('orgs'));
        });
        list.querySelectorAll('[data-adm-org-del]').forEach(btn => {
            btn.addEventListener('click', () => {
                const org = orgs.find(x => x.id === Number(btn.dataset.admOrgDel));
                if (org) openDeleteOrgModal(org, () => loadAdminOrgs(ctx));
            });
        });
    } catch (err) {
        list.innerHTML = `<div class="error-msg">${esc(err.message)}</div>`;
    }
}

async function loadAdminInvites() {
    const list = document.getElementById('admin-invites-list');
    const cnt = document.getElementById('adm-tab-invites-count');
    if (!list) return;
    try {
        const res = await apiFetch('/api/admin/invites');
        const invites = res.invites || [];
        const activeCount = invites.filter(i => i.is_active).length;
        if (cnt) cnt.textContent = String(activeCount);

        if (invites.length === 0) {
            list.innerHTML = `<div class="empty-state">${L('Nessun codice invito generato. Crea il primo codice qui sopra.', 'No invite codes generated yet. Create your first code above.', 'Aún no hay códigos de invitación. Crea el primero arriba.')}</div>`;
            return;
        }

        list.innerHTML = invites.map(inv => {
            const statusBadge = inv.is_active
                ? `<span class="badge" style="color:var(--ok); border-color:rgba(34,211,136,0.45);">${L('ATTIVO', 'ACTIVE', 'ACTIVO')}</span>`
                : (inv.is_expired
                    ? `<span class="badge badge-warn">${L('SCADUTO', 'EXPIRED', 'CADUCADO')}</span>`
                    : `<span class="badge badge-dim">${L('ESAURITO', 'USED UP', 'AGOTADO')}</span>`);
            const usesLbl = inv.max_uses > 0 ? `${inv.used_count} / ${inv.max_uses}` : `${inv.used_count} / ∞`;
            return `
                <div class="admin-user-row">
                    <div style="min-width:0;">
                        <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
                            <span class="mono text-label" style="font-size:13px; font-weight:700; letter-spacing:0.06em;">${esc(inv.code)}</span>
                            ${statusBadge}
                            <span class="badge badge-dim">${L('USI', 'USES', 'USOS')}: ${usesLbl}</span>
                            ${inv.expires_at ? `<span class="badge badge-dim">${L('SCAD.', 'EXP.', 'CAD.')} ${esc(inv.expires_at)}</span>` : ''}
                        </div>
                        <div class="dim-small" style="margin-top:2px;">
                            ${inv.label ? `${esc(inv.label)} · ` : ''}${L('Creato', 'Created', 'Creado')}: ${formatBackupTime(inv.created_at)}
                        </div>
                    </div>
                    <div style="display:flex; gap:6px; flex-wrap:wrap; flex-shrink:0;">
                        <button type="button" class="btn-ghost btn-sm" data-inv-copy="${esc(inv.code)}">${L('COPIA CODICE', 'COPY CODE', 'COPIAR CÓDIGO')}</button>
                        <button type="button" class="btn-amber btn-sm" data-inv-link="${esc(inv.code)}">${L('COPIA LINK', 'COPY LINK', 'COPIAR ENLACE')}</button>
                        <button type="button" class="btn-icon danger" data-inv-del="${inv.id}" title="${L('Revoca', 'Revoke', 'Revocar')}">✕</button>
                    </div>
                </div>
            `;
        }).join('');

        list.querySelectorAll('[data-inv-copy]').forEach(btn => {
            btn.addEventListener('click', async () => {
                try {
                    await navigator.clipboard.writeText(btn.dataset.invCopy);
                    toast(`${L('Codice copiato', 'Code copied', 'Código copiado')}: ${btn.dataset.invCopy}`, 'ok');
                } catch {
                    toast(btn.dataset.invCopy, 'ok');
                }
            });
        });
        list.querySelectorAll('[data-inv-link]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const url = `${window.location.origin}/?invite=${encodeURIComponent(btn.dataset.invLink)}`;
                try {
                    await navigator.clipboard.writeText(url);
                    toast(L('Link invito copiato negli appunti', 'Invite link copied to clipboard', 'Enlace de invitación copiado'), 'ok');
                } catch {
                    toast(url, 'ok');
                }
            });
        });
        list.querySelectorAll('[data-inv-del]').forEach(btn => {
            btn.addEventListener('click', async () => {
                if (!confirm(L('Revocare ed eliminare questo codice invito?', 'Revoke and delete this invite code?', '¿Revocar y eliminar este código de invitación?'))) return;
                try {
                    await apiFetch(`/api/admin/invites/${btn.dataset.invDel}`, { method: 'DELETE' });
                    toast(L('Codice invito revocato', 'Invite code revoked', 'Código de invitación revocado'), 'warn');
                    loadAdminInvites();
                } catch (err) {
                    toast(err.message, 'error');
                }
            });
        });
    } catch (err) {
        list.innerHTML = `<div class="error-msg">${esc(err.message)}</div>`;
    }
}
