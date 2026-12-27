import { apiFetch, downloadFile, esc, toast, openModal, closeModal } from '../api.js';
import { t, L, getLang } from '../i18n.js';
import { openDeleteOrgModal } from './orgs.js?v=__APP_VERSION__';

const state = {
    activeTab: 'users', // 'users' | 'invites' | 'modules' | 'backups' | 'orgs' | 'audit'
    cloudConfigured: false,
    cloudHasPassphrase: false,
    auditES: null,
    auditConnected: false,
    auditPaused: false,
    auditSeverity: 'ALL',
    auditCategory: 'ALL',
    auditQuery: '',
    auditEntries: [],
    auditQueued: [],
    auditHasMore: false,
    auditLoadingMore: false,
    auditStats: { total: 0, warn_count: 0, crit_count: 0, retention_days: 30, max_rows: 5000 },
    auditSearchTimer: null,
    adminNotifyHasSecret: false,
};

export function destroyAdmin() {
    closeAuditStream();
    if (state.auditSearchTimer) {
        clearTimeout(state.auditSearchTimer);
        state.auditSearchTimer = null;
    }
}

export async function renderAdmin(root, ctx, params = {}) {
    destroyAdmin();
    const user = ctx?.user || {};
    if (!user.is_admin) {
        root.innerHTML = `<div class="empty-state text-crit">${L('Accesso riservato agli amministratori.', 'Administrator access required.', 'Acceso reservado a administradores.')}</div>`;
        ctx?.navigate?.('hub');
        return;
    }

    if (params && ['users', 'invites', 'modules', 'backups', 'orgs', 'audit'].includes(params.tab)) {
        state.activeTab = params.tab;
    }

    const regMode = (ctx?.registrationMode?.() || 'closed').toUpperCase();
    const regBadgeCls = regMode === 'CLOSED' ? 'badge-dim' : (regMode === 'OPEN' ? 'badge-warn' : '');

    root.innerHTML = `
        <div class="header-bar">
            <div>
                <div class="header-title">ADMIN CONSOLE</div>
                <div class="header-sub">${L(
                    'GESTIONE UTENTI & INVITI · BACKUP & RIPRISTINO SQLITE · ORGANIZZAZIONI · SECURITY AUDIT LIVE',
                    'USERS & INVITES · SQLITE BACKUP & RESTORE · ORGANIZATIONS · LIVE SECURITY AUDIT',
                    'USUARIOS E INVITACIONES · BACKUP Y RESTAURACIÓN SQLITE · ORGANIZACIONES · AUDITORÍA EN VIVO'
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
            <button type="button" class="subtab-btn" data-adm-tab="audit">
                <span>▸ ${L('SECURITY & AUDIT', 'SECURITY & AUDIT', 'SEGURIDAD Y AUDITORÍA')}</span>
                <span class="subtab-count hidden" id="adm-tab-audit-badge" style="color:var(--crit); border-color:rgba(255,77,61,0.55);">0</span>
            </button>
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
                    <input type="file" id="adm-backup-file-input" accept=".zip,.enc,.db,.sqlite,.sqlite3" style="display:none;">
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

            <!-- CLOUD BACKUP (S3 / R2 / B2 / GARAGE / MINIO) -->
            <div class="panel" style="margin-top:14px;" id="adm-cloud-panel">
                <div class="panel-header" style="flex-wrap:wrap; gap:8px;">
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        <span class="panel-label text-warn" style="margin:0;">☁ ${L('CLOUD BACKUP AUTOMATICO (S3 / R2 / B2 / GARAGE / MINIO)', 'AUTOMATIC CLOUD BACKUP (S3 / R2 / B2 / GARAGE / MINIO)', 'BACKUP AUTOMÁTICO EN LA NUBE (S3 / R2 / B2 / GARAGE / MINIO)')}</span>
                        <span class="badge badge-dim" id="adm-cloud-badge">${L('DISATTIVO', 'DISABLED', 'DESACTIVADO')}</span>
                    </div>
                    <div class="cloud-presets-row">
                        <span class="dim-small">${L('PRESET:', 'PRESET:', 'PRESET:')}</span>
                        <button type="button" class="btn-ghost btn-sm" data-cl-preset="r2">Cloudflare R2</button>
                        <button type="button" class="btn-ghost btn-sm" data-cl-preset="b2">Backblaze B2</button>
                        <button type="button" class="btn-ghost btn-sm" data-cl-preset="s3">Hetzner / S3</button>
                        <button type="button" class="btn-ghost btn-sm" data-cl-preset="garage">Garage</button>
                        <button type="button" class="btn-ghost btn-sm" data-cl-preset="minio">MinIO</button>
                    </div>
                </div>

                <div id="adm-cloud-status-bar"></div>

                <form id="adm-cloud-form" autocomplete="off">
                    <label class="check-row" style="margin-bottom:12px;">
                        <input type="checkbox" id="adm-cl-enabled">
                        <span><strong>${L('Abilita upload automatico su Cloud S3', 'Enable scheduled automatic S3 Cloud backups', 'Activar copias automáticas programadas en S3')}</strong></span>
                    </label>

                    <div class="form-grid-3">
                        <div class="field-group">
                            <label class="field-label" for="adm-cl-endpoint">ENDPOINT URL *</label>
                            <input type="text" id="adm-cl-endpoint" class="field-input" placeholder="https://<account>.r2.cloudflarestorage.com">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="adm-cl-bucket">BUCKET *</label>
                            <input type="text" id="adm-cl-bucket" class="field-input" placeholder="avledger-backups">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="adm-cl-region">REGION</label>
                            <input type="text" id="adm-cl-region" class="field-input" value="auto" placeholder="auto">
                        </div>
                    </div>

                    <div class="form-grid-3" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="adm-cl-ak">ACCESS KEY ID *</label>
                            <input type="text" id="adm-cl-ak" class="field-input" placeholder="Access Key ID" autocomplete="off">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="adm-cl-sk">SECRET ACCESS KEY *</label>
                            <input type="password" id="adm-cl-sk" class="field-input" placeholder="Secret Access Key" autocomplete="new-password">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="adm-cl-prefix">${L('PREFISSO CARTELLA', 'FOLDER PREFIX', 'PREFIJO DE CARPETA')}</label>
                            <input type="text" id="adm-cl-prefix" class="field-input" value="avledger/" placeholder="avledger/">
                        </div>
                    </div>

                    <div class="form-grid-3" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="adm-cl-interval">${L('INTERVALLO (ORE)', 'INTERVAL (HOURS)', 'INTERVALO (HORAS)')}</label>
                            <input type="number" id="adm-cl-interval" class="field-input" min="1" max="720" value="24">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="adm-cl-retain">${L('MANTIENI ULTIMI N BACKUP', 'KEEP LAST N BACKUPS', 'CONSERVAR ÚLTIMOS N BACKUPS')}</label>
                            <input type="number" id="adm-cl-retain" class="field-input" min="1" max="365" value="14">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="adm-cl-pass">${L('CIFRATURA AES-256 (PASSPHRASE OPZ.)', 'AES-256 ENCRYPTION (OPT. PASSPHRASE)', 'CIFRADO AES-256 (PASSPHRASE OPC.)')}</label>
                            <input type="password" id="adm-cl-pass" class="field-input" placeholder="${L('Opzionale — lascia vuoto per .zip', 'Optional — leave blank for plain .zip', 'Opcional — dejar vacío para .zip')}" autocomplete="new-password">
                        </div>
                    </div>

                    <div id="adm-cl-clear-sk-wrap" class="hidden" style="margin-top:8px;">
                        <label class="check-row" style="font-size:11px; color:var(--warn);">
                            <input type="checkbox" id="adm-cl-clear-sk">
                            <span>${L('Rimuovi Secret Access Key salvata (scollega bucket S3)', 'Remove saved Secret Access Key (disconnect S3 bucket)', 'Eliminar Secret Access Key guardada (desconectar bucket S3)')}</span>
                        </label>
                    </div>
                    <div id="adm-cl-clear-pass-wrap" class="hidden" style="margin-top:6px;">
                        <label class="check-row" style="font-size:11px; color:var(--warn);">
                            <input type="checkbox" id="adm-cl-clear-pass">
                            <span>${L('Rimuovi passphrase salvata (disattiva cifratura sui prossimi backup)', 'Remove saved passphrase (disable encryption for future backups)', 'Eliminar passphrase guardada (desactivar cifrado en próximos backups)')}</span>
                        </label>
                    </div>

                    <div class="dim-small" style="margin-top:10px; line-height:1.5;">
                        ${L(
                            'Carica il <strong>Backup Completo (.zip o .zip.enc)</strong> con DB + tutti gli allegati. Le chiavi S3 e la passphrase non vengono mai salvate dentro gli archivi esportati. Se attivi la cifratura AES-256, conserva la passphrase in un luogo sicuro.',
                            'Uploads the <strong>Full Backup (.zip or .zip.enc)</strong> with DB + all attachments. S3 keys and passphrases are never stored inside exported archives. If AES-256 encryption is enabled, keep your passphrase in a safe place.',
                            'Sube el <strong>Backup Completo (.zip o .zip.enc)</strong> con BD + todos los adjuntos. Las claves S3 y la passphrase nunca se guardan dentro de los archivos exportados. Si activas el cifrado AES-256, guarda la passphrase en un lugar seguro.'
                        )}
                    </div>

                    <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:12px;">
                        <button type="button" class="btn-ghost btn-sm" id="adm-cl-test-btn">⚡ ${L('TEST CONNESSIONE', 'TEST CONNECTION', 'PROBAR CONEXIÓN')}</button>
                        <button type="submit" class="btn-primary btn-sm" id="adm-cl-save-btn">💾 ${L('SALVA CONFIGURAZIONE', 'SAVE SETTINGS', 'GUARDAR CONFIGURACIÓN')}</button>
                        <button type="button" class="btn-amber btn-sm" id="adm-cl-run-btn" disabled>☁ ${L('BACKUP SU CLOUD ORA', 'BACKUP TO CLOUD NOW', 'SUBIR BACKUP AHORA')}</button>
                    </div>
                </form>

                <div id="adm-cloud-list-wrap" style="margin-top:16px; padding-top:14px; border-top:1px solid var(--line);">
                    <div class="panel-header" style="margin-bottom:8px;">
                        <span class="panel-label" style="margin:0;">${L('ARCHIVI PRESENTI NEL BUCKET S3', 'BACKUPS STORED IN S3 BUCKET', 'ARCHIVOS EN EL BUCKET S3')}</span>
                        <button type="button" class="btn-ghost btn-sm" id="adm-cl-refresh-btn">↻ ${L('AGGIORNA', 'REFRESH', 'ACTUALIZAR')}</button>
                    </div>
                    <div id="adm-cloud-list"></div>
                </div>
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

        <!-- TAB 4: SECURITY & AUDIT LIVE CONSOLE -->
        <div id="adm-pane-audit" class="hidden">
            <div class="panel">
                <div class="panel-header audit-head-row">
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        <span class="panel-label text-label" style="margin:0;">▸ ${L('CONSOLE LIVE · SECURITY & AUDIT LOG', 'LIVE CONSOLE · SECURITY & AUDIT LOG', 'CONSOLA EN VIVO · SEGURIDAD Y AUDITORÍA')}</span>
                        <span class="audit-live-pill" id="adm-audit-live-pill">● ${L('DISCONNESSO', 'OFFLINE', 'DESCONECTADO')}</span>
                    </div>
                    <div class="audit-head-actions">
                        <button type="button" class="btn-ghost btn-sm" id="adm-audit-pause-btn">⏸ ${L('PAUSA', 'PAUSE', 'PAUSA')}</button>
                        <button type="button" class="btn-ghost btn-sm" id="adm-audit-refresh-btn">↻ ${L('AGGIORNA', 'REFRESH', 'ACTUALIZAR')}</button>
                        <button type="button" class="btn-primary btn-sm" id="adm-audit-export-btn">↓ CSV</button>
                        <button type="button" class="btn-ghost btn-sm" id="adm-audit-prune-btn" title="${L('Elimina log più vecchi di 7 giorni', 'Delete logs older than 7 days', 'Eliminar registros con más de 7 días')}">${L('PULISCI >7G', 'PRUNE >7D', 'LIMPIAR >7D')}</button>
                        <button type="button" class="btn-danger btn-sm" id="adm-audit-clear-btn">${L('SVUOTA', 'CLEAR', 'VACIAR')}</button>
                    </div>
                </div>

                <div class="audit-stats-strip" id="adm-audit-stats-strip"></div>

                <div class="audit-filters-bar">
                    <div class="audit-sev-pills" role="group" aria-label="${L('Filtro severità', 'Severity filter', 'Filtro de severidad')}">
                        <button type="button" class="audit-sev-btn active" data-audit-sev="ALL">${L('TUTTI', 'ALL', 'TODOS')}</button>
                        <button type="button" class="audit-sev-btn is-info" data-audit-sev="INFO">INFO</button>
                        <button type="button" class="audit-sev-btn is-warn" data-audit-sev="WARN">WARN</button>
                        <button type="button" class="audit-sev-btn is-crit" data-audit-sev="CRIT">CRIT</button>
                    </div>
                    <select id="adm-audit-cat" class="field-input audit-cat-select" aria-label="${L('Categoria', 'Category', 'Categoría')}">
                        <option value="ALL">${L('Tutte le categorie', 'All categories', 'Todas las categorías')}</option>
                        <option value="AUTH">AUTH</option>
                        <option value="USER">USER</option>
                        <option value="BACKUP">BACKUP</option>
                        <option value="ADMIN">ADMIN</option>
                        <option value="SYSTEM">SYSTEM</option>
                    </select>
                    <input type="search" id="adm-audit-search" class="field-input audit-search-input" placeholder="${L('Filtra azione, utente, IP, dettaglio…', 'Filter action, user, IP, detail…', 'Filtrar acción, usuario, IP, detalle…')}" autocomplete="off">
                </div>

                <button type="button" class="audit-queued-banner hidden" id="adm-audit-queued-btn"></button>

                <div class="audit-console-wrap">
                    <div class="audit-console" id="adm-audit-console" role="log" aria-live="polite" tabindex="0"></div>
                    <button type="button" class="audit-top-btn hidden" id="adm-audit-top-btn">↑ ${L('TORNA IN CIMA', 'BACK TO TOP', 'VOLVER ARRIBA')}</button>
                </div>

                <div class="dim-small" style="margin-top:10px; line-height:1.5;">
                    ${L(
                        'Traccia solo eventi di sicurezza, amministrazione, backup e anomalie HTTP 5xx (mai password, chiavi S3 o contenuti privati). Gli IP dell\'account pubblico demo vengono oscurati automaticamente; conservazione massima 30 giorni (GDPR Art. 6(1)(f)).',
                        'Tracks security, administration, backup, and HTTP 5xx events only (never passwords, S3 keys, or private operational records). Public demo visitor IPs are automatically masked; auto-pruned after 30 days (GDPR Art. 6(1)(f)).',
                        'Registra solo eventos de seguridad, administración, backups y errores HTTP 5xx (nunca contraseñas, claves S3 ni datos operativos privados). Las IP de la cuenta demo pública se ocultan automáticamente; retención máxima de 30 días (RGPD Art. 6(1)(f)).'
                    )}
                </div>
            </div>

            <!-- ADMIN PUSH ALERTS (REAL-TIME CRIT / PENDING / BACKUP) -->
            <div class="panel" style="margin-top:14px;" id="adm-notify-panel">
                <div class="panel-header" style="flex-wrap:wrap; gap:8px;">
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        <span class="panel-label text-warn" style="margin:0;">${L('ALERT PUSH ADMIN IN TEMPO REALE (NTFY · GOTIFY · TELEGRAM · DISCORD · WEBHOOK)', 'REAL-TIME ADMIN PUSH ALERTS (NTFY · GOTIFY · TELEGRAM · DISCORD · WEBHOOK)', 'ALERTAS PUSH ADMIN EN TIEMPO REAL (NTFY · GOTIFY · TELEGRAM · DISCORD · WEBHOOK)')}</span>
                        <span class="badge badge-dim" id="adm-ntf-badge">${L('DISATTIVO', 'DISABLED', 'DESACTIVADO')}</span>
                    </div>
                    <span class="dim-small mono">CRIT · PENDING · S3</span>
                </div>

                <div id="adm-ntf-status"></div>

                <form id="adm-ntf-form" autocomplete="off">
                    <label class="check-row" style="margin-bottom:10px;">
                        <input type="checkbox" id="adm-ntf-enabled">
                        <span><strong>${L('Abilita notifiche push di sistema per l\'amministratore', 'Enable real-time system & security push alerts for admin', 'Activar alertas push de sistema y seguridad para el administrador')}</strong></span>
                    </label>

                    <div class="form-grid-3">
                        <div class="field-group">
                            <label class="field-label" for="adm-ntf-provider">PROVIDER</label>
                            <select id="adm-ntf-provider" class="field-select">
                                <option value="ntfy">ntfy (ntfy.sh / Self-Hosted)</option>
                                <option value="gotify">Gotify (Self-Hosted)</option>
                                <option value="telegram">Telegram Bot</option>
                                <option value="discord">Discord Webhook</option>
                                <option value="webhook">Generic JSON Webhook</option>
                            </select>
                        </div>
                        <div class="field-group" id="adm-ntf-ep-wrap">
                            <label class="field-label" for="adm-ntf-endpoint" id="adm-ntf-ep-lbl">NTFY TOPIC URL *</label>
                            <input type="text" id="adm-ntf-endpoint" class="field-input" placeholder="http://ntfy/avledger-admin">
                        </div>
                        <div class="field-group hidden" id="adm-ntf-tg-wrap">
                            <label class="field-label" for="adm-ntf-target">TELEGRAM CHAT ID *</label>
                            <input type="text" id="adm-ntf-target" class="field-input" placeholder="123456789">
                        </div>
                        <div class="field-group" id="adm-ntf-sec-wrap">
                            <label class="field-label" for="adm-ntf-secret" id="adm-ntf-sec-lbl">${L('BEARER TOKEN (OPZ.)', 'BEARER TOKEN (OPT.)', 'BEARER TOKEN (OPC.)')}</label>
                            <input type="password" id="adm-ntf-secret" class="field-input" placeholder="Token" autocomplete="new-password">
                        </div>
                    </div>

                    <div id="adm-ntf-clear-sec-wrap" class="hidden" style="margin-top:6px;">
                        <label class="check-row" style="font-size:11px; color:var(--warn);">
                            <input type="checkbox" id="adm-ntf-clear-sec">
                            <span>${L('Rimuovi token salvato', 'Remove saved token', 'Eliminar token guardado')}</span>
                        </label>
                    </div>

                    <div style="display:flex; flex-wrap:wrap; gap:14px; margin-top:10px;">
                        <label class="check-row">
                            <input type="checkbox" id="adm-ntf-crit" checked>
                            <span>${L('Eventi CRIT (rate-limit, S3 falliti, errori HTTP 5xx)', 'CRIT events (rate-limits, failed S3 backups, HTTP 5xx)', 'Eventos CRIT (rate-limit, backups S3 fallidos, HTTP 5xx)')}</span>
                        </label>
                        <label class="check-row">
                            <input type="checkbox" id="adm-ntf-pending" checked>
                            <span>${L('Nuovi utenti in attesa approvazione (PENDING)', 'New user registration pending approval', 'Nuevos usuarios pendientes de aprobación')}</span>
                        </label>
                        <label class="check-row">
                            <input type="checkbox" id="adm-ntf-backup-ok">
                            <span>${L('Conferma upload backup S3 riusciti', 'Notify on successful S3 cloud uploads', 'Confirmar subidas correctas de backup S3')}</span>
                        </label>
                    </div>

                    <div class="dim-small" style="margin-top:8px; line-height:1.45;">
                        ${L(
                            'Gli alert admin supportano sia HTTPS pubblico sia server self-hosted in rete locale/Docker/Tailscale (es. http://ntfy/topic o http://gotify:80). I token non vengono mai esportati nei backup.',
                            'Admin alerts support both public HTTPS and local Docker/LAN/Tailscale servers (e.g. http://ntfy/topic or http://gotify:80). Tokens are automatically wiped from exported backups.',
                            'Las alertas de admin admiten HTTPS público y servidores self-hosted en red local/Docker/Tailscale (ej. http://ntfy/topic o http://gotify:80). Los tokens nunca se exportan en los backups.'
                        )}
                    </div>

                    <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:12px;">
                        <button type="button" class="btn-ghost btn-sm" id="adm-ntf-test-btn">⚡ ${L('INVIA TEST', 'SEND TEST', 'ENVIAR PRUEBA')}</button>
                        <button type="submit" class="btn-primary btn-sm" id="adm-ntf-save-btn">💾 ${L('SALVA CONFIGURAZIONE', 'SAVE SETTINGS', 'GUARDAR CONFIGURACIÓN')}</button>
                    </div>
                </form>
            </div>
        </div>
    `;

    applyTab();
    bindEvents(ctx);
    await Promise.all([loadAdminUsers(ctx), loadAdminInvites(), loadAdminModules(ctx), loadAdminBackups(), loadAdminCloudBackup(), loadAdminOrgs(ctx), loadAdminAudit(), loadAdminNotifyConfig()]);
}

function applyTab() {
    document.querySelectorAll('[data-adm-tab]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.admTab === state.activeTab);
    });
    ['users', 'invites', 'modules', 'backups', 'orgs', 'audit'].forEach(id => {
        document.getElementById(`adm-pane-${id}`)?.classList.toggle('hidden', id !== state.activeTab);
    });
    if (state.activeTab === 'audit') {
        openAuditStream();
    } else {
        closeAuditStream();
    }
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
        const lowName = file.name.toLowerCase();
        const isEnc = lowName.endsWith('.enc');
        const isZip = lowName.endsWith('.zip') || isEnc;
        const runUpload = async (passphrase = '') => {
            const btn = document.getElementById('adm-backup-upload-btn');
            if (btn) btn.disabled = true;
            try {
                const fd = new FormData();
                if (passphrase) fd.append('passphrase', passphrase);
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
        };

        if (isEnc) {
            openDecryptRestoreModal(file.name, state.cloudHasPassphrase, (pass) => runUpload(pass));
            return;
        }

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
        await runUpload('');
    });

    bindCloudBackupEvents();
    bindAuditConsoleEvents();
    bindAdminNotifyEvents();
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
            list.innerHTML = `<div class="empty-state">${L('Nessuno snapshot presente. Clicca "+ CREA SNAPSHOT DB" per il primo backup.', 'No snapshots yet. Click "+ CREATE DB SNAPSHOT" to create the first backup.', 'No hay ningún snapshot todavía. Pulsa "+ CREAR SNAPSHOT BD" para crear el primer backup.')}</div>`;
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

function openDecryptRestoreModal(filename, hasSavedPassphrase, onConfirm) {
    openModal(`
        <div class="modal-card modal-sm">
            <div class="modal-header">
                <span class="panel-label text-warn" style="margin:0;">🔒 ${L('RIPRISTINA BACKUP CIFRATO', 'RESTORE ENCRYPTED BACKUP', 'RESTAURAR BACKUP CIFRADO')}</span>
                <button type="button" class="btn-icon" id="dec-modal-close">✕</button>
            </div>
            <form id="dec-restore-form">
                <div class="modal-body">
                    <div class="dim-small" style="margin-bottom:10px; line-height:1.5;">
                        ${L(
                            `Stai per ripristinare l'intera istanza (DB + allegati) dal backup cifrato <strong class="mono">${esc(filename)}</strong>. Verrà creato automaticamente uno snapshot DB di sicurezza prima di sovrascrivere i dati.`,
                            `You are about to restore the full instance (DB + attachments) from encrypted backup <strong class="mono">${esc(filename)}</strong>. An automatic pre-restore DB safety snapshot will be created first.`,
                            `Vas a restaurar toda la instancia (BD + adjuntos) desde el backup cifrado <strong class="mono">${esc(filename)}</strong>. Se creará automáticamente un snapshot de seguridad previo.`
                        )}
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="dec-pass-input">${L('PASSPHRASE DI DECIFRATURA', 'DECRYPTION PASSPHRASE', 'PASSPHRASE DE DESCIFRADO')}</label>
                        <input type="password" id="dec-pass-input" class="field-input" ${hasSavedPassphrase ? '' : 'required'}
                               placeholder="${hasSavedPassphrase ? L('Lascia vuoto per usare la passphrase salvata', 'Leave blank to use saved passphrase', 'Dejar vacío para usar la passphrase guardada') : L('Inserisci la passphrase AES-256', 'Enter AES-256 passphrase', 'Introduce la passphrase AES-256')}" autocomplete="off">
                    </div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-ghost" id="dec-modal-cancel">${esc(t('btn_cancel'))}</button>
                    <button type="submit" class="btn-amber">↺ ${L('DECIFRA E RIPRISTINA', 'DECRYPT & RESTORE', 'DESCIFRAR Y RESTAURAR')}</button>
                </div>
            </form>
        </div>
    `);
    document.getElementById('dec-modal-close')?.addEventListener('click', closeModal);
    document.getElementById('dec-modal-cancel')?.addEventListener('click', closeModal);
    document.getElementById('dec-pass-input')?.focus();
    document.getElementById('dec-restore-form')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const pass = document.getElementById('dec-pass-input')?.value || '';
        closeModal();
        onConfirm(pass);
    });
}

function readCloudFormPayload() {
    return {
        enabled: Boolean(document.getElementById('adm-cl-enabled')?.checked),
        endpoint: (document.getElementById('adm-cl-endpoint')?.value || '').trim(),
        bucket: (document.getElementById('adm-cl-bucket')?.value || '').trim(),
        region: (document.getElementById('adm-cl-region')?.value || '').trim() || 'auto',
        access_key: (document.getElementById('adm-cl-ak')?.value || '').trim(),
        secret_key: (document.getElementById('adm-cl-sk')?.value || '').trim(),
        clear_secret_key: Boolean(document.getElementById('adm-cl-clear-sk')?.checked),
        prefix: (document.getElementById('adm-cl-prefix')?.value || '').trim(),
        interval_hours: parseInt(document.getElementById('adm-cl-interval')?.value, 10) || 24,
        retention_count: parseInt(document.getElementById('adm-cl-retain')?.value, 10) || 14,
        encryption_passphrase: document.getElementById('adm-cl-pass')?.value || '',
        clear_passphrase: Boolean(document.getElementById('adm-cl-clear-pass')?.checked),
    };
}

function bindCloudBackupEvents() {
    const presets = {
        r2: { endpointPh: 'https://<ACCOUNT_ID>.r2.cloudflarestorage.com', region: 'auto' },
        b2: { endpointPh: 'https://s3.eu-central-003.backblazeb2.com', region: 'eu-central-003' },
        s3: { endpointPh: 'https://fsn1.your-objectstorage.com', region: 'fsn1' },
        garage: { endpointPh: 'http://garage:3900', region: 'garage' },
        minio: { endpointPh: 'http://minio:9000', region: 'us-east-1' },
    };

    document.querySelectorAll('[data-cl-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
            const p = presets[btn.dataset.clPreset];
            if (!p) return;
            const epEl = document.getElementById('adm-cl-endpoint');
            const regEl = document.getElementById('adm-cl-region');
            if (epEl) {
                epEl.placeholder = p.endpointPh;
                epEl.focus();
            }
            if (regEl) regEl.value = p.region;
            toast(`${L('Preset selezionato', 'Preset applied', 'Preset aplicado')}: ${btn.textContent}`, 'info');
        });
    });

    document.getElementById('adm-cl-test-btn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        if (btn) btn.disabled = true;
        try {
            await apiFetch('/api/admin/backups/cloud/test', {
                method: 'POST',
                body: JSON.stringify(readCloudFormPayload()),
            });
            toast(L('✓ Connessione al bucket S3 riuscita!', '✓ S3 bucket connection succeeded!', '✓ ¡Conexión al bucket S3 correcta!'), 'ok');
        } catch (err) {
            toast(err.message, 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    document.getElementById('adm-cloud-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const btn = document.getElementById('adm-cl-save-btn');
        if (btn) btn.disabled = true;
        try {
            const res = await apiFetch('/api/admin/backups/cloud', {
                method: 'PUT',
                body: JSON.stringify(readCloudFormPayload()),
            });
            applyCloudConfigToUI(res.config, res.status);
            toast(L('Configurazione Cloud Backup salvata', 'Cloud Backup settings saved', 'Configuración de Cloud Backup guardada'), 'ok');
            if (res.config?.configured) {
                await loadAdminCloudList();
            } else {
                renderCloudListEmpty(false);
            }
        } catch (err) {
            toast(err.message, 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    document.getElementById('adm-cl-run-btn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        if (btn) btn.disabled = true;
        toast(L('Generazione e upload backup completo su S3 in corso…', 'Building and uploading full backup to S3…', 'Generando y subiendo backup completo a S3…'), 'info');
        try {
            const res = await apiFetch('/api/admin/backups/cloud/run', { method: 'POST' });
            toast(L(
                `☁ Backup caricato su S3 (${formatBytes(res.size_bytes)}${res.encrypted ? ' · AES-256' : ''})`,
                `☁ Backup uploaded to S3 (${formatBytes(res.size_bytes)}${res.encrypted ? ' · AES-256' : ''})`,
                `☁ Backup subido a S3 (${formatBytes(res.size_bytes)}${res.encrypted ? ' · AES-256' : ''})`
            ), 'ok');
            await loadAdminCloudBackup();
        } catch (err) {
            toast(err.message, 'error');
            await loadAdminCloudBackup();
        } finally {
            if (btn) btn.disabled = !state.cloudConfigured;
        }
    });

    document.getElementById('adm-cl-refresh-btn')?.addEventListener('click', () => {
        loadAdminCloudList();
    });
}

function applyCloudConfigToUI(cfg = {}, st = {}) {
    state.cloudConfigured = Boolean(cfg.configured);
    state.cloudHasPassphrase = Boolean(cfg.has_passphrase);

    const setVal = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.value = v ?? '';
    };
    const enEl = document.getElementById('adm-cl-enabled');
    if (enEl) enEl.checked = Boolean(cfg.enabled);
    setVal('adm-cl-endpoint', cfg.endpoint || '');
    setVal('adm-cl-bucket', cfg.bucket || '');
    setVal('adm-cl-region', cfg.region || 'auto');
    setVal('adm-cl-ak', cfg.access_key || '');
    setVal('adm-cl-prefix', typeof cfg.prefix === 'string' ? cfg.prefix : 'avledger/');
    setVal('adm-cl-interval', cfg.interval_hours || 24);
    setVal('adm-cl-retain', cfg.retention_count || 14);

    const skEl = document.getElementById('adm-cl-sk');
    if (skEl) {
        skEl.value = '';
        skEl.placeholder = cfg.has_secret_key
            ? L('•••••••• (salvata — lascia vuoto per mantenere)', '•••••••• (saved — leave blank to keep)', '•••••••• (guardada — dejar vacío para mantener)')
            : 'Secret Access Key';
    }
    const clearSkWrap = document.getElementById('adm-cl-clear-sk-wrap');
    const clearSkCb = document.getElementById('adm-cl-clear-sk');
    if (clearSkWrap) clearSkWrap.classList.toggle('hidden', !cfg.has_secret_key);
    if (clearSkCb) clearSkCb.checked = false;
    const passEl = document.getElementById('adm-cl-pass');
    if (passEl) {
        passEl.value = '';
        passEl.placeholder = cfg.has_passphrase
            ? L('🔒 Cifratura attiva — lascia vuoto per mantenere', '🔒 Encryption active — leave blank to keep', '🔒 Cifrado activo — dejar vacío para mantener')
            : L('Opzionale — lascia vuoto per .zip', 'Optional — leave blank for plain .zip', 'Opcional — dejar vacío para .zip');
    }
    const clearPassWrap = document.getElementById('adm-cl-clear-pass-wrap');
    const clearPassCb = document.getElementById('adm-cl-clear-pass');
    if (clearPassWrap) clearPassWrap.classList.toggle('hidden', !cfg.has_passphrase);
    if (clearPassCb) clearPassCb.checked = false;

    const runBtn = document.getElementById('adm-cl-run-btn');
    if (runBtn) runBtn.disabled = !cfg.configured;

    const badge = document.getElementById('adm-cloud-badge');
    if (badge) {
        if (cfg.enabled && cfg.configured) {
            badge.className = 'badge badge-ok';
            badge.textContent = `● ${L('ATTIVO', 'ENABLED', 'ACTIVO')}${cfg.has_passphrase ? ' · 🔒 AES-256' : ''}`;
        } else if (cfg.configured) {
            badge.className = 'badge badge-warn';
            badge.textContent = L('MANUALE (AUTO SPENTO)', 'MANUAL ONLY', 'SOLO MANUAL');
        } else {
            badge.className = 'badge badge-dim';
            badge.textContent = L('DISATTIVO', 'DISABLED', 'DESACTIVADO');
        }
    }

    const bar = document.getElementById('adm-cloud-status-bar');
    if (bar) {
        if (st.last_error) {
            bar.innerHTML = `
                <div class="cloud-status-box is-err">
                    <span class="mono text-crit" style="font-size:10.5px; font-weight:700;">✕ ${L('ULTIMO ERRORE', 'LAST ERROR', 'ÚLTIMO ERROR')}${st.last_run_at ? ` (${formatBackupTime(st.last_run_at)})` : ''}:</span>
                    <span class="dim-small">${esc(st.last_error)}</span>
                </div>
            `;
        } else if (st.last_success_at) {
            bar.innerHTML = `
                <div class="cloud-status-box is-ok">
                    <span class="mono text-ok" style="font-size:10.5px; font-weight:700;">✓ ${L('ULTIMO BACKUP CLOUD', 'LAST CLOUD BACKUP', 'ÚLTIMO BACKUP EN LA NUBE')}: ${formatBackupTime(st.last_success_at)}</span>
                    <span class="dim-small">${formatBytes(st.last_size_bytes || 0)}${st.last_encrypted ? ' · 🔒 AES-256' : ''} · <span class="mono">${esc(st.last_key || '')}</span></span>
                </div>
            `;
        } else {
            bar.innerHTML = '';
        }
    }
}

function renderCloudListEmpty(configured) {
    const el = document.getElementById('adm-cloud-list');
    if (!el) return;
    el.innerHTML = `<div class="empty-state">${configured
        ? L('Nessun backup AVLedger ancora presente nel bucket S3. Clicca "☁ BACKUP SU CLOUD ORA" per il primo upload.', 'No AVLedger backups in the S3 bucket yet. Click "☁ BACKUP TO CLOUD NOW" for the first upload.', 'Aún no hay backups de AVLedger en el bucket S3. Pulsa "☁ SUBIR BACKUP AHORA" para el primero.')
        : L('Configura endpoint, bucket e chiavi S3 qui sopra per visualizzare e ripristinare i backup remoti.', 'Configure S3 endpoint, bucket and keys above to browse and restore remote backups.', 'Configura endpoint, bucket y claves S3 arriba para ver y restaurar backups remotos.')
    }</div>`;
}

async function loadAdminCloudBackup() {
    try {
        const res = await apiFetch('/api/admin/backups/cloud');
        applyCloudConfigToUI(res.config || {}, res.status || {});
        if (res.config?.configured) {
            await loadAdminCloudList();
        } else {
            renderCloudListEmpty(false);
        }
    } catch (err) {
        const el = document.getElementById('adm-cloud-list');
        if (el) el.innerHTML = `<div class="error-msg">${esc(err.message)}</div>`;
    }
}

async function loadAdminCloudList() {
    const el = document.getElementById('adm-cloud-list');
    if (!el) return;
    if (!state.cloudConfigured) {
        renderCloudListEmpty(false);
        return;
    }
    el.innerHTML = `<div class="dim-small mono" style="padding:8px 0;">${L('Caricamento archivi dal bucket S3…', 'Loading archives from S3 bucket…', 'Cargando archivos del bucket S3…')}</div>`;
    try {
        const res = await apiFetch('/api/admin/backups/cloud/list');
        const objs = res.objects || [];
        if (objs.length === 0) {
            renderCloudListEmpty(true);
            return;
        }
        el.innerHTML = objs.map(o => `
            <div class="admin-user-row">
                <div style="min-width:0;">
                    <div class="mono" style="font-size:11.5px; font-weight:600; word-break:break-all;">${esc(o.name)}</div>
                    <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin-top:3px;">
                        <span class="badge ${o.encrypted ? 'badge-ok' : 'badge-dim'}">${o.encrypted ? '🔒 AES-256' : 'ZIP'}</span>
                        <span class="dim-small">${formatBackupTime(o.last_modified)}</span>
                        <span class="dim-small">${formatBytes(o.size_bytes)}</span>
                    </div>
                </div>
                <div style="display:flex; gap:6px; flex-shrink:0; flex-wrap:wrap;">
                    <button type="button" class="btn-amber btn-sm" data-cl-restore="${esc(o.key)}" data-cl-name="${esc(o.name)}" data-cl-enc="${o.encrypted ? '1' : '0'}">${L('↺ RIPRISTINA', '↺ RESTORE', '↺ RESTAURAR')}</button>
                    <button type="button" class="btn-icon danger" data-cl-del="${esc(o.key)}" data-cl-name="${esc(o.name)}" title="${L('Elimina dal bucket', 'Delete from bucket', 'Eliminar del bucket')}">✕</button>
                </div>
            </div>
        `).join('');

        el.querySelectorAll('[data-cl-restore]').forEach(btn => {
            btn.addEventListener('click', () => {
                const key = btn.dataset.clRestore;
                const name = btn.dataset.clName;
                const encrypted = btn.dataset.clEnc === '1';

                const execRestore = async (passphrase = '') => {
                    btn.disabled = true;
                    toast(L('Download e ripristino backup dal Cloud in corso…', 'Downloading and restoring backup from Cloud…', 'Descargando y restaurando backup desde la nube…'), 'info');
                    try {
                        const data = await apiFetch('/api/admin/backups/cloud/restore', {
                            method: 'POST',
                            body: JSON.stringify({ key, passphrase }),
                        });
                        toast(L(
                            `Backup Cloud ripristinato (${data.attachments_restored || 0} allegati)! Ricaricamento...`,
                            `Cloud backup restored (${data.attachments_restored || 0} attachments)! Reloading...`,
                            `¡Backup en la nube restaurado (${data.attachments_restored || 0} adjuntos)! Recargando...`
                        ), 'ok');
                        setTimeout(() => window.location.reload(), 900);
                    } catch (err) {
                        toast(err.message, 'error');
                        btn.disabled = false;
                    }
                };

                if (encrypted) {
                    openDecryptRestoreModal(name, state.cloudHasPassphrase, (pass) => execRestore(pass));
                } else {
                    const ok = confirm(L(
                        `Scaricare e ripristinare l'intera istanza (database + allegati) dal backup Cloud "${name}"?\n\nVerrà creato automaticamente uno snapshot DB di sicurezza prima di sovrascrivere i dati attuali.`,
                        `Download and restore the full instance (database + attachments) from Cloud backup "${name}"?\n\nAn automatic pre-restore DB safety snapshot will be created before overwriting current data.`,
                        `¿Descargar y restaurar toda la instancia (base de datos + adjuntos) desde el backup en la nube "${name}"?\n\nSe creará automáticamente un snapshot de seguridad previo.`
                    ));
                    if (ok) execRestore('');
                }
            });
        });

        el.querySelectorAll('[data-cl-del]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const key = btn.dataset.clDel;
                const name = btn.dataset.clName;
                if (!confirm(L(`Eliminare dal bucket S3 il backup "${name}"?`, `Delete backup "${name}" from S3 bucket?`, `¿Eliminar del bucket S3 el backup "${name}"?`))) return;
                btn.disabled = true;
                try {
                    await apiFetch('/api/admin/backups/cloud/object', {
                        method: 'DELETE',
                        body: JSON.stringify({ key }),
                    });
                    toast(L('Backup remoto eliminato', 'Remote backup deleted', 'Backup remoto eliminado'), 'warn');
                    loadAdminCloudList();
                } catch (err) {
                    toast(err.message, 'error');
                    btn.disabled = false;
                }
            });
        });
    } catch (err) {
        el.innerHTML = `<div class="error-msg">${esc(err.message)}</div>`;
    }
}

// ── Security & Audit Live Console (SSE) ──

function formatAuditTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function matchesAuditFilter(e) {
    if (state.auditSeverity !== 'ALL' && e.severity !== state.auditSeverity) return false;
    if (state.auditCategory !== 'ALL' && e.category !== state.auditCategory) return false;
    const q = state.auditQuery.trim().toLowerCase();
    if (q) {
        const hay = `${e.action || ''} ${e.actor || ''} ${e.target || ''} ${e.ip_address || ''} ${e.detail || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
    }
    return true;
}

function renderAuditLineHTML(e, isNew = false) {
    const sev = (e.severity || 'INFO').toUpperCase();
    const sevCls = sev === 'CRIT' ? 'is-crit' : (sev === 'WARN' ? 'is-warn' : 'is-info');
    const actorPart = e.actor
        ? (e.target
            ? `<span class="audit-actor">${esc(e.actor)}</span><span class="audit-arrow">→</span><span class="audit-target">${esc(e.target)}</span>`
            : `<span class="audit-actor">${esc(e.actor)}</span>`)
        : (e.target ? `<span class="audit-target">${esc(e.target)}</span>` : '');
    return `
        <div class="audit-line ${sevCls}${isNew ? ' is-new' : ''}">
            <span class="audit-ts tabular" title="${esc(e.created_at || '')}">${esc(formatAuditTime(e.created_at))}</span>
            <span class="audit-sev ${sevCls}">${esc(sev)}</span>
            <span class="audit-cat">${esc(e.category || 'SYSTEM')}</span>
            <span class="audit-act">${esc(e.action || '')}</span>
            ${actorPart ? `<span class="audit-who">${actorPart}</span>` : ''}
            ${e.ip_address ? `<span class="audit-ip tabular">${esc(e.ip_address)}</span>` : ''}
            ${e.detail ? `<span class="audit-detail">${esc(e.detail)}</span>` : ''}
        </div>
    `;
}

function updateAuditLiveUI() {
    const pill = document.getElementById('adm-audit-live-pill');
    const pauseBtn = document.getElementById('adm-audit-pause-btn');
    const queuedBtn = document.getElementById('adm-audit-queued-btn');

    if (pill) {
        pill.classList.remove('is-live', 'is-paused', 'is-reconn');
        if (state.auditPaused) {
            pill.classList.add('is-paused');
            pill.textContent = `⏸ ${L('IN PAUSA', 'PAUSED', 'EN PAUSA')}`;
        } else if (state.auditConnected) {
            pill.classList.add('is-live');
            pill.textContent = '● LIVE';
        } else if (state.auditES) {
            pill.classList.add('is-reconn');
            pill.textContent = `↻ ${L('CONNESSIONE…', 'CONNECTING…', 'CONECTANDO…')}`;
        } else {
            pill.textContent = `○ ${L('DISCONNESSO', 'OFFLINE', 'DESCONECTADO')}`;
        }
    }

    if (pauseBtn) {
        pauseBtn.textContent = state.auditPaused
            ? `▶ ${L('RIPRENDI LIVE', 'RESUME LIVE', 'REANUDAR LIVE')}`
            : `⏸ ${L('PAUSA', 'PAUSE', 'PAUSA')}`;
    }

    if (queuedBtn) {
        const qn = state.auditQueued.length;
        queuedBtn.classList.toggle('hidden', qn === 0);
        if (qn > 0) {
            queuedBtn.textContent = L(
                `↑ ${qn} ${qn === 1 ? 'nuovo evento live' : 'nuovi eventi live'} in pausa — clicca per mostrare e riprendere`,
                `↑ ${qn} new live ${qn === 1 ? 'event' : 'events'} queued while paused — click to show & resume`,
                `↑ ${qn} ${qn === 1 ? 'nuevo evento en vivo' : 'nuevos eventos en vivo'} en pausa — pulsa para mostrar y reanudar`
            );
        }
    }
}

function renderAuditStats() {
    const strip = document.getElementById('adm-audit-stats-strip');
    const tabBadge = document.getElementById('adm-tab-audit-badge');
    const st = state.auditStats || {};

    if (tabBadge) {
        const crits = Number(st.crit_count || 0);
        tabBadge.textContent = `!${crits}`;
        tabBadge.classList.toggle('hidden', crits === 0);
    }

    if (!strip) return;
    strip.innerHTML = `
        <span class="badge badge-dim tabular">${L('EVENTI', 'EVENTS', 'EVENTOS')}: <strong>${Number(st.total || 0)}</strong></span>
        <span class="badge ${st.warn_count ? 'badge-warn' : 'badge-dim'} tabular">WARN: <strong>${Number(st.warn_count || 0)}</strong></span>
        <span class="badge ${st.crit_count ? 'badge-crit' : 'badge-dim'} tabular">CRIT: <strong>${Number(st.crit_count || 0)}</strong></span>
        <span class="badge badge-dim tabular">${L('RETENTION', 'RETENTION', 'RETENCIÓN')}: ${Number(st.retention_days || 30)}${L('G', 'D', 'D')} · MAX ${Number(st.max_rows || 5000)}</span>
    `;
}

function renderAuditConsole() {
    const el = document.getElementById('adm-audit-console');
    if (!el) return;
    const filtered = state.auditEntries.filter(matchesAuditFilter);
    if (filtered.length === 0) {
        el.innerHTML = `<div class="audit-empty">${L(
            'Nessun evento corrispondente ai filtri attuali. I nuovi eventi appariranno qui in tempo reale.',
            'No audit events match the current filters. New events will stream here in real time.',
            'No hay eventos que coincidan con los filtros actuales. Los nuevos eventos aparecerán aquí en tiempo real.'
        )}</div>`;
        return;
    }
    const moreBtn = state.auditHasMore
        ? `<div class="audit-more-bar"><button type="button" class="btn-ghost btn-sm" id="adm-audit-more-btn">${L('↓ CARICA EVENTI PIÙ VECCHI', '↓ LOAD OLDER EVENTS', '↓ CARGAR EVENTOS ANTERIORES')}</button></div>`
        : '';
    el.innerHTML = filtered.map(e => renderAuditLineHTML(e, false)).join('') + moreBtn;
    document.getElementById('adm-audit-more-btn')?.addEventListener('click', () => loadMoreAdminAudit());
}

function closeAuditStream() {
    if (state.auditES) {
        try {
            state.auditES.close();
        } catch {
            // ignore
        }
        state.auditES = null;
    }
    state.auditConnected = false;
    updateAuditLiveUI();
}

function openAuditStream() {
    if (state.auditES || typeof EventSource === 'undefined') {
        updateAuditLiveUI();
        return;
    }
    try {
        const es = new EventSource('/api/admin/audit/stream', { withCredentials: true });
        state.auditES = es;
        state.auditConnected = false;
        updateAuditLiveUI();

        es.addEventListener('ready', () => {
            state.auditConnected = true;
            updateAuditLiveUI();
        });

        es.addEventListener('audit', (ev) => {
            let entry = null;
            try {
                entry = JSON.parse(ev.data);
            } catch {
                return;
            }
            if (!entry) return;

            // Avoid duplicates if initial fetch already included this ID
            if (entry.id && state.auditEntries.some(x => x.id === entry.id)) return;

            state.auditStats.total = Number(state.auditStats.total || 0) + 1;
            if (entry.severity === 'WARN') state.auditStats.warn_count = Number(state.auditStats.warn_count || 0) + 1;
            if (entry.severity === 'CRIT') state.auditStats.crit_count = Number(state.auditStats.crit_count || 0) + 1;
            renderAuditStats();

            if (state.auditPaused) {
                state.auditQueued.unshift(entry);
                if (state.auditQueued.length > 200) state.auditQueued.pop();
                updateAuditLiveUI();
                return;
            }

            state.auditEntries.unshift(entry);
            if (state.auditEntries.length > 1000) state.auditEntries.pop();

            if (matchesAuditFilter(entry)) {
                const consoleEl = document.getElementById('adm-audit-console');
                if (consoleEl) {
                    const emptyEl = consoleEl.querySelector('.audit-empty');
                    if (emptyEl) emptyEl.remove();
                    const prevScrollTop = consoleEl.scrollTop;
                    const prevScrollHeight = consoleEl.scrollHeight;
                    consoleEl.insertAdjacentHTML('afterbegin', renderAuditLineHTML(entry, true));
                    // Preserve reading position if admin is scrolled down inspecting older logs
                    if (prevScrollTop > 16) {
                        const delta = consoleEl.scrollHeight - prevScrollHeight;
                        if (delta > 0) consoleEl.scrollTop = prevScrollTop + delta;
                    }
                    const lines = consoleEl.querySelectorAll('.audit-line');
                    if (lines.length > 1000) {
                        lines[lines.length - 1]?.remove();
                    }
                }
            }
        });

        es.onerror = () => {
            state.auditConnected = false;
            updateAuditLiveUI();
        };
    } catch {
        state.auditES = null;
        state.auditConnected = false;
        updateAuditLiveUI();
    }
}

function flushQueuedAuditEvents() {
    if (state.auditQueued.length > 0) {
        const seen = new Set(state.auditEntries.map(x => x.id).filter(Boolean));
        const toAdd = state.auditQueued.filter(x => !x.id || !seen.has(x.id));
        state.auditEntries = [...toAdd, ...state.auditEntries].slice(0, 1000);
        state.auditQueued = [];
    }
    state.auditPaused = false;
    updateAuditLiveUI();
    renderAuditConsole();
}

function buildAuditQueryString() {
    const qs = new URLSearchParams();
    if (state.auditCategory && state.auditCategory !== 'ALL') qs.set('category', state.auditCategory);
    if (state.auditSeverity && state.auditSeverity !== 'ALL') qs.set('severity', state.auditSeverity);
    if (state.auditQuery.trim()) qs.set('q', state.auditQuery.trim());
    return qs.toString();
}

async function loadAdminAudit() {
    const consoleEl = document.getElementById('adm-audit-console');
    try {
        const qs = buildAuditQueryString();
        const url = qs ? `/api/admin/audit?${qs}&limit=200` : '/api/admin/audit?limit=200';
        const res = await apiFetch(url);
        state.auditEntries = res.entries || [];
        state.auditHasMore = Boolean(res.has_more);
        state.auditQueued = [];
        state.auditStats = res.stats || state.auditStats;
        renderAuditStats();
        renderAuditConsole();
        updateAuditLiveUI();
        if (consoleEl) consoleEl.scrollTop = 0;
        document.getElementById('adm-audit-top-btn')?.classList.add('hidden');
    } catch (err) {
        if (consoleEl) consoleEl.innerHTML = `<div class="error-msg">${esc(err.message)}</div>`;
    }
}

async function loadMoreAdminAudit() {
    if (state.auditLoadingMore || !state.auditHasMore || state.auditEntries.length === 0) return;
    const oldest = state.auditEntries[state.auditEntries.length - 1];
    if (!oldest?.id) return;
    state.auditLoadingMore = true;
    const btn = document.getElementById('adm-audit-more-btn');
    if (btn) btn.disabled = true;
    try {
        const qs = buildAuditQueryString();
        const prefix = qs ? `/api/admin/audit?${qs}&` : '/api/admin/audit?';
        const res = await apiFetch(`${prefix}before_id=${encodeURIComponent(oldest.id)}&limit=200`);
        const more = res.entries || [];
        const seen = new Set(state.auditEntries.map(x => x.id));
        const unique = more.filter(x => !seen.has(x.id));
        state.auditEntries = [...state.auditEntries, ...unique];
        state.auditHasMore = Boolean(res.has_more) && unique.length > 0;
        const consoleEl = document.getElementById('adm-audit-console');
        const prevTop = consoleEl ? consoleEl.scrollTop : 0;
        renderAuditConsole();
        if (consoleEl) consoleEl.scrollTop = prevTop;
    } catch (err) {
        toast(err.message, 'error');
        if (btn) btn.disabled = false;
    } finally {
        state.auditLoadingMore = false;
    }
}

function bindAuditConsoleEvents() {
    document.querySelectorAll('[data-audit-sev]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.auditSev === state.auditSeverity);
        btn.addEventListener('click', () => {
            state.auditSeverity = btn.dataset.auditSev;
            document.querySelectorAll('[data-audit-sev]').forEach(b => {
                b.classList.toggle('active', b.dataset.auditSev === state.auditSeverity);
            });
            loadAdminAudit();
        });
    });

    const catEl = document.getElementById('adm-audit-cat');
    if (catEl) {
        catEl.value = state.auditCategory;
        catEl.addEventListener('change', () => {
            state.auditCategory = catEl.value || 'ALL';
            loadAdminAudit();
        });
    }

    const searchEl = document.getElementById('adm-audit-search');
    if (searchEl) {
        searchEl.value = state.auditQuery;
        searchEl.addEventListener('input', () => {
            state.auditQuery = searchEl.value || '';
            renderAuditConsole();
            if (state.auditSearchTimer) clearTimeout(state.auditSearchTimer);
            state.auditSearchTimer = setTimeout(() => {
                loadAdminAudit();
            }, 280);
        });
    }

    document.getElementById('adm-audit-pause-btn')?.addEventListener('click', () => {
        if (state.auditPaused) {
            flushQueuedAuditEvents();
        } else {
            state.auditPaused = true;
            updateAuditLiveUI();
        }
    });

    document.getElementById('adm-audit-queued-btn')?.addEventListener('click', () => {
        flushQueuedAuditEvents();
    });

    document.getElementById('adm-audit-refresh-btn')?.addEventListener('click', () => {
        loadAdminAudit();
    });

    const consoleEl = document.getElementById('adm-audit-console');
    const topBtn = document.getElementById('adm-audit-top-btn');
    consoleEl?.addEventListener('scroll', () => {
        if (topBtn) topBtn.classList.toggle('hidden', consoleEl.scrollTop < 120);
    }, { passive: true });
    topBtn?.addEventListener('click', () => {
        consoleEl?.scrollTo({ top: 0, behavior: 'smooth' });
    });

    document.getElementById('adm-audit-export-btn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        if (btn) btn.disabled = true;
        try {
            const qs = buildAuditQueryString();
            const url = qs ? `/api/admin/audit/export?${qs}` : '/api/admin/audit/export';
            await downloadFile(url, 'avledger_audit.csv');
            toast(L('Audit log CSV esportato', 'Audit log CSV exported', 'Audit log CSV exportado'), 'ok');
        } catch (err) {
            toast(err.message || L('Errore export CSV', 'CSV export failed', 'Error al exportar CSV'), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    document.getElementById('adm-audit-prune-btn')?.addEventListener('click', async (ev) => {
        if (!confirm(L(
            'Eliminare tutti gli eventi di audit più vecchi di 7 giorni?',
            'Delete all audit log events older than 7 days?',
            '¿Eliminar todos los eventos de auditoría con más de 7 días?'
        ))) return;
        const btn = ev.currentTarget;
        if (btn) btn.disabled = true;
        try {
            const res = await apiFetch('/api/admin/audit?older_than_days=7', { method: 'DELETE' });
            toast(L(
                `Rimossi ${res.deleted || 0} eventi (>7 giorni)`,
                `Pruned ${res.deleted || 0} events (>7 days)`,
                `Eliminados ${res.deleted || 0} eventos (>7 días)`
            ), 'warn');
            await loadAdminAudit();
        } catch (err) {
            toast(err.message, 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    document.getElementById('adm-audit-clear-btn')?.addEventListener('click', async (ev) => {
        if (!confirm(L(
            'Svuotare l\'intero storico Security & Audit Log? (Verrà registrato un evento AUDIT_CLEARED)',
            'Clear the entire Security & Audit Log history? (An AUDIT_CLEARED entry will be recorded)',
            '¿Vaciar todo el historial de Seguridad y Auditoría? (Se registrará un evento AUDIT_CLEARED)'
        ))) return;
        const btn = ev.currentTarget;
        if (btn) btn.disabled = true;
        try {
            const res = await apiFetch('/api/admin/audit', { method: 'DELETE' });
            toast(L(
                `Audit log svuotato (${res.deleted || 0} eventi rimossi)`,
                `Audit log cleared (${res.deleted || 0} events removed)`,
                `Registro vaciado (${res.deleted || 0} eventos eliminados)`
            ), 'warn');
            await loadAdminAudit();
        } catch (err) {
            toast(err.message, 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });
}

// ── Admin Real-Time Push Alerts ──

function syncAdminNotifyProviderFields() {
    const provEl = document.getElementById('adm-ntf-provider');
    const epWrap = document.getElementById('adm-ntf-ep-wrap');
    const epLbl = document.getElementById('adm-ntf-ep-lbl');
    const epEl = document.getElementById('adm-ntf-endpoint');
    const tgWrap = document.getElementById('adm-ntf-tg-wrap');
    const secWrap = document.getElementById('adm-ntf-sec-wrap');
    const secLbl = document.getElementById('adm-ntf-sec-lbl');
    const secEl = document.getElementById('adm-ntf-secret');
    const p = provEl?.value || 'ntfy';
    const isTG = p === 'telegram';
    const isDiscord = p === 'discord';
    epWrap?.classList.toggle('hidden', isTG);
    tgWrap?.classList.toggle('hidden', !isTG);
    secWrap?.classList.toggle('hidden', isDiscord);
    if (epLbl && epEl) {
        if (p === 'ntfy') {
            epLbl.textContent = 'NTFY TOPIC URL *';
            epEl.placeholder = 'http://ntfy/avledger-admin';
        } else if (p === 'gotify') {
            epLbl.textContent = 'GOTIFY SERVER URL *';
            epEl.placeholder = 'http://gotify:80';
        } else if (p === 'discord') {
            epLbl.textContent = 'DISCORD WEBHOOK URL *';
            epEl.placeholder = 'https://discord.com/api/webhooks/...';
        } else {
            epLbl.textContent = 'WEBHOOK URL *';
            epEl.placeholder = 'https://hooks.example.com/avledger';
        }
    }
    if (secLbl && secEl) {
        if (p === 'telegram') secLbl.textContent = 'BOT TOKEN *';
        else if (p === 'gotify') secLbl.textContent = 'GOTIFY APP TOKEN *';
        else secLbl.textContent = L('BEARER TOKEN (OPZ.)', 'BEARER TOKEN (OPT.)', 'BEARER TOKEN (OPC.)');
        secEl.placeholder = state.adminNotifyHasSecret
            ? L('•••••••• (salvato — lascia vuoto per mantenere)', '•••••••• (saved — leave blank to keep)', '•••••••• (guardado — dejar vacío para mantener)')
            : (p === 'telegram' ? '123456:ABC-DEF...' : 'Token');
    }
}

function readAdminNotifyPayload() {
    return {
        enabled: Boolean(document.getElementById('adm-ntf-enabled')?.checked),
        provider: document.getElementById('adm-ntf-provider')?.value || 'ntfy',
        endpoint: (document.getElementById('adm-ntf-endpoint')?.value || '').trim(),
        target: (document.getElementById('adm-ntf-target')?.value || '').trim(),
        secret: (document.getElementById('adm-ntf-secret')?.value || '').trim(),
        clear_secret: Boolean(document.getElementById('adm-ntf-clear-sec')?.checked),
        notify_crit: Boolean(document.getElementById('adm-ntf-crit')?.checked),
        notify_pending: Boolean(document.getElementById('adm-ntf-pending')?.checked),
        notify_backup_ok: Boolean(document.getElementById('adm-ntf-backup-ok')?.checked),
    };
}

function applyAdminNotifyUI(cfg = {}, st = {}) {
    state.adminNotifyHasSecret = Boolean(cfg.has_secret);
    const enEl = document.getElementById('adm-ntf-enabled');
    if (enEl) enEl.checked = Boolean(cfg.enabled);
    const provEl = document.getElementById('adm-ntf-provider');
    if (provEl) provEl.value = cfg.provider || 'ntfy';
    const epEl = document.getElementById('adm-ntf-endpoint');
    if (epEl) epEl.value = cfg.endpoint || '';
    const tgEl = document.getElementById('adm-ntf-target');
    if (tgEl) tgEl.value = cfg.target || '';
    const secEl = document.getElementById('adm-ntf-secret');
    if (secEl) secEl.value = '';
    const critEl = document.getElementById('adm-ntf-crit');
    if (critEl) critEl.checked = cfg.notify_crit !== false;
    const pendEl = document.getElementById('adm-ntf-pending');
    if (pendEl) pendEl.checked = cfg.notify_pending !== false;
    const bkpEl = document.getElementById('adm-ntf-backup-ok');
    if (bkpEl) bkpEl.checked = Boolean(cfg.notify_backup_ok);

    const clearWrap = document.getElementById('adm-ntf-clear-sec-wrap');
    const clearCb = document.getElementById('adm-ntf-clear-sec');
    if (clearWrap) clearWrap.classList.toggle('hidden', !state.adminNotifyHasSecret);
    if (clearCb) clearCb.checked = false;

    syncAdminNotifyProviderFields();

    const badge = document.getElementById('adm-ntf-badge');
    if (badge) {
        if (cfg.enabled && cfg.configured) {
            badge.className = 'badge badge-ok';
            badge.textContent = `● ${L('ATTIVO', 'ACTIVE', 'ACTIVO')} · ${(cfg.provider || 'ntfy').toUpperCase()}`;
        } else if (cfg.configured) {
            badge.className = 'badge badge-warn';
            badge.textContent = L('IN PAUSA', 'PAUSED', 'EN PAUSA');
        } else {
            badge.className = 'badge badge-dim';
            badge.textContent = L('DISATTIVO', 'DISABLED', 'DESACTIVADO');
        }
    }

    const bar = document.getElementById('adm-ntf-status');
    if (bar) {
        if (st.last_error) {
            bar.innerHTML = `<div class="cloud-status-box is-err"><span class="mono text-crit" style="font-size:10.5px; font-weight:700;">✕ ${L('ULTIMO ERRORE', 'LAST ERROR', 'ÚLTIMO ERROR')}:</span><span class="dim-small">${esc(st.last_error)}</span></div>`;
        } else if (st.last_sent_at) {
            bar.innerHTML = `<div class="cloud-status-box is-ok"><span class="mono text-ok" style="font-size:10.5px; font-weight:700;">✓ ${L('ULTIMO ALERT INVIATO', 'LAST ALERT SENT', 'ÚLTIMA ALERTA ENVIADA')}:</span><span class="dim-small">${formatBackupTime(st.last_sent_at)}</span></div>`;
        } else {
            bar.innerHTML = '';
        }
    }
}

async function loadAdminNotifyConfig() {
    try {
        const res = await apiFetch('/api/admin/notify/config');
        applyAdminNotifyUI(res.config || {}, res.status || {});
    } catch {
        // ignore if unreachable
    }
}

function bindAdminNotifyEvents() {
    document.getElementById('adm-ntf-provider')?.addEventListener('change', syncAdminNotifyProviderFields);

    document.getElementById('adm-ntf-test-btn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        if (btn) btn.disabled = true;
        try {
            await apiFetch('/api/admin/notify/test', {
                method: 'POST',
                body: JSON.stringify(readAdminNotifyPayload()),
            });
            toast(L('✓ Alert Admin di test inviato!', '✓ Admin test alert sent!', '✓ ¡Alerta de prueba Admin enviada!'), 'ok');
            document.querySelector('#adm-ntf-status .cloud-status-box.is-err')?.remove();
        } catch (err) {
            toast(err.message, 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    document.getElementById('adm-ntf-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const btn = document.getElementById('adm-ntf-save-btn');
        if (btn) btn.disabled = true;
        try {
            const res = await apiFetch('/api/admin/notify/config', {
                method: 'PUT',
                body: JSON.stringify(readAdminNotifyPayload()),
            });
            applyAdminNotifyUI(res.config || {}, res.status || {});
            toast(L('Notifiche push Admin salvate', 'Admin push alerts saved', 'Alertas push Admin guardadas'), 'ok');
        } catch (err) {
            toast(err.message, 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });
}
