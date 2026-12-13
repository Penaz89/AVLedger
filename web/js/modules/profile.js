import { apiFetch, downloadFile, esc, toast } from '../api.js';
import { COMMON_AIRCRAFT, EASA_CATEGORIES, JOB_TYPES } from '../ata.js';
import { t, L, langPickerHTML } from '../i18n.js';

export async function renderProfile(root, ctx) {
    const user = ctx.user || {};
    let savedAircraft = [];
    try {
        const res = await apiFetch('/api/logbook/aircraft');
        savedAircraft = (res.aircraft || []).map(a => a.label);
    } catch {
        // ignore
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
    root.innerHTML = `
        <div class="header-bar">
            <div>
                <div class="header-title">${esc(t('prof_title'))}</div>
                <div class="header-sub">${esc(t('prof_sub'))}</div>
            </div>
            <div class="header-actions">
                <span class="badge ${roleBadgeCls}">${roleTag} · ${esc(user.username)}</span>
                <div class="theme-segmented" role="group" aria-label="${L('Tema display', 'Display theme', 'Tema de pantalla')}">
                    <button type="button" class="theme-seg-btn ${curTheme === 'dark' ? 'active' : ''}" data-set-theme="dark" aria-pressed="${curTheme === 'dark' ? 'true' : 'false'}">☾ ${L('NOTTE', 'NIGHT', 'NOCHE')}</button>
                    <button type="button" class="theme-seg-btn ${curTheme === 'day' ? 'active' : ''}" data-set-theme="day" aria-pressed="${curTheme === 'day' ? 'true' : 'false'}">☀ ${L('GIORNO', 'DAYLIGHT', 'DÍA')}</button>
                </div>
                ${langPickerHTML()}
                <button type="button" class="btn-ghost btn-sm" id="prof-logout-btn">${esc(t('btn_logout'))}</button>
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

        <div class="panel" style="margin-top:14px;">
            <div class="panel-header">
                <span class="panel-label text-ok">${L('PORTABILITÀ DATI & EXPORT PERSONALE', 'DATA PORTABILITY & PERSONAL EXPORT', 'PORTABILIDAD DE DATOS Y EXPORTACIÓN PERSONAL')}</span>
                <span class="dim-small">JSON · ANTI-LOCK-IN</span>
            </div>
            <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px;">
                <div style="min-width:0; flex:1 1 280px;">
                    <div style="font-size:12.5px; color:var(--text); line-height:1.5;">
                        ${L(
                            'Scarica in un unico file JSON aperto tutti i tuoi dati personali (Profilo, Logbook, Aeromobili, Assessors, Note & Ref, Certificati, Tooling e Roster). Nessun dato di altri utenti o credenziali viene incluso.',
                            'Download all your personal data in a single open JSON file (Profile, Logbook, Aircraft, Assessors, Notes & Ref, Certificates, Tooling & Roster). No credentials or other users\' data are included.',
                            'Descarga todos tus datos personales en un único archivo JSON abierto (Perfil, Logbook, Aeronaves, Assessors, Notes & Ref, Certificados, Tooling y Roster). No incluye contraseñas ni datos de otros usuarios.'
                        )}
                    </div>
                    <label class="check-row" style="margin-top:9px;">
                        <input type="checkbox" id="prof-export-shared">
                        <span>${L(
                            'Includi anche Note e Tooling condivisi delle mie Organizzazioni',
                            'Also include shared Notes & Tooling from my Organizations',
                            'Incluir también Notes y Tooling compartidos de mis Organizaciones'
                        )}</span>
                    </label>
                </div>
                <div style="display:flex; flex-wrap:wrap; gap:8px; flex-shrink:0;">
                    <button type="button" class="btn-primary btn-sm" id="prof-export-json-btn">↓ ${L('ESPORTA TUTTI I DATI (.JSON)', 'EXPORT ALL DATA (.JSON)', 'EXPORTAR TODOS LOS DATOS (.JSON)')}</button>
                    <button type="button" class="btn-ghost btn-sm" id="prof-export-csv-btn">↓ ${L('LOGBOOK (.CSV)', 'LOGBOOK (.CSV)', 'LOGBOOK (.CSV)')}</button>
                </div>
            </div>
        </div>

        ${adminContactHtml}
    `;

    document.getElementById('prof-logout-btn')?.addEventListener('click', () => ctx.logout());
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
        } catch (err) {
            msg.textContent = err.message;
        }
    });
}
