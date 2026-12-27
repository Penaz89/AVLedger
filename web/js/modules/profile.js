import { apiFetch, downloadFile, esc, toast, openModal, closeModal } from '../api.js';
import { COMMON_AIRCRAFT, EASA_CATEGORIES, JOB_TYPES } from '../ata.js';
import { t, L, langPickerHTML } from '../i18n.js';
import { openPrivacyModal, openDeleteAccountModal } from '../privacy.js?v=__APP_VERSION__';

export async function renderProfile(root, ctx, params = {}) {
    const user = ctx.user || {};
    let savedAircraft = [];
    if (!ctx.isModuleEnabled || ctx.isModuleEnabled('logbook')) {
        try {
            const res = await apiFetch('/api/logbook/aircraft');
            savedAircraft = (res.aircraft || []).map(a => a.label);
        } catch {
            // ignore
        }
    }
    const aircraftHints = Array.from(new Set([...savedAircraft, ...COMMON_AIRCRAFT]));

    const roleTag = user.is_admin
        ? 'ADMIN'
        : (user.is_moderator ? 'MOD' : 'ENGINEER');
    const roleBadgeCls = user.is_admin
        ? 'badge-warn'
        : (user.is_moderator ? 'badge-org' : '');

    const adminEmail = ctx?.adminEmail?.() || '';
    const adminContactHtml = adminEmail ? `
        <div class="panel" style="margin-top:14px;">
            <div class="panel-header">
                <span class="panel-label text-label">${L('CONTATTA AMMINISTRATORE / SUPPORTO', 'CONTACT ADMINISTRATOR / SUPPORT', 'CONTACTAR ADMINISTRADOR / SOPORTE')}</span>
                <span class="dim-small">DIRECT EMAIL</span>
            </div>
            <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px;">
                <div style="min-width:0;">
                    <div style="font-size:12.5px; color:var(--text);">
                        ${L(
                            "Per supporto tecnico, segnalazione bug o richieste relative all'account, contatta l'amministratore via email:",
                            'For technical support, bug reports, or account inquiries, contact the administrator via email:',
                            'Para soporte técnico, reporte de errores o consultas sobre tu cuenta, contacta con el administrador por correo electrónico:'
                        )}
                    </div>
                    <div class="mono text-label" style="font-size:13px; font-weight:600; margin-top:4px;">${esc(adminEmail)}</div>
                </div>
                <div style="display:flex; flex-wrap:wrap; gap:8px; flex-shrink:0;">
                    <a href="mailto:${encodeURIComponent(adminEmail)}?subject=AVLedger%20Support" class="btn-primary btn-sm" style="text-decoration:none;">✉ ${L("SCRIVI ALL'ADMIN", 'EMAIL ADMIN', 'ESCRIBIR AL ADMIN')}</a>
                    <button type="button" class="btn-ghost btn-sm" id="prof-copy-email-btn">${L('COPIA EMAIL', 'COPY EMAIL', 'COPIAR EMAIL')}</button>
                </div>
            </div>
        </div>
    ` : '';

    const curTheme = ctx?.getTheme?.() || 'dark';
    const curStyle = ctx?.getUIStyle?.() || 'ecam';
    const curPreset = `${curStyle}-${curTheme}`;
    const curPresetLabel = curStyle === 'glass'
        ? (curTheme === 'day' ? 'GLASS LIGHT' : 'GLASS DARK')
        : (curStyle === 'modern'
            ? (curTheme === 'day' ? 'MODERN LIGHT' : 'MODERN DARK')
            : (curTheme === 'day' ? 'ECAM LIGHT' : 'ECAM DARK'));

    const themePresets = [
        {
            key: 'ecam-dark',
            name: 'ECAM Dark',
            sub: L('Tema scuro · Stile avionica classico (Nightshift)', 'Dark theme · Classic avionics style (Nightshift)', 'Tema oscuro · Estilo aviónica clásico (Nightshift)'),
            swatches: ['#080C0F', '#0E1519', '#38C5DC', '#FFA51F'],
        },
        {
            key: 'ecam-day',
            name: 'ECAM Light',
            sub: L('Tema chiaro · Alto contrasto per piazzale (Dayshift)', 'Light theme · High-contrast ramp paper (Dayshift)', 'Tema claro · Alto contraste para plataforma (Dayshift)'),
            swatches: ['#0E1519', '#CBD5DF', '#006B8F', '#C45900'],
        },
        {
            key: 'modern-dark',
            name: 'Modern Dark',
            sub: L('Tema scuro · Grafite morbido & bordi arrotondati', 'Dark theme · Sleek graphite & rounded cards', 'Tema oscuro · Grafito suave y bordes redondeados'),
            swatches: ['#0D1117', '#161B22', '#58A6FF', '#F0A732'],
        },
        {
            key: 'modern-day',
            name: 'Modern Light',
            sub: L('Tema chiaro · Interfaccia chiara e pulita', 'Light theme · Clean all-light interface', 'Tema claro · Interfaz clara y limpia'),
            swatches: ['#F3F5F9', '#FFFFFF', '#1D4ED8', '#B45309'],
        },
        {
            key: 'glass-dark',
            name: 'Glass Dark',
            sub: L('Tema scuro · Liquid Glass traslucido (macOS / iOS)', 'Dark theme · Translucent Liquid Glass (macOS / iOS)', 'Tema oscuro · Liquid Glass translúcido (macOS / iOS)'),
            swatches: ['#0C1322', '#1D2C46', '#64D2FF', '#FFD60A'],
        },
        {
            key: 'glass-day',
            name: 'Glass Light',
            sub: L('Tema chiaro · Vetro satinato luminoso (macOS / iOS)', 'Light theme · Frosted daylight glass (macOS / iOS)', 'Tema claro · Cristal esmerilado luminoso (macOS / iOS)'),
            swatches: ['#DCE8F7', '#FFFFFF', '#007AFF', '#128A39'],
        },
    ];

    root.innerHTML = `
        <div class="header-bar">
            <div>
                <div class="header-title">${esc(t('prof_title'))}</div>
                <div class="header-sub">${esc(t('prof_sub'))}</div>
            </div>
            <div class="header-actions">
                <span class="badge ${roleBadgeCls}">${roleTag} · ${esc(user.username)}</span>
                <div class="theme-segmented" role="group" aria-label="${L('Tema display', 'Display theme', 'Tema de pantalla')}">
                    <button type="button" class="theme-seg-btn ${curTheme === 'dark' ? 'active' : ''}" data-set-theme="dark" aria-pressed="${curTheme === 'dark' ? 'true' : 'false'}">☾ ${L('SCURO', 'DARK', 'OSCURO')}</button>
                    <button type="button" class="theme-seg-btn ${curTheme === 'day' ? 'active' : ''}" data-set-theme="day" aria-pressed="${curTheme === 'day' ? 'true' : 'false'}">☀ ${L('CHIARO', 'LIGHT', 'CLARO')}</button>
                </div>
                ${langPickerHTML()}
                <button type="button" class="btn-ghost btn-sm" id="prof-logout-btn">${esc(t('btn_logout'))}</button>
            </div>
        </div>

        <div class="panel" id="prof-appearance-panel" style="margin-bottom:14px;">
            <div class="panel-header sess-panel-head">
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <span class="panel-label text-label">${L('ASPETTO & STILE INTERFACCIA', 'APPEARANCE & UI THEME', 'APARIENCIA Y TEMA DE INTERFAZ')}</span>
                    <span class="badge badge-ok" id="prof-theme-active-badge">${esc(curPresetLabel)}</span>
                </div>
                <span class="dim-small">${L('Il tasto ☀/☾ alterna Chiaro ↔ Scuro nello stile scelto', 'The ☀/☾ button toggles Light ↔ Dark within your chosen style', 'El botón ☀/☾ alterna Claro ↔ Oscuro en tu estilo elegido')}</span>
            </div>
            <div class="theme-picker-list" role="group" aria-label="${L('Selettore stile interfaccia', 'UI theme selector', 'Selector de tema')}">
                ${themePresets.map(p => {
                    const isAct = p.key === curPreset;
                    return `
                        <button type="button" class="theme-preset-row ${isAct ? 'active' : ''}" data-set-preset="${p.key}" aria-pressed="${isAct ? 'true' : 'false'}">
                            <span class="theme-preset-swatches" aria-hidden="true">
                                ${p.swatches.map(c => `<span class="theme-swatch-dot" style="background:${c};"></span>`).join('')}
                            </span>
                            <span class="theme-preset-info">
                                <span class="theme-preset-name">${esc(p.name)}</span>
                                <span class="theme-preset-sub">${esc(p.sub)}</span>
                            </span>
                            <span class="theme-preset-check mono" aria-hidden="true">✓</span>
                        </button>
                    `;
                }).join('')}
            </div>
        </div>

        <div class="profile-grid">
            <!-- Engineer Defaults -->
            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label">${L('DATI LICENZA EASA & DEFAULT LOGBOOK', 'EASA LICENCE DATA & LOGBOOK DEFAULTS', 'LICENCIA EASA Y PREDETERMINADOS LOGBOOK')}</span>
                    <span class="dim-small">AUTO-FILL PDF FOOTER</span>
                </div>
                <form id="profile-form">
                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="p-fullname">${L('NOME E COGNOME (PDF NAME)', 'FULL NAME (PDF NAME)', 'NOMBRE COMPLETO (PDF NAME)')}</label>
                            <input type="text" id="p-fullname" class="field-input" value="${esc(user.full_name || '')}" placeholder="Mario Rossi">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="p-licence">${L('NUMERO LICENZA AML (PDF LICENCE)', 'AML LICENCE NUMBER (PDF LICENCE)', 'NÚMERO LICENCIA AML (PDF LICENCE)')}</label>
                            <input type="text" id="p-licence" class="field-input" value="${esc(user.licence_number || '')}" placeholder="IT.66.XXXXX">
                        </div>
                    </div>

                    <div class="form-grid-2" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="p-org">${L('ORGANIZZAZIONE PART-145', 'PART-145 ORGANIZATION', 'ORGANIZACIÓN PART-145')}</label>
                            <input type="text" id="p-org" class="field-input" value="${esc(user.organization || '')}" placeholder="IT.145.XXX">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="p-aircraft">${L('AEROMOBILE / MOTORE DEFAULT', 'DEFAULT AIRCRAFT / ENGINE', 'AERONAVE / MOTOR POR DEFECTO')}</label>
                            <input type="text" id="p-aircraft" list="p-dl-ac" class="field-input" value="${esc(user.default_aircraft || '')}" placeholder="Airbus A320-200 (CFM56-5B)">
                        </div>
                    </div>

                    <div class="form-grid-2" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="p-cat">${L('CATEGORIA DEFAULT', 'DEFAULT CATEGORY', 'CATEGORÍA POR DEFECTO')}</label>
                            <input type="text" id="p-cat" list="p-dl-cat" class="field-input" value="${esc(user.default_category || 'B1.1')}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="p-job">${L('JOB TYPE DEFAULT', 'DEFAULT JOB TYPE', 'JOB TYPE POR DEFECTO')}</label>
                            <input type="text" id="p-job" list="p-dl-job" class="field-input" value="${esc(user.default_job_type || 'Line')}">
                        </div>
                    </div>

                    <div style="margin-top:14px; display:flex; justify-content:flex-end;">
                        <button type="submit" class="btn-primary">${esc(t('prof_save'))}</button>
                    </div>
                    <div id="profile-msg" class="success-msg"></div>

                    <datalist id="p-dl-ac">${aircraftHints.map(v => `<option value="${esc(v)}">`).join('')}</datalist>
                    <datalist id="p-dl-cat">${EASA_CATEGORIES.map(v => `<option value="${esc(v)}">`).join('')}</datalist>
                    <datalist id="p-dl-job">${JOB_TYPES.map(v => `<option value="${esc(v)}">`).join('')}</datalist>
                </form>
            </div>

            <!-- Security / Change Password -->
            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label">${L('SICUREZZA ACCOUNT', 'ACCOUNT SECURITY', 'SEGURIDAD DE LA CUENTA')}</span>
                    <span class="dim-small">${L('BCRYPT + SESSIONE PERSISTENTE', 'BCRYPT + PERSISTENT SESSION', 'BCRYPT + SESIÓN PERSISTENTE')}</span>
                </div>
                <form id="profile-pw-form">
                    <div class="field-group">
                        <label class="field-label" for="p-old-pw">${esc(t('lbl_old_pw'))}</label>
                        <input type="password" id="p-old-pw" required class="field-input">
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="p-new-pw">${esc(t('lbl_new_pw'))}</label>
                        <input type="password" id="p-new-pw" required minlength="4" class="field-input" placeholder="${esc(t('ph_min4'))}">
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="p-conf-pw">${esc(t('lbl_conf_pw'))}</label>
                        <input type="password" id="p-conf-pw" required minlength="4" class="field-input">
                    </div>
                    <div style="margin-top:14px; display:flex; justify-content:flex-end;">
                        <button type="submit" class="btn-ghost">${esc(t('btn_update_pw'))}</button>
                    </div>
                    <div id="pw-msg" class="error-msg"></div>
                </form>
            </div>
        </div>

        <div class="panel" id="prof-modules-panel" style="margin-top:14px;">
            <div class="panel-header sess-panel-head">
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <span class="panel-label text-label">${L('MODULI ATTIVI (HUB MODULARE)', 'ACTIVE MODULES (MODULAR HUB)', 'MÓDULOS ACTIVOS (HUB MODULAR)')}</span>
                    <span class="badge badge-dim tabular" id="prof-mods-count">—</span>
                </div>
                <button type="button" class="btn-ghost btn-sm hidden" id="prof-mods-enable-all">✓ ${L('ATTIVA TUTTI', 'ENABLE ALL', 'ACTIVAR TODOS')}</button>
            </div>
            <div class="dim-small" style="margin-bottom:10px; line-height:1.45;">
                ${L(
                    'Scegli quali moduli mostrare nella tua barra laterale, nell\'Hub, nel Global Search e nel menu mobile. Disattivare un modulo lo nasconde soltanto: <strong>nessun dato viene eliminato</strong>.',
                    'Choose which modules appear in your sidebar, Hub, Global Search, and mobile navigation. Disabling a module only hides it: <strong>no data is deleted</strong>.',
                    'Elige qué módulos mostrar en la barra lateral, el Hub, el Global Search y el menú móvil. Desactivar un módulo solo lo oculta: <strong>no se elimina ningún dato</strong>.'
                )}
            </div>
            ${String(user.username || '').toLowerCase() === 'demo' ? `
                <div class="nt-att-demo-lock" style="margin-bottom:10px;">
                    ℹ ${L('Account demo pubblico: le modifiche ai moduli sono attive solo per la tua sessione browser attuale.', 'Public demo account: module toggles apply only to your current browser session.', 'Cuenta demo pública: los cambios de módulos solo se aplican a tu sesión actual del navegador.')}
                </div>
            ` : ''}
            <div id="prof-mods-grid" class="mod-toggle-grid"></div>
        </div>

        <div class="panel" style="margin-top:14px;">
            <div class="panel-header sess-panel-head">
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <span class="panel-label text-label">${L('AUTENTICAZIONE A DUE FATTORI (2FA · TOTP)', 'TWO-FACTOR AUTHENTICATION (2FA · TOTP)', 'AUTENTICACIÓN EN DOS PASOS (2FA · TOTP)')}</span>
                    <span class="badge badge-dim" id="prof-2fa-badge">—</span>
                </div>
                <span class="dim-small mono">RFC 6238 · AUTHENTICATOR</span>
            </div>
            <div id="prof-2fa-body">
                <div class="dim-small mono">${L('Caricamento stato 2FA...', 'Loading 2FA status...', 'Cargando estado 2FA...')}</div>
            </div>
        </div>

        <div class="panel" style="margin-top:14px;">
            <div class="panel-header sess-panel-head">
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <span class="panel-label text-label">${L('SESSIONI ATTIVE & DISPOSITIVI', 'ACTIVE SESSIONS & DEVICES', 'SESIONES ACTIVAS Y DISPOSITIVOS')}</span>
                    <span class="badge badge-dim tabular" id="prof-sess-count">—</span>
                </div>
                <div class="sess-head-actions">
                    <button type="button" class="btn-danger btn-sm hidden" id="prof-sess-revoke-all">⏻ ${L('DISCONNETTI ALTRI DISPOSITIVI', 'SIGN OUT OTHER DEVICES', 'CERRAR OTROS DISPOSITIVOS')}</button>
                    <button type="button" class="btn-icon" id="prof-sess-refresh" title="${L('Aggiorna elenco sessioni', 'Refresh sessions list', 'Actualizar lista de sesiones')}" aria-label="${L('Aggiorna', 'Refresh', 'Actualizar')}">↻</button>
                </div>
            </div>
            <div class="dim-small" style="margin-bottom:10px; line-height:1.45;">
                ${L(
                    'Controlla i dispositivi e i browser connessi al tuo account. Se hai lasciato una sessione aperta su un PC condiviso di ufficio o hangar, puoi chiuderla subito da remoto.',
                    'Review devices and browsers currently signed in to your account. If you left a session open on a shared office or hangar PC, revoke it remotely in one click.',
                    'Revisa los dispositivos y navegadores conectados a tu cuenta. Si dejaste una sesión abierta en un PC compartido de oficina o hangar, puedes cerrarla remotamente en un clic.'
                )}
            </div>
            <div id="prof-sess-list" class="sess-list">
                <div class="dim-small mono">${L('Caricamento sessioni...', 'Loading sessions...', 'Cargando sesiones...')}</div>
            </div>
        </div>

        <div class="panel" style="margin-top:14px;" id="prof-notify-panel">
            <div class="panel-header sess-panel-head">
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <span class="panel-label text-warn">${L('NOTIFICHE PUSH SCADENZE (NTFY · GOTIFY · TELEGRAM · DISCORD · WEBHOOK)', 'PUSH DEADLINE ALERTS (NTFY · GOTIFY · TELEGRAM · DISCORD · WEBHOOK)', 'ALERTAS PUSH DE VENCIMIENTOS (NTFY · GOTIFY · TELEGRAM · DISCORD · WEBHOOK)')}</span>
                    <span class="badge badge-dim" id="prof-ntf-badge">${L('DISATTIVE', 'DISABLED', 'DESACTIVADAS')}</span>
                </div>
                <span class="dim-small mono">SELF-HOSTED PUSH</span>
            </div>
            ${String(user.username || '').toLowerCase() === 'demo' ? `
                <div class="nt-att-demo-lock">
                    🔒 ${L('Notifiche push disabilitate sull\'account demo pubblico.', 'Push notifications are disabled on the public demo account.', 'Las notificaciones push están deshabilitadas en la cuenta demo pública.')}
                </div>
            ` : `
                <div id="prof-ntf-status"></div>
                <form id="prof-ntf-form" autocomplete="off">
                    <label class="check-row" style="margin-bottom:10px;">
                        <input type="checkbox" id="prof-ntf-enabled">
                        <span><strong>${L('Abilita avvisi automatici scadenze sul mio dispositivo', 'Enable automatic deadline push alerts to my device', 'Activar alertas push automáticas de vencimientos')}</strong></span>
                    </label>

                    <div class="form-grid-3">
                        <div class="field-group">
                            <label class="field-label" for="prof-ntf-provider">PROVIDER</label>
                            <select id="prof-ntf-provider" class="field-select">
                                <option value="ntfy">ntfy (ntfy.sh / Self-Hosted)</option>
                                <option value="gotify">Gotify (Self-Hosted)</option>
                                <option value="telegram">Telegram Bot</option>
                                <option value="discord">Discord Webhook</option>
                                <option value="webhook">Generic JSON Webhook</option>
                            </select>
                        </div>
                        <div class="field-group" id="prof-ntf-ep-wrap">
                            <label class="field-label" for="prof-ntf-endpoint" id="prof-ntf-ep-lbl">ENDPOINT URL *</label>
                            <input type="text" id="prof-ntf-endpoint" class="field-input" placeholder="https://ntfy.sh/my-avledger-topic">
                        </div>
                        <div class="field-group hidden" id="prof-ntf-tg-wrap">
                            <label class="field-label" for="prof-ntf-target">TELEGRAM CHAT ID *</label>
                            <input type="text" id="prof-ntf-target" class="field-input" placeholder="123456789">
                        </div>
                        <div class="field-group" id="prof-ntf-sec-wrap">
                            <label class="field-label" for="prof-ntf-secret" id="prof-ntf-sec-lbl">${L('TOKEN (OPZIONALE)', 'TOKEN (OPTIONAL)', 'TOKEN (OPCIONAL)')}</label>
                            <input type="password" id="prof-ntf-secret" class="field-input" placeholder="Bearer / Bot / App Token" autocomplete="new-password">
                        </div>
                    </div>

                    <div id="prof-ntf-clear-sec-wrap" class="hidden" style="margin-top:6px;">
                        <label class="check-row" style="font-size:11px; color:var(--warn);">
                            <input type="checkbox" id="prof-ntf-clear-sec">
                            <span>${L('Rimuovi token salvato', 'Remove saved token', 'Eliminar token guardado')}</span>
                        </label>
                    </div>

                    <div style="display:flex; flex-wrap:wrap; gap:14px; margin-top:10px;">
                        <label class="check-row">
                            <input type="checkbox" id="prof-ntf-certs" checked>
                            <span>${L('Certificati & AML (30 / 14 / 7 / 1g)', 'Certs & AML (30 / 14 / 7 / 1d)', 'Certificados y AML (30 / 14 / 7 / 1d)')}</span>
                        </label>
                        <label class="check-row">
                            <input type="checkbox" id="prof-ntf-tooling" checked>
                            <span>${L('Tarature Tooling (personali + org)', 'Tooling Calibrations (personal + org)', 'Calibraciones Tooling (personal + org)')}</span>
                        </label>
                        <label class="check-row">
                            <input type="checkbox" id="prof-ntf-recency" checked>
                            <span>${L('Avviso EASA Recency 6/24M (< 6 mesi)', 'EASA 6/24M Recency alert (< 6 mos)', 'Alerta Recency 6/24M (< 6 meses)')}</span>
                        </label>
                    </div>

                    <div class="dim-small" style="margin-top:8px; line-height:1.45;">
                        ${L(
                            'Controllo automatico ogni 6 ore con deduplicazione (ogni soglia viene inviata una sola volta, zero spam). Per sicurezza gli account standard richiedono endpoint HTTPS pubblici.',
                            'Checked automatically every 6 hours with milestone deduplication (each threshold alerts once, zero spam). Standard accounts require public HTTPS endpoints for SSRF protection.',
                            'Comprobación automática cada 6 horas sin duplicados (cada umbral avisa una sola vez, cero spam). Las cuentas estándar requieren endpoints HTTPS públicos por seguridad.'
                        )}
                    </div>

                    <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:12px;">
                        <button type="button" class="btn-ghost btn-sm" id="prof-ntf-test-btn">⚡ ${L('INVIA TEST', 'SEND TEST', 'ENVIAR PRUEBA')}</button>
                        <button type="submit" class="btn-primary btn-sm" id="prof-ntf-save-btn">💾 ${L('SALVA NOTIFICHE', 'SAVE ALERTS', 'GUARDAR ALERTAS')}</button>
                    </div>
                </form>
            `}
        </div>

        <div class="panel" style="margin-top:14px;">
            <div class="panel-header">
                <span class="panel-label text-ok">${L('PORTABILITÀ DATI & MIGRAZIONE ACCOUNT', 'DATA PORTABILITY & ACCOUNT MIGRATION', 'PORTABILIDAD DE DATOS Y MIGRACIÓN DE CUENTA')}</span>
                <span class="dim-small">ZIP / JSON · ANTI-LOCK-IN</span>
            </div>

            <div class="mig-grid">
                <!-- Export half -->
                <div class="mig-box">
                    <div class="mig-box-title">↓ ${L('ESPORTA I TUOI DATI (BACKUP / MIGRAZIONE)', 'EXPORT YOUR DATA (BACKUP / MIGRATION)', 'EXPORTAR TUS DATOS (COPIA / MIGRACIÓN)')}</div>
                    <div class="mig-box-desc">
                        ${L(
                            'Scarica tutto il tuo archivio (Profilo, Logbook, Flotta, Assessors, Note & Ref, Foto/PDF allegati, Certificati, Tooling e Roster) per conservarne una copia o migrare verso un altro server AVLedger.',
                            'Download your complete archive (Profile, Logbook, Fleet, Assessors, Notes & Ref, Photo/PDF attachments, Certs, Tooling & Roster) for personal backup or migrating to another AVLedger server.',
                            'Descarga todo tu archivo (Perfil, Logbook, Flota, Assessors, Notes & Ref, Fotos/PDF adjuntos, Certificados, Tooling y Roster) para respaldo o migración a otro servidor AVLedger.'
                        )}
                    </div>
                    <label class="check-row" style="margin-top:10px;">
                        <input type="checkbox" id="prof-export-shared">
                        <span>${L(
                            'Includi anche Note, Allegati e Tooling condivisi delle mie Organizzazioni',
                            'Also include shared Notes, Attachments & Tooling from my Organizations',
                            'Incluir también Notas, Adjuntos y Tooling compartidos de mis Organizaciones'
                        )}</span>
                    </label>
                    <div class="mig-btn-row">
                        <button type="button" class="btn-primary btn-sm" id="prof-export-zip-btn">↓ ${L('PACCHETTO MIGRAZIONE (.ZIP)', 'MIGRATION BUNDLE (.ZIP)', 'PAQUETE MIGRACIÓN (.ZIP)')}</button>
                        <button type="button" class="btn-ghost btn-sm" id="prof-export-json-btn">↓ ${L('SOLO DATI (.JSON)', 'DATA ONLY (.JSON)', 'SOLO DATOS (.JSON)')}</button>
                        ${(!ctx.isModuleAllowed || ctx.isModuleAllowed('logbook')) ? `<button type="button" class="btn-ghost btn-sm" id="prof-export-csv-btn">↓ ${L('LOGBOOK (.CSV)', 'LOGBOOK (.CSV)', 'LOGBOOK (.CSV)')}</button>` : ''}
                    </div>
                </div>

                <!-- Import half -->
                <div class="mig-box">
                    <div class="mig-box-title">↑ ${L('IMPORTA / MIGRA DA UN ALTRO SERVER', 'IMPORT / MIGRATE FROM ANOTHER SERVER', 'IMPORTAR / MIGRAR DESDE OTRO SERVIDOR')}</div>
                    <div class="mig-box-desc">
                        ${L(
                            'Ripristina un pacchetto <strong>.ZIP</strong> (dati + foto/PDF + link tra note rimappati automaticamente) oppure un file <strong>.JSON</strong> esportato da un\'altra istanza AVLedger.',
                            'Restore an AVLedger <strong>.ZIP</strong> migration bundle (data + photos/PDFs + auto-remapped inter-note links) or a standalone <strong>.JSON</strong> personal export.',
                            'Restaura un paquete de migración <strong>.ZIP</strong> (datos + fotos/PDF + enlaces entre notas remapeados) o una exportación personal <strong>.JSON</strong>.'
                        )}
                    </div>
                    ${String(user.username || '').toLowerCase() === 'demo' ? `
                        <div class="nt-att-demo-lock" style="margin-top:10px;">
                            🔒 ${L('Importazione migrazione disabilitata sull\'account demo pubblico.', 'Migration import is disabled on the public demo account.', 'La importación de migración está deshabilitada en la cuenta demo pública.')}
                        </div>
                    ` : `
                        <div class="mig-dropzone" id="prof-mig-drop">
                            <input type="file" id="prof-mig-file" class="hidden" accept=".zip,.json,application/zip,application/json">
                            <div class="mig-drop-row">
                                <button type="button" class="btn-ghost btn-sm" id="prof-mig-pick-btn">↑ ${L('SCEGLI FILE .ZIP / .JSON', 'CHOOSE .ZIP / .JSON FILE', 'ELEGIR ARCHIVO .ZIP / .JSON')}</button>
                                <span class="dim-small" id="prof-mig-fname">${L('oppure trascina qui il pacchetto di migrazione', 'or drop your migration bundle here', 'o arrastra aquí tu paquete de migración')}</span>
                            </div>
                        </div>
                        <div id="prof-mig-preview" class="hidden"></div>
                        <div id="prof-mig-controls" class="mig-controls hidden">
                            <div class="field-group" style="margin-top:8px;">
                                <label class="field-label" for="prof-mig-mode">${L('MODALITÀ IMPORTAZIONE', 'IMPORT MODE', 'MODO DE IMPORTACIÓN')}</label>
                                <select id="prof-mig-mode" class="field-select">
                                    <option value="merge" selected>${L('Unisci ai dati attuali (Consigliato — salta duplicati)', 'Merge with current data (Recommended — skips duplicates)', 'Combinar con datos actuales (Recomendado — omite duplicados)')}</option>
                                    <option value="replace">${L('Sostituisci tutti i miei dati personali (Migrazione pulita)', 'Replace all my personal data (Clean migration)', 'Reemplazar todos mis datos personales (Migración limpia)')}</option>
                                </select>
                            </div>
                            <div id="prof-mig-replace-warn" class="mig-replace-warn hidden">
                                ⚠ ${L('Attenzione: i tuoi dati personali attuali su questo account verranno sostituiti dal backup (le note/strumenti condivisi di altri colleghi nelle org non vengono toccati).', 'Warning: your current personal data on this account will be replaced by the backup (teammates\' shared org items are untouched).', 'Atención: tus datos personales actuales en esta cuenta serán reemplazados por la copia (los elementos compartidos de otros compañeros no se tocan).')}
                            </div>
                            <label class="check-row" style="margin-top:8px;">
                                <input type="checkbox" id="prof-mig-restore-prof" checked>
                                <span>${L('Ripristina anche Nome, Licenza AML, Organizzazione e default Logbook', 'Also restore Full Name, AML Licence, Organization & Logbook defaults', 'Restaurar también Nombre, Licencia AML, Organización y defaults del Logbook')}</span>
                            </label>
                            <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:10px;">
                                <button type="button" class="btn-ghost btn-sm" id="prof-mig-reset-btn">${L('ANNULLA', 'CANCEL', 'CANCELAR')}</button>
                                <button type="button" class="btn-amber btn-sm" id="prof-mig-run-btn">↑ ${L('AVVIA MIGRAZIONE / IMPORTA', 'RUN MIGRATION / IMPORT', 'INICIAR MIGRACIÓN / IMPORTAR')}</button>
                            </div>
                        </div>
                        <div id="prof-mig-error" class="error-msg"></div>
                        <div id="prof-mig-result"></div>
                    `}
                </div>
            </div>
        </div>

        <div class="panel" style="margin-top:14px;">
            <div class="panel-header">
                <span class="panel-label text-label">${L('PRIVACY, DATI PERSONALI & ACCOUNT (GDPR)', 'PRIVACY, PERSONAL DATA & ACCOUNT (GDPR)', 'PRIVACIDAD, DATOS PERSONALES Y CUENTA (RGPD)')}</span>
                <span class="dim-small">ART. 13 / 17 / 20</span>
            </div>

            <div class="gdpr-grid">
                <div class="mig-box">
                    <div class="mig-box-title">🔒 ${L('INFORMATIVA PRIVACY & ZERO TRACKER', 'PRIVACY NOTICE & ZERO TRACKING', 'AVISO DE PRIVACIDAD Y CERO RASTREO')}</div>
                    <div class="mig-box-desc">
                        ${L(
                            'AVLedger utilizza solo un cookie tecnico di sessione (<code>avledger_session</code>) senza analytics, pubblicità o CDN esterni. Puoi consultare titolare, tempi di conservazione dei backup e i tuoi diritti in qualsiasi momento.',
                            'AVLedger uses only one technical session cookie (<code>avledger_session</code>) with zero analytics, ads, or external CDNs. Review the data controller, backup retention window, and your GDPR rights at any time.',
                            'AVLedger usa una única cookie técnica de sesión (<code>avledger_session</code>) sin analíticas, publicidad ni CDN externos. Consulta el responsable, la retención de copias y tus derechos RGPD en cualquier momento.'
                        )}
                    </div>
                    <div class="mig-btn-row">
                        <button type="button" class="btn-ghost btn-sm" id="prof-open-privacy-btn">🔒 ${L('APRI INFORMATIVA PRIVACY', 'OPEN PRIVACY NOTICE', 'ABRIR AVISO DE PRIVACIDAD')}</button>
                    </div>
                </div>

                <div class="mig-box gdpr-danger-box">
                    <div class="mig-box-title text-crit">⚠ ${L('ZONA PERICOLOSA · ELIMINA IL MIO ACCOUNT', 'DANGER ZONE · DELETE MY ACCOUNT', 'ZONA DE PELIGRO · ELIMINAR MI CUENTA')}</div>
                    <div class="mig-box-desc">
                        ${L(
                            'Esercita il diritto alla cancellazione (Art. 17 GDPR): rimuove definitivamente il tuo account, Logbook, Note, allegati su disco, Certificati, Tooling, Roster e tutte le sessioni attive.',
                            'Exercise your Right to Erasure (GDPR Art. 17): permanently deletes your account, Logbook, Notes, disk attachments, Certs, Tooling, Roster, and all active sessions.',
                            'Ejerce tu derecho de supresión (Art. 17 RGPD): elimina permanentemente tu cuenta, Logbook, Notas, adjuntos en disco, Certificados, Tooling, Roster y todas las sesiones activas.'
                        )}
                    </div>
                    ${String(user.username || '').toLowerCase() === 'demo' ? `
                        <div class="nt-att-demo-lock" style="margin-top:10px;">
                            🔒 ${L('L\'account demo pubblico non può essere eliminato (si ripristina automaticamente).', 'The public demo account cannot be deleted (it resets automatically).', 'La cuenta demo pública no puede eliminarse (se restablece automáticamente).')}
                        </div>
                    ` : `
                        <div class="mig-btn-row">
                            <button type="button" class="btn-danger btn-sm" id="prof-delete-account-btn">🗑 ${L('ELIMINA IL MIO ACCOUNT', 'DELETE MY ACCOUNT', 'ELIMINAR MI CUENTA')}</button>
                        </div>
                    `}
                </div>
            </div>
        </div>

        ${adminContactHtml}
    `;

    document.getElementById('prof-logout-btn')?.addEventListener('click', () => ctx.logout());
    document.getElementById('prof-open-privacy-btn')?.addEventListener('click', () => openPrivacyModal({ forceModal: true }));
    document.getElementById('prof-delete-account-btn')?.addEventListener('click', () => {
        openDeleteAccountModal(user, () => ctx.onAccountDeleted?.());
    });
    document.getElementById('prof-export-zip-btn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        const incShared = document.getElementById('prof-export-shared')?.checked ? '1' : '0';
        const today = new Date().toISOString().slice(0, 10);
        if (btn) btn.disabled = true;
        try {
            await downloadFile(`/api/auth/export/bundle?include_shared=${incShared}`, `AVLedger_Migration_${today}.zip`);
            toast(L('Pacchetto migrazione ZIP scaricato', 'Migration ZIP bundle downloaded', 'Paquete de migración ZIP descargado'), 'ok');
        } catch (err) {
            toast(err.message || L('Errore export pacchetto ZIP', 'ZIP bundle export failed', 'Error al exportar el paquete ZIP'), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });
    document.getElementById('prof-export-json-btn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        const incShared = document.getElementById('prof-export-shared')?.checked ? '1' : '0';
        const today = new Date().toISOString().slice(0, 10);
        if (btn) btn.disabled = true;
        try {
            await downloadFile(`/api/auth/export/json?include_shared=${incShared}`, `AVLedger_Export_${today}.json`);
            toast(L('Export personale JSON scaricato', 'Personal JSON export downloaded', 'Exportación personal JSON descargada'), 'ok');
        } catch (err) {
            toast(err.message || L('Errore export dati', 'Data export failed', 'Error al exportar datos'), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });
    document.getElementById('prof-export-csv-btn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        const today = new Date().toISOString().slice(0, 10);
        if (btn) btn.disabled = true;
        try {
            await downloadFile('/api/logbook/export/csv', `AVLedger_Logbook_${today}.csv`);
            toast(L('Logbook CSV scaricato', 'Logbook CSV downloaded', 'Logbook CSV descargado'), 'ok');
        } catch (err) {
            toast(err.message || L('Errore export CSV', 'CSV export failed', 'Error al exportar CSV'), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    // Personal Migration Import Wizard (.zip / .json)
    const migFileEl = document.getElementById('prof-mig-file');
    const migDropEl = document.getElementById('prof-mig-drop');
    const migNameEl = document.getElementById('prof-mig-fname');
    const migPrevEl = document.getElementById('prof-mig-preview');
    const migCtrlEl = document.getElementById('prof-mig-controls');
    const migModeEl = document.getElementById('prof-mig-mode');
    const migWarnEl = document.getElementById('prof-mig-replace-warn');
    const migErrEl = document.getElementById('prof-mig-error');
    const migResEl = document.getElementById('prof-mig-result');
    const migRunBtn = document.getElementById('prof-mig-run-btn');
    let selectedMigFile = null;

    const resetMigrationUI = () => {
        selectedMigFile = null;
        if (migFileEl) migFileEl.value = '';
        if (migNameEl) migNameEl.textContent = L('oppure trascina qui il pacchetto di migrazione', 'or drop your migration bundle here', 'o arrastra aquí tu paquete de migración');
        migPrevEl?.classList.add('hidden');
        if (migPrevEl) migPrevEl.innerHTML = '';
        migCtrlEl?.classList.add('hidden');
        if (migErrEl) migErrEl.textContent = '';
    };

    const previewMigrationFile = async (f) => {
        if (!f) return;
        selectedMigFile = f;
        if (migErrEl) migErrEl.textContent = '';
        if (migResEl) migResEl.innerHTML = '';
        const sizeLabel = f.size >= 1024 * 1024 ? `${(f.size / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(f.size / 1024))} KB`;
        if (migNameEl) migNameEl.textContent = `${f.name} (${sizeLabel})`;
        if (migPrevEl) {
            migPrevEl.classList.remove('hidden');
            migPrevEl.innerHTML = `<div class="dim-small mono" style="padding:8px 0;">${L('ANALISI PACCHETTO IN CORSO...', 'ANALYZING MIGRATION ARCHIVE...', 'ANALIZANDO ARCHIVO DE MIGRACIÓN...')}</div>`;
        }
        migCtrlEl?.classList.add('hidden');

        try {
            const fd = new FormData();
            fd.append('file', f);
            const res = await fetch('/api/auth/import/preview', { method: 'POST', credentials: 'same-origin', body: fd });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

            const c = data.counts || {};
            const fmtBadge = data.format === 'zip'
                ? `<span class="badge badge-ok">ZIP BUNDLE</span>`
                : `<span class="badge">JSON EXPORT</span>`;
            const expDate = data.exported_at_utc ? String(data.exported_at_utc).slice(0, 10) : '—';
            const srcVer = data.app_version ? `v${data.app_version}` : '';
            const profBits = [data.profile?.full_name || data.profile?.username, data.profile?.licence_number].filter(Boolean).join(' · ');

            const chips = [
                `${c.logbook_entries || 0} ${L('Logbook', 'Logbook', 'Logbook')}`,
                `${c.aircraft || 0} ${L('Aeromobili', 'Aircraft', 'Aeronaves')}`,
                `${c.assessors || 0} Assessors`,
                `${c.notes || 0} ${L('Note', 'Notes', 'Notas')}`,
                `${data.format === 'zip' ? (data.bundled_attachments || 0) : 0} ${L('Allegati', 'Attachments', 'Adjuntos')}`,
                `${c.certs || 0} Certs`,
                `${c.tooling || 0} Tooling`,
                `${c.roster_shift_types || 0} ${L('Tipi turno', 'Shift types', 'Tipos turno')}`,
                `${c.roster_days || 0} ${L('Turni', 'Roster days', 'Turnos')}`,
            ].map(x => `<span class="badge badge-dim">${esc(x)}</span>`).join('');

            if (migPrevEl) {
                migPrevEl.innerHTML = `
                    <div class="mig-preview-card">
                        <div class="mig-prev-head">
                            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                                ${fmtBadge}
                                ${srcVer ? `<span class="mono dim-small">${esc(srcVer)}</span>` : ''}
                                <span class="mono dim-small">${esc(expDate)}</span>
                            </div>
                            ${profBits ? `<span class="mono text-label" style="font-size:10.5px;">${esc(profBits)}</span>` : ''}
                        </div>
                        <div class="mig-prev-chips">${chips}</div>
                        ${data.format === 'json' && ((c.note_attachments || 0) + (c.cert_attachments || 0) + (c.tool_attachments || 0)) > 0 ? `
                            <div class="dim-small" style="margin-top:6px; color:var(--warn);">
                                ⚠ ${L(`Questo file JSON contiene i metadati di ${(c.note_attachments || 0) + (c.cert_attachments || 0) + (c.tool_attachments || 0)} allegati ma non i file binari: per migrare anche foto e PDF usa il pacchetto .ZIP.`, `This JSON references ${(c.note_attachments || 0) + (c.cert_attachments || 0) + (c.tool_attachments || 0)} attachments without binary files: use the .ZIP bundle to migrate photos & PDFs.`, `Este JSON referencia ${(c.note_attachments || 0) + (c.cert_attachments || 0) + (c.tool_attachments || 0)} adjuntos sin los archivos binarios: usa el paquete .ZIP para migrar fotos y PDF.`)}
                            </div>
                        ` : ''}
                    </div>
                `;
            }
            migCtrlEl?.classList.remove('hidden');
        } catch (err) {
            selectedMigFile = null;
            if (migPrevEl) {
                migPrevEl.classList.add('hidden');
                migPrevEl.innerHTML = '';
            }
            if (migErrEl) migErrEl.textContent = err.message;
        }
    };

    document.getElementById('prof-mig-pick-btn')?.addEventListener('click', () => migFileEl?.click());
    migFileEl?.addEventListener('change', () => {
        if (migFileEl.files?.[0]) previewMigrationFile(migFileEl.files[0]);
    });
    if (migDropEl) {
        migDropEl.addEventListener('dragover', (e) => {
            e.preventDefault();
            migDropEl.classList.add('dragover');
        });
        migDropEl.addEventListener('dragleave', () => migDropEl.classList.remove('dragover'));
        migDropEl.addEventListener('drop', (e) => {
            e.preventDefault();
            migDropEl.classList.remove('dragover');
            if (e.dataTransfer?.files?.[0]) previewMigrationFile(e.dataTransfer.files[0]);
        });
    }
    migModeEl?.addEventListener('change', () => {
        migWarnEl?.classList.toggle('hidden', migModeEl.value !== 'replace');
    });
    document.getElementById('prof-mig-reset-btn')?.addEventListener('click', resetMigrationUI);

    migRunBtn?.addEventListener('click', async () => {
        if (!selectedMigFile) return;
        const mode = migModeEl?.value || 'merge';
        const restoreProf = document.getElementById('prof-mig-restore-prof')?.checked ? '1' : '0';

        if (mode === 'replace') {
            const ok = confirm(L(
                'Sostituire TUTTI i tuoi dati personali attuali su questo account con quelli del backup selezionato? L\'operazione non è annullabile.',
                'Replace ALL your current personal data on this account with the selected backup? This cannot be undone.',
                '¿Reemplazar TODOS tus datos personales actuales en esta cuenta con los de la copia seleccionada? Esta acción no se puede deshacer.'
            ));
            if (!ok) return;
        }

        if (migErrEl) migErrEl.textContent = '';
        const origLbl = migRunBtn.textContent;
        migRunBtn.disabled = true;
        migRunBtn.textContent = L('IMPORTAZIONE IN CORSO...', 'MIGRATING DATA...', 'IMPORTANDO DATOS...');

        try {
            const fd = new FormData();
            fd.append('file', selectedMigFile);
            fd.append('mode', mode);
            fd.append('restore_profile', restoreProf);
            const res = await fetch('/api/auth/import', { method: 'POST', credentials: 'same-origin', body: fd });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

            if (data.user) {
                ctx.setUser(data.user);
                const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
                setVal('p-fullname', data.user.full_name);
                setVal('p-licence', data.user.licence_number);
                setVal('p-org', data.user.organization);
                setVal('p-aircraft', data.user.default_aircraft);
                setVal('p-cat', data.user.default_category || 'B1.1');
                setVal('p-job', data.user.default_job_type || 'Line');
            }

            const imp = data.imported || {};
            const sk = data.skipped || {};
            const totalImp = Object.values(imp).reduce((a, b) => a + Number(b || 0), 0);
            const totalSk = Object.values(sk).reduce((a, b) => a + Number(b || 0), 0);

            if (migResEl) {
                migResEl.innerHTML = `
                    <div class="import-summary" style="margin-top:10px;">
                        <div>
                            <strong class="text-ok">✓ ${L('Migrazione completata!', 'Migration completed!', '¡Migración completada!')}</strong>
                            · <strong class="text-label">${totalImp}</strong> ${L('elementi importati', 'items imported', 'elementos importados')}
                            ${totalSk > 0 ? ` · <span class="dim">${totalSk} ${L('duplicati saltati', 'duplicates skipped', 'duplicados omitidos')}</span>` : ''}
                        </div>
                        <div class="dim-small" style="margin-top:4px;">
                            Logbook: +${imp.logbook_entries || 0} · ${L('Flotta', 'Fleet', 'Flota')}: +${imp.aircraft || 0} · Assessors: +${imp.assessors || 0} · ${L('Note', 'Notes', 'Notas')}: +${imp.notes || 0} · ${L('Allegati', 'Attachments', 'Adjuntos')}: +${(imp.note_attachments || 0) + (imp.cert_attachments || 0) + (imp.tool_attachments || 0)} · Certs: +${imp.certs || 0} · Tooling: +${imp.tooling || 0} · Roster: +${imp.roster_days || 0}
                        </div>
                    </div>
                `;
            }

            toast(L(`Migrazione completata (${totalImp} elementi importati)`, `Migration complete (${totalImp} items imported)`, `Migración completada (${totalImp} elementos importados)`), 'ok');
            resetMigrationUI();

            // Clear stale offline API cache and refresh sidebar module badges immediately
            try {
                if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
                    navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_API_CACHE' });
                }
                const ov = await apiFetch('/api/hub/overview');
                ctx.updateLogbookBadge?.(ov.logbook?.total_entries || 0);
                ctx.updateNotesBadge?.(ov.notes?.total || 0);
                if (ov.certs) ctx.updateCertsBadge?.(ov.certs);
                if (ov.tooling) ctx.updateToolingBadge?.(ov.tooling);
                const todaySh = (ov.roster?.today_shifts?.length ? ov.roster.today_shifts : (ov.roster?.today ? [ov.roster.today] : []));
                ctx.updateRosterBadge?.(todaySh.length ? todaySh.map(s => s.shift_code).join('+') : '—');
            } catch {
                // non-fatal UI refresh
            }
        } catch (err) {
            if (migErrEl) migErrEl.textContent = err.message;
        } finally {
            migRunBtn.disabled = false;
            migRunBtn.textContent = origLbl;
        }
    });
    document.getElementById('prof-copy-email-btn')?.addEventListener('click', async () => {
        if (!adminEmail) return;
        try {
            await navigator.clipboard.writeText(adminEmail);
            toast(`${L('Email copiata', 'Email copied', 'Email copiado')}: ${adminEmail}`, 'ok');
        } catch {
            toast(adminEmail, 'ok');
        }
    });

    document.getElementById('profile-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const msg = document.getElementById('profile-msg');
        msg.textContent = '';
        try {
            const res = await apiFetch('/api/auth/profile', {
                method: 'PUT',
                body: JSON.stringify({
                    full_name: document.getElementById('p-fullname').value.trim(),
                    licence_number: document.getElementById('p-licence').value.trim(),
                    organization: document.getElementById('p-org').value.trim(),
                    default_aircraft: document.getElementById('p-aircraft').value.trim(),
                    default_category: document.getElementById('p-cat').value.trim(),
                    default_job_type: document.getElementById('p-job').value.trim(),
                }),
            });
            ctx.setUser(res.user);
            toast(t('prof_saved'), 'ok');
            msg.textContent = t('prof_saved');
        } catch (err) {
            toast(err.message, 'error');
        }
    });

    document.getElementById('profile-pw-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const msg = document.getElementById('pw-msg');
        msg.className = 'error-msg';
        msg.textContent = '';

        const oldPassword = document.getElementById('p-old-pw').value;
        const newPassword = document.getElementById('p-new-pw').value;
        const conf = document.getElementById('p-conf-pw').value;
        if (newPassword !== conf) {
            msg.textContent = L('Le nuove password non coincidono', 'New passwords do not match', 'Las nuevas contraseñas no coinciden');
            return;
        }
        try {
            await apiFetch('/api/auth/change-password', {
                method: 'POST',
                body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
            });
            ev.target.reset();
            msg.className = 'success-msg';
            const okTxt = L('Password aggiornata', 'Password updated', 'Contraseña actualizada');
            msg.textContent = okTxt;
            toast(okTxt, 'ok');
            loadActiveSessions();
        } catch (err) {
            msg.textContent = err.message;
        }
    });

    // Active Sessions & Remote Logout
    const sessListEl = document.getElementById('prof-sess-list');
    const sessCountEl = document.getElementById('prof-sess-count');
    const sessRevokeAllBtn = document.getElementById('prof-sess-revoke-all');
    const sessRefreshBtn = document.getElementById('prof-sess-refresh');

    const deviceIconSVG = (type) => {
        if (type === 'mobile') {
            return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>';
        }
        if (type === 'tablet') {
            return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>';
        }
        if (type === 'desktop') {
            return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>';
        }
        return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>';
    };

    const formatSessTime = (iso) => {
        if (!iso) return '—';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return iso;
        const pad = (n) => String(n).padStart(2, '0');
        return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    const formatRelativeSeen = (iso, isCurrent) => {
        if (!iso) return '—';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return iso;
        const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
        if (isCurrent || diffSec < 120) {
            return L('Attivo ora', 'Active now', 'Activo ahora');
        }
        const mins = Math.floor(diffSec / 60);
        if (mins < 60) {
            return L(`${mins} min fa`, `${mins}m ago`, `hace ${mins} min`);
        }
        const hrs = Math.floor(mins / 60);
        if (hrs < 24) {
            return L(`${hrs} h fa`, `${hrs}h ago`, `hace ${hrs} h`);
        }
        const days = Math.floor(hrs / 24);
        if (days < 7) {
            return L(days === 1 ? '1 giorno fa' : `${days} giorni fa`, days === 1 ? '1 day ago' : `${days} days ago`, days === 1 ? 'hace 1 día' : `hace ${days} días`);
        }
        return formatSessTime(iso);
    };

    async function loadActiveSessions() {
        if (!sessListEl) return;
        try {
            const data = await apiFetch('/api/auth/sessions');
            const list = data.sessions || [];
            const otherCount = Number(data.other_count || 0);
            const isDemoRestricted = Boolean(data.demo_restricted);

            if (sessCountEl) {
                sessCountEl.textContent = isDemoRestricted
                    ? L('1 VISIBILE', '1 VISIBLE', '1 VISIBLE')
                    : `${list.length} ${L(list.length === 1 ? 'ATTIVA' : 'ATTIVE', list.length === 1 ? 'ACTIVE' : 'ACTIVE', list.length === 1 ? 'ACTIVA' : 'ACTIVAS')}`;
            }

            if (sessRevokeAllBtn) {
                const showBulk = !isDemoRestricted && otherCount > 0;
                sessRevokeAllBtn.classList.toggle('hidden', !showBulk);
                if (showBulk) {
                    sessRevokeAllBtn.textContent = `⏻ ${L(`DISCONNETTI ALTRI (${otherCount})`, `SIGN OUT OTHERS (${otherCount})`, `CERRAR OTROS (${otherCount})`)}`;
                }
            }

            if (list.length === 0) {
                sessListEl.innerHTML = `<div class="dim-small">${L('Nessuna sessione trovata.', 'No active sessions found.', 'No se encontraron sesiones activas.')}</div>`;
                return;
            }

            const rowsHtml = list.map(s => {
                const seenText = formatRelativeSeen(s.last_seen_at, s.is_current);
                const loginText = formatSessTime(s.created_at);
                const metaBits = [
                    `${L('Ultima attività', 'Last active', 'Última actividad')}: ${seenText}`,
                    s.ip_address ? `IP ${s.ip_address}` : '',
                    `${L('Accesso', 'Signed in', 'Inicio')}: ${loginText}`,
                ].filter(Boolean).join(' · ');

                return `
                    <div class="sess-row ${s.is_current ? 'is-current' : ''}">
                        <div class="sess-icon ${s.is_current ? 'is-current' : ''}">${deviceIconSVG(s.device_type)}</div>
                        <div class="sess-info">
                            <div class="sess-title-row">
                                <span class="sess-label">${esc(s.device_label || 'Browser')}</span>
                                ${s.is_current
                                    ? `<span class="badge badge-ok">● ${L('QUESTO DISPOSITIVO', 'THIS DEVICE', 'ESTE DISPOSITIVO')}</span>`
                                    : ''}
                            </div>
                            <div class="sess-meta mono tabular">${esc(metaBits)}</div>
                        </div>
                        <div class="sess-actions">
                            ${s.is_current
                                ? `<span class="dim-small mono text-ok">${L('CORRENTE', 'CURRENT', 'ACTUAL')}</span>`
                                : `<button type="button" class="btn-danger btn-sm" data-sess-revoke="${esc(s.id)}">${L('DISCONNETTI', 'SIGN OUT', 'CERRAR')}</button>`}
                        </div>
                    </div>
                `;
            }).join('');

            const demoNotice = isDemoRestricted ? `
                <div class="nt-att-demo-lock" style="margin-top:8px;">
                    🔒 ${L(
                        'Sull\'account demo pubblico le altre sessioni dei visitatori e gli indirizzi IP sono nascosti per privacy.',
                        'On the public demo account, other visitors\' sessions and IP addresses are hidden for privacy.',
                        'En la cuenta demo pública, las sesiones de otros visitantes y las direcciones IP se ocultan por privacidad.'
                    )}
                </div>
            ` : '';

            sessListEl.innerHTML = rowsHtml + demoNotice;

            sessListEl.querySelectorAll('[data-sess-revoke]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const sid = btn.dataset.sessRevoke;
                    if (!sid) return;
                    btn.disabled = true;
                    try {
                        await apiFetch(`/api/auth/sessions/${encodeURIComponent(sid)}`, { method: 'DELETE' });
                        toast(L('Dispositivo disconnesso', 'Device signed out', 'Dispositivo desconectado'), 'ok');
                        await loadActiveSessions();
                    } catch (err) {
                        toast(err.message || L('Errore revoca sessione', 'Failed to revoke session', 'Error al revocar la sesión'), 'error');
                        btn.disabled = false;
                    }
                });
            });
        } catch (err) {
            sessListEl.innerHTML = `<div class="error-msg">${esc(err.message)}</div>`;
        }
    }

    sessRefreshBtn?.addEventListener('click', () => loadActiveSessions());
    sessRevokeAllBtn?.addEventListener('click', async () => {
        const ok = confirm(L(
            'Disconnettere tutti gli altri dispositivi e browser collegati al tuo account? Questo dispositivo resterà connesso.',
            'Sign out all other devices and browsers connected to your account? This device will remain signed in.',
            '¿Cerrar sesión en todos los demás dispositivos y navegadores conectados a tu cuenta? Este dispositivo seguirá conectado.'
        ));
        if (!ok) return;
        sessRevokeAllBtn.disabled = true;
        try {
            const res = await apiFetch('/api/auth/sessions/revoke-others', { method: 'POST' });
            const n = Number(res.revoked || 0);
            toast(
                L(
                    n === 1 ? '1 altro dispositivo disconnesso' : `${n} altri dispositivi disconnessi`,
                    n === 1 ? '1 other device signed out' : `${n} other devices signed out`,
                    n === 1 ? '1 otro dispositivo desconectado' : `${n} otros dispositivos desconectados`
                ),
                'ok'
            );
            await loadActiveSessions();
        } catch (err) {
            toast(err.message || L('Errore disconnessione dispositivi', 'Failed to sign out other devices', 'Error al cerrar otros dispositivos'), 'error');
        } finally {
            sessRevokeAllBtn.disabled = false;
        }
    });

    // 2FA (TOTP Authenticator) management
    const totpBadgeEl = document.getElementById('prof-2fa-badge');
    const totpBodyEl = document.getElementById('prof-2fa-body');

    const copyTextSafe = async (txt) => {
        try {
            await navigator.clipboard.writeText(txt);
            return true;
        } catch {
            const ta = document.createElement('textarea');
            ta.value = txt;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            return ok;
        }
    };

    const showRecoveryCodesModal = (codes, isRegen = false) => {
        const list = Array.isArray(codes) ? codes : [];
        const plainTxt = [
            `AVLedger — 2FA Recovery Codes (${user.username || 'account'})`,
            `Generated: ${new Date().toISOString()}`,
            '',
            ...list,
            '',
            'Each recovery code can be used ONCE if you lose access to your authenticator app.',
        ].join('\n');

        openModal(`
            <div class="modal-card" style="max-width:500px;">
                <div class="modal-header">
                    <span class="panel-label text-ok" style="margin:0;">🔐 ${isRegen
                        ? L('NUOVI CODICI DI RECUPERO 2FA', 'NEW 2FA RECOVERY CODES', 'NUEVOS CÓDIGOS DE RECUPERACIÓN 2FA')
                        : L('2FA ATTIVATA · CODICI DI RECUPERO', '2FA ENABLED · RECOVERY CODES', '2FA ACTIVADA · CÓDIGOS DE RECUPERACIÓN')}</span>
                </div>
                <div class="modal-body">
                    <div class="priv-sec priv-sec-warn" style="margin-bottom:12px;">
                        <div class="priv-sec-title">⚠ ${L('SALVA QUESTI CODICI ORA', 'SAVE THESE CODES NOW', 'GUARDA ESTOS CÓDIGOS AHORA')}</div>
                        <p>${L(
                            'Questi <strong>8 codici monouso</strong> vengono mostrati una sola volta. Conservali in un password manager o in un posto sicuro: ti permetteranno di accedere se perdi lo smartphone.',
                            'These <strong>8 single-use codes</strong> are shown only once. Store them in a password manager or safe place so you can sign in if you lose your phone.',
                            'Estos <strong>8 códigos de un solo uso</strong> se muestran una sola vez. Guárdalos en un gestor de contraseñas o lugar seguro para acceder si pierdes tu teléfono.'
                        )}</p>
                    </div>
                    <div class="totp-rc-grid mono tabular">
                        ${list.map(c => `<div class="totp-rc-item">${esc(c)}</div>`).join('')}
                    </div>
                    <div class="mig-btn-row" style="margin-top:12px;">
                        <button type="button" class="btn-ghost btn-sm" id="totp-rc-copy">📋 ${L('COPIA TUTTI', 'COPY ALL', 'COPIAR TODOS')}</button>
                        <button type="button" class="btn-ghost btn-sm" id="totp-rc-dl">↓ ${L('SCARICA .TXT', 'DOWNLOAD .TXT', 'DESCARGAR .TXT')}</button>
                    </div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-primary btn-sm" id="totp-rc-done">${L('LI HO SALVATI', 'I HAVE SAVED THEM', 'LOS HE GUARDADO')}</button>
                </div>
            </div>
        `);

        document.getElementById('totp-rc-done')?.addEventListener('click', closeModal);
        document.getElementById('totp-rc-copy')?.addEventListener('click', async () => {
            if (await copyTextSafe(list.join('\n'))) {
                toast(L('Codici di recupero copiati', 'Recovery codes copied', 'Códigos de recuperación copiados'), 'ok');
            }
        });
        document.getElementById('totp-rc-dl')?.addEventListener('click', () => {
            const blob = new Blob([plainTxt], { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `AVLedger_2FA_Recovery_Codes_${(user.username || 'user').replace(/[^a-zA-Z0-9._-]/g, '_')}.txt`;
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 30000);
        });
    };

    const open2FASetupWizard = async () => {
        let setup;
        try {
            setup = await apiFetch('/api/auth/2fa/setup', { method: 'POST' });
        } catch (err) {
            toast(err.message || L('Errore avvio configurazione 2FA', 'Failed to start 2FA setup', 'Error al iniciar la configuración 2FA'), 'error');
            return;
        }

        openModal(`
            <div class="modal-card" style="max-width:520px;">
                <div class="modal-header">
                    <span class="panel-label text-label" style="margin:0;">🔐 ${L('CONFIGURA 2FA (AUTHENTICATOR)', 'SET UP 2FA (AUTHENTICATOR)', 'CONFIGURAR 2FA (AUTHENTICATOR)')}</span>
                </div>
                <form id="totp-enable-form">
                    <div class="modal-body">
                        <div class="dim-small" style="margin-bottom:10px; line-height:1.45;">
                            ${L(
                                '<strong>1.</strong> Scansiona il QR code con Google Authenticator, Apple Passwords, Bitwarden, 1Password, Aegis o Authy:',
                                '<strong>1.</strong> Scan this QR code with Google Authenticator, Apple Passwords, Bitwarden, 1Password, Aegis, or Authy:',
                                '<strong>1.</strong> Escanea este código QR con Google Authenticator, Apple Passwords, Bitwarden, 1Password, Aegis o Authy:'
                            )}
                        </div>
                        <div class="totp-qr-wrap">
                            <div class="totp-qr-frame" id="totp-qr-slot"></div>
                        </div>
                        <div class="totp-secret-box">
                            <div class="dim-small" style="margin-bottom:4px;">${L('Oppure inserisci manualmente questa chiave (TOTP · SHA1 · 30s):', 'Or enter this key manually (TOTP · SHA1 · 30s):', 'O introduce esta clave manualmente (TOTP · SHA1 · 30s):')}</div>
                            <div class="totp-secret-row">
                                <code class="totp-secret-code mono">${esc(setup.formatted_secret || setup.secret)}</code>
                                <button type="button" class="btn-ghost btn-sm" id="totp-copy-secret">${L('COPIA', 'COPY', 'COPIAR')}</button>
                            </div>
                        </div>
                        <div class="field-group" style="margin-top:12px;">
                            <label class="field-label" for="totp-enable-code">${L('2. INSERISCI IL CODICE A 6 CIFRE GENERATO DALL\'APP', '2. ENTER THE 6-DIGIT CODE FROM YOUR APP', '2. INTRODUCE EL CÓDIGO DE 6 DÍGITOS DE TU APP')}</label>
                            <input type="text" id="totp-enable-code" class="field-input totp-code-input tabular" autocomplete="one-time-code" inputmode="numeric" maxlength="10" required placeholder="000 000">
                        </div>
                        <div id="totp-enable-err" class="error-msg"></div>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn-ghost" id="totp-setup-cancel">${L('ANNULLA', 'CANCEL', 'CANCELAR')}</button>
                        <button type="submit" class="btn-primary" id="totp-enable-submit">✓ ${L('VERIFICA E ATTIVA 2FA', 'VERIFY & ENABLE 2FA', 'VERIFICAR Y ACTIVAR 2FA')}</button>
                    </div>
                </form>
            </div>
        `);

        const qrSlot = document.getElementById('totp-qr-slot');
        if (qrSlot) qrSlot.innerHTML = setup.qr_svg || '';

        document.getElementById('totp-setup-cancel')?.addEventListener('click', closeModal);
        document.getElementById('totp-copy-secret')?.addEventListener('click', async () => {
            if (await copyTextSafe(setup.secret || '')) {
                toast(L('Chiave segreta copiata', 'Secret key copied', 'Clave secreta copiada'), 'ok');
            }
        });

        const errEl = document.getElementById('totp-enable-err');
        const subBtn = document.getElementById('totp-enable-submit');
        document.getElementById('totp-enable-form')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            if (errEl) errEl.textContent = '';
            const code = (document.getElementById('totp-enable-code')?.value || '').trim();
            if (!code) return;
            if (subBtn) subBtn.disabled = true;
            try {
                const res = await apiFetch('/api/auth/2fa/enable', {
                    method: 'POST',
                    body: JSON.stringify({ code }),
                });
                if (ctx.user) ctx.user.totp_enabled = true;
                closeModal();
                toast(L('Autenticazione 2FA attivata!', 'Two-factor authentication enabled!', '¡Autenticación 2FA activada!'), 'ok');
                await load2FAStatus();
                showRecoveryCodesModal(res.recovery_codes || [], false);
            } catch (err) {
                if (errEl) errEl.textContent = err.message;
                if (subBtn) subBtn.disabled = false;
            }
        });

        setTimeout(() => document.getElementById('totp-enable-code')?.focus(), 30);
    };

    const open2FAVerifyActionModal = (mode) => {
        const isDisable = mode === 'disable';
        openModal(`
            <div class="modal-card" style="max-width:460px;">
                <div class="modal-header">
                    <span class="panel-label ${isDisable ? 'text-crit' : 'text-label'}" style="margin:0;">${isDisable
                        ? `⚠ ${L('DISATTIVA 2FA', 'DISABLE 2FA', 'DESACTIVAR 2FA')}`
                        : `↻ ${L('RIGENERA CODICI DI RECUPERO', 'REGENERATE RECOVERY CODES', 'REGENERAR CÓDIGOS DE RECUPERACIÓN')}`}</span>
                </div>
                <form id="totp-act-form">
                    <div class="modal-body">
                        <div class="dim-small" style="margin-bottom:12px; line-height:1.45;">
                            ${isDisable
                                ? L('Per sicurezza conferma con la password attuale e un codice 2FA (oppure uno dei tuoi codici di recupero).', 'For security, confirm with your current password and a 2FA code (or one of your recovery codes).', 'Por seguridad, confirma con tu contraseña actual y un código 2FA (o un código de recuperación).')
                                : L('Verranno generati 8 nuovi codici monouso e tutti i codici di recupero precedenti saranno invalidati immediatamente.', '8 new single-use codes will be generated and all previous recovery codes will be invalidated immediately.', 'Se generarán 8 nuevos códigos de un solo uso y todos los anteriores quedarán invalidados de inmediato.')}
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="totp-act-pw">${L('PASSWORD ATTUALE', 'CURRENT PASSWORD', 'CONTRASEÑA ACTUAL')}</label>
                            <input type="password" id="totp-act-pw" class="field-input" autocomplete="current-password" required placeholder="••••••••">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="totp-act-code">${isDisable
                                ? L('CODICE 2FA O DI RECUPERO', '2FA OR RECOVERY CODE', 'CÓDIGO 2FA O DE RECUPERACIÓN')
                                : L('CODICE 2FA (6 CIFRE)', '2FA CODE (6 DIGITS)', 'CÓDIGO 2FA (6 DÍGITOS)')}</label>
                            <input type="text" id="totp-act-code" class="field-input totp-code-input tabular" autocomplete="one-time-code" inputmode="${isDisable ? 'text' : 'numeric'}" maxlength="16" required placeholder="000 000">
                        </div>
                        <div id="totp-act-err" class="error-msg"></div>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn-ghost" id="totp-act-cancel">${L('ANNULLA', 'CANCEL', 'CANCELAR')}</button>
                        <button type="submit" class="${isDisable ? 'btn-danger' : 'btn-primary'}" id="totp-act-submit">${isDisable
                            ? L('DISATTIVA 2FA', 'DISABLE 2FA', 'DESACTIVAR 2FA')
                            : L('GENERA NUOVI CODICI', 'GENERATE NEW CODES', 'GENERAR NUEVOS CÓDIGOS')}</button>
                    </div>
                </form>
            </div>
        `);

        document.getElementById('totp-act-cancel')?.addEventListener('click', closeModal);

        const errEl = document.getElementById('totp-act-err');
        const subBtn = document.getElementById('totp-act-submit');
        document.getElementById('totp-act-form')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            if (errEl) errEl.textContent = '';
            const password = document.getElementById('totp-act-pw')?.value || '';
            const code = (document.getElementById('totp-act-code')?.value || '').trim();
            if (subBtn) subBtn.disabled = true;
            try {
                if (isDisable) {
                    await apiFetch('/api/auth/2fa/disable', {
                        method: 'POST',
                        body: JSON.stringify({ password, code }),
                    });
                    if (ctx.user) ctx.user.totp_enabled = false;
                    closeModal();
                    toast(L('Autenticazione 2FA disattivata', 'Two-factor authentication disabled', 'Autenticación 2FA desactivada'), 'warn');
                    await load2FAStatus();
                } else {
                    const res = await apiFetch('/api/auth/2fa/recovery-codes', {
                        method: 'POST',
                        body: JSON.stringify({ password, code }),
                    });
                    closeModal();
                    await load2FAStatus();
                    showRecoveryCodesModal(res.recovery_codes || [], true);
                }
            } catch (err) {
                if (errEl) errEl.textContent = err.message;
                if (subBtn) subBtn.disabled = false;
            }
        });
        setTimeout(() => document.getElementById('totp-act-pw')?.focus(), 30);
    };

    async function load2FAStatus() {
        if (!totpBodyEl) return;
        try {
            const st = await apiFetch('/api/auth/2fa/status');
            const isDemo = Boolean(st.demo_restricted);
            const enabled = Boolean(st.enabled);
            const rem = Number(st.remaining_recovery_codes || 0);

            if (totpBadgeEl) {
                totpBadgeEl.className = `badge ${enabled ? 'badge-ok' : 'badge-dim'}`;
                totpBadgeEl.textContent = isDemo
                    ? L('DISABILITATA (DEMO)', 'DISABLED (DEMO)', 'DESHABILITADA (DEMO)')
                    : (enabled
                        ? `● ${L('ATTIVA', 'ENABLED', 'ACTIVA')}`
                        : L('NON ATTIVA', 'DISABLED', 'INACTIVA'));
            }

            if (isDemo) {
                totpBodyEl.innerHTML = `
                    <div class="nt-att-demo-lock">
                        🔒 ${L('L\'autenticazione 2FA è disabilitata sull\'account demo pubblico.', 'Two-factor authentication is disabled on the public demo account.', 'La autenticación 2FA está deshabilitada en la cuenta demo pública.')}
                    </div>
                `;
                return;
            }

            if (!enabled) {
                totpBodyEl.innerHTML = `
                    <div class="totp-status-row">
                        <div class="dim-small" style="line-height:1.5; max-width:680px;">
                            ${L(
                                'Aggiungi un secondo livello di sicurezza al tuo account con un\'app Authenticator (Google Authenticator, Apple Passwords, Bitwarden, 1Password, Aegis o Authy). Include 8 codici di recupero monouso.',
                                'Add a second layer of security to your account using an Authenticator app (Google Authenticator, Apple Passwords, Bitwarden, 1Password, Aegis, or Authy). Includes 8 single-use recovery codes.',
                                'Añade una segunda capa de seguridad a tu cuenta con una app Authenticator (Google Authenticator, Apple Passwords, Bitwarden, 1Password, Aegis o Authy). Incluye 8 códigos de recuperación de un solo uso.'
                            )}
                        </div>
                        <div class="totp-status-actions">
                            <button type="button" class="btn-primary btn-sm" id="prof-2fa-enable-btn">🔐 ${L('ATTIVA 2FA', 'ENABLE 2FA', 'ACTIVAR 2FA')}</button>
                        </div>
                    </div>
                `;
                document.getElementById('prof-2fa-enable-btn')?.addEventListener('click', open2FASetupWizard);
                return;
            }

            const rcBadgeCls = rem <= 2 ? 'badge-warn' : 'badge-dim';
            totpBodyEl.innerHTML = `
                <div class="totp-status-row">
                    <div style="display:flex; flex-direction:column; gap:6px; min-width:0;">
                        <div class="dim-small" style="line-height:1.45;">
                            ${L(
                                'Il tuo account è protetto da autenticazione a due fattori (TOTP). Ad ogni nuovo accesso verrà richiesto un codice a 6 cifre.',
                                'Your account is protected by two-factor authentication (TOTP). Each new sign-in requires a 6-digit code.',
                                'Tu cuenta está protegida con autenticación en dos pasos (TOTP). Cada nuevo acceso requerirá un código de 6 dígitos.'
                            )}
                        </div>
                        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                            <span class="badge ${rcBadgeCls} tabular">${rem}/8 ${L('CODICI DI RECUPERO DISPONIBILI', 'RECOVERY CODES REMAINING', 'CÓDIGOS DE RECUPERACIÓN RESTANTES')}</span>
                            ${rem <= 2 ? `<span class="dim-small text-warn">${L('Consigliato rigenerarli ora', 'Recommended to regenerate now', 'Recomendado regenerarlos ahora')}</span>` : ''}
                        </div>
                    </div>
                    <div class="totp-status-actions">
                        <button type="button" class="btn-ghost btn-sm" id="prof-2fa-regen-btn">↻ ${L('RIGENERA CODICI', 'REGENERATE CODES', 'REGENERAR CÓDIGOS')}</button>
                        <button type="button" class="btn-danger btn-sm" id="prof-2fa-disable-btn">${L('DISATTIVA 2FA', 'DISABLE 2FA', 'DESACTIVAR 2FA')}</button>
                    </div>
                </div>
            `;
            document.getElementById('prof-2fa-regen-btn')?.addEventListener('click', () => open2FAVerifyActionModal('regen'));
            document.getElementById('prof-2fa-disable-btn')?.addEventListener('click', () => open2FAVerifyActionModal('disable'));
        } catch (err) {
            totpBodyEl.innerHTML = `<div class="error-msg">${esc(err.message)}</div>`;
        }
    }

    // Per-user Active Modules toggle panel (respecting Admin instance policy)
    const modsGridEl = document.getElementById('prof-mods-grid');
    const modsCountEl = document.getElementById('prof-mods-count');
    const modsEnableAllBtn = document.getElementById('prof-mods-enable-all');
    const isDemoUser = String(user.username || '').toLowerCase() === 'demo';

    const saveUserDisabledModules = async (nextDisabled) => {
        if (isDemoUser) {
            ctx.setUserDisabledModules?.(nextDisabled);
            renderUserModulesPanel();
            return;
        }
        try {
            const res = await apiFetch('/api/auth/modules', {
                method: 'PUT',
                body: JSON.stringify({ disabled_modules: nextDisabled }),
            });
            ctx.setUserDisabledModules?.(res.disabled_modules || nextDisabled);
            if (Array.isArray(res.instance_disabled_modules)) {
                ctx.setInstanceDisabledModules?.(res.instance_disabled_modules);
            }
            renderUserModulesPanel();
            toast(L('Preferenze moduli aggiornate', 'Module preferences updated', 'Preferencias de módulos actualizadas'), 'ok');
        } catch (err) {
            toast(err.message || L('Errore salvataggio moduli', 'Failed to save modules', 'Error al guardar módulos'), 'error');
            renderUserModulesPanel();
        }
    };

    const renderUserModulesPanel = () => {
        if (!modsGridEl) return;
        const catalog = ctx.moduleCatalog?.() || [];
        const instDis = new Set(ctx.instanceDisabledModules?.() || []);
        const userDis = new Set(ctx.userDisabledModules?.() || []);
        const allowedList = catalog.filter(m => !instDis.has(m.id));
        const enabledCount = allowedList.filter(m => !userDis.has(m.id)).length;
        const anyUserHidden = allowedList.some(m => userDis.has(m.id));

        if (modsCountEl) {
            modsCountEl.textContent = `${enabledCount}/${allowedList.length} ${L('ATTIVI', 'ACTIVE', 'ACTIVOS')}`;
        }
        modsEnableAllBtn?.classList.toggle('hidden', !anyUserHidden);

        modsGridEl.innerHTML = catalog.map(m => {
            const lockedByAdmin = instDis.has(m.id);
            const active = !lockedByAdmin && !userDis.has(m.id);
            return `
                <label class="mod-toggle-card ${active ? 'is-on' : 'is-off'} ${lockedByAdmin ? 'is-locked' : ''}">
                    <div class="mod-toggle-icon">${m.icon}</div>
                    <div class="mod-toggle-info">
                        <div class="mod-toggle-head">
                            <span class="mod-toggle-name">${esc(L(m.nameIT, m.nameEN, m.nameES))}</span>
                            <span class="mod-toggle-code mono">${esc(m.code)}</span>
                        </div>
                        <div class="mod-toggle-desc">${esc(L(m.descIT, m.descEN, m.descES))}</div>
                        ${lockedByAdmin ? `<div class="mod-toggle-lock mono">🔒 ${L('DISABILITATO DALL\'ADMIN', 'DISABLED BY ADMIN', 'DESHABILITADO POR ADMIN')}</div>` : ''}
                    </div>
                    <span class="avl-switch">
                        <input type="checkbox" data-user-mod="${esc(m.id)}" ${active ? 'checked' : ''} ${lockedByAdmin ? 'disabled' : ''}>
                        <span class="avl-switch-track"></span>
                    </span>
                </label>
            `;
        }).join('');

        modsGridEl.querySelectorAll('input[data-user-mod]').forEach(cb => {
            cb.addEventListener('change', async () => {
                const modId = cb.dataset.userMod;
                const next = new Set(ctx.userDisabledModules?.() || []);
                if (cb.checked) next.delete(modId);
                else next.add(modId);
                cb.disabled = true;
                await saveUserDisabledModules(Array.from(next));
            });
        });
    };

    modsEnableAllBtn?.addEventListener('click', () => saveUserDisabledModules([]));
    renderUserModulesPanel();

    if (params?.section === 'modules') {
        requestAnimationFrame(() => {
            document.getElementById('prof-modules-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
    }

    const initUserNotifyPanel = () => {
        const form = document.getElementById('prof-ntf-form');
        if (!form) return;
        const provEl = document.getElementById('prof-ntf-provider');
        const epWrap = document.getElementById('prof-ntf-ep-wrap');
        const epLbl = document.getElementById('prof-ntf-ep-lbl');
        const epEl = document.getElementById('prof-ntf-endpoint');
        const tgWrap = document.getElementById('prof-ntf-tg-wrap');
        const secWrap = document.getElementById('prof-ntf-sec-wrap');
        const secLbl = document.getElementById('prof-ntf-sec-lbl');
        const secEl = document.getElementById('prof-ntf-secret');
        let hasSavedSecret = false;

        const syncProviderFields = () => {
            const p = provEl?.value || 'ntfy';
            const isTG = p === 'telegram';
            const isDiscord = p === 'discord';
            epWrap?.classList.toggle('hidden', isTG);
            tgWrap?.classList.toggle('hidden', !isTG);
            secWrap?.classList.toggle('hidden', isDiscord);
            if (epLbl && epEl) {
                if (p === 'ntfy') {
                    epLbl.textContent = 'NTFY TOPIC URL *';
                    epEl.placeholder = 'https://ntfy.sh/my-avledger-topic';
                } else if (p === 'gotify') {
                    epLbl.textContent = 'GOTIFY SERVER URL *';
                    epEl.placeholder = 'https://gotify.example.com';
                } else if (p === 'discord') {
                    epLbl.textContent = 'DISCORD WEBHOOK URL *';
                    epEl.placeholder = 'https://discord.com/api/webhooks/...';
                } else {
                    epLbl.textContent = 'WEBHOOK URL *';
                    epEl.placeholder = 'https://hooks.example.com/avledger';
                }
            }
            if (secLbl && secEl) {
                if (p === 'telegram') {
                    secLbl.textContent = 'BOT TOKEN *';
                } else if (p === 'gotify') {
                    secLbl.textContent = 'GOTIFY APP TOKEN *';
                } else {
                    secLbl.textContent = L('BEARER TOKEN (OPZ.)', 'BEARER TOKEN (OPT.)', 'BEARER TOKEN (OPC.)');
                }
                secEl.placeholder = hasSavedSecret
                    ? L('•••••••• (salvato — lascia vuoto per mantenere)', '•••••••• (saved — leave blank to keep)', '•••••••• (guardado — dejar vacío para mantener)')
                    : (p === 'telegram' ? '123456:ABC-DEF...' : 'Token');
            }
        };

        const readPayload = () => ({
            enabled: Boolean(document.getElementById('prof-ntf-enabled')?.checked),
            provider: provEl?.value || 'ntfy',
            endpoint: (epEl?.value || '').trim(),
            target: (document.getElementById('prof-ntf-target')?.value || '').trim(),
            secret: (secEl?.value || '').trim(),
            clear_secret: Boolean(document.getElementById('prof-ntf-clear-sec')?.checked),
            notify_certs: Boolean(document.getElementById('prof-ntf-certs')?.checked),
            notify_tooling: Boolean(document.getElementById('prof-ntf-tooling')?.checked),
            notify_recency: Boolean(document.getElementById('prof-ntf-recency')?.checked),
        });

        const applyCfg = (cfg = {}) => {
            hasSavedSecret = Boolean(cfg.has_secret);
            const enEl = document.getElementById('prof-ntf-enabled');
            if (enEl) enEl.checked = Boolean(cfg.enabled);
            if (provEl) provEl.value = cfg.provider || 'ntfy';
            if (epEl) epEl.value = cfg.endpoint || '';
            const tgEl = document.getElementById('prof-ntf-target');
            if (tgEl) tgEl.value = cfg.target || '';
            if (secEl) secEl.value = '';
            const cEl = document.getElementById('prof-ntf-certs');
            if (cEl) cEl.checked = cfg.notify_certs !== false;
            const tEl = document.getElementById('prof-ntf-tooling');
            if (tEl) tEl.checked = cfg.notify_tooling !== false;
            const rEl = document.getElementById('prof-ntf-recency');
            if (rEl) rEl.checked = cfg.notify_recency !== false;

            const clearWrap = document.getElementById('prof-ntf-clear-sec-wrap');
            const clearCb = document.getElementById('prof-ntf-clear-sec');
            if (clearWrap) clearWrap.classList.toggle('hidden', !hasSavedSecret);
            if (clearCb) clearCb.checked = false;

            syncProviderFields();

            const badge = document.getElementById('prof-ntf-badge');
            if (badge) {
                if (cfg.enabled && cfg.configured) {
                    badge.className = 'badge badge-ok';
                    badge.textContent = `● ${L('ATTIVE', 'ACTIVE', 'ACTIVAS')} · ${(cfg.provider || 'ntfy').toUpperCase()}`;
                } else if (cfg.configured) {
                    badge.className = 'badge badge-warn';
                    badge.textContent = L('IN PAUSA', 'PAUSED', 'EN PAUSA');
                } else {
                    badge.className = 'badge badge-dim';
                    badge.textContent = L('DISATTIVE', 'DISABLED', 'DESACTIVADAS');
                }
            }

            const stEl = document.getElementById('prof-ntf-status');
            if (stEl) {
                if (cfg.last_error) {
                    stEl.innerHTML = `<div class="cloud-status-box is-err"><span class="mono text-crit" style="font-size:10.5px; font-weight:700;">✕ ${L('ULTIMO ERRORE', 'LAST ERROR', 'ÚLTIMO ERROR')}:</span><span class="dim-small">${esc(cfg.last_error)}</span></div>`;
                } else if (cfg.last_sent_at) {
                    stEl.innerHTML = `<div class="cloud-status-box is-ok"><span class="mono text-ok" style="font-size:10.5px; font-weight:700;">✓ ${L('ULTIMO AVVISO INVIATO', 'LAST ALERT SENT', 'ÚLTIMA ALERTA ENVIADA')}:</span><span class="dim-small">${esc(cfg.last_sent_at.slice(0, 16).replace('T', ' '))} UTC</span></div>`;
                } else {
                    stEl.innerHTML = '';
                }
            }
        };

        provEl?.addEventListener('change', syncProviderFields);

        document.getElementById('prof-ntf-test-btn')?.addEventListener('click', async (ev) => {
            const btn = ev.currentTarget;
            if (btn) btn.disabled = true;
            try {
                await apiFetch('/api/notify/test', {
                    method: 'POST',
                    body: JSON.stringify(readPayload()),
                });
                toast(L('✓ Notifica di test inviata!', '✓ Test notification sent!', '✓ ¡Notificación de prueba enviada!'), 'ok');
                document.querySelector('#prof-ntf-status .cloud-status-box.is-err')?.remove();
            } catch (err) {
                toast(err.message, 'error');
            } finally {
                if (btn) btn.disabled = false;
            }
        });

        form.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const btn = document.getElementById('prof-ntf-save-btn');
            if (btn) btn.disabled = true;
            try {
                const res = await apiFetch('/api/notify/config', {
                    method: 'PUT',
                    body: JSON.stringify(readPayload()),
                });
                applyCfg(res.config || {});
                toast(L('Impostazioni notifiche salvate', 'Notification settings saved', 'Ajustes de notificaciones guardados'), 'ok');
            } catch (err) {
                toast(err.message, 'error');
            } finally {
                if (btn) btn.disabled = false;
            }
        });

        apiFetch('/api/notify/config')
            .then(res => applyCfg(res.config || {}))
            .catch(() => {});
    };

    load2FAStatus();
    loadActiveSessions();
    initUserNotifyPanel();
}
