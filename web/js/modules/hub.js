import { apiFetch, esc, formatDateIT, formatHours } from '../api.js';
import { t, L, localizeShiftName, localizeShiftCategory } from '../i18n.js';

export async function renderHub(root, ctx) {
    root.innerHTML = `<div class="panel"><span class="mono dim">${L('CARICAMENTO TELEMETRIA...', 'LOADING TELEMETRY...', 'CARGANDO TELEMETRÍA...')}</span></div>`;

    let data;
    try {
        data = await apiFetch('/api/hub/overview');
    } catch (err) {
        root.innerHTML = `<div class="empty-state text-crit">${esc(err.message)}</div>`;
        return;
    }

    if (Array.isArray(data.instance_disabled_modules) && ctx.setInstanceDisabledModules) {
        const cur = ctx.instanceDisabledModules?.() || [];
        if (cur.join(',') !== data.instance_disabled_modules.join(',')) {
            ctx.setInstanceDisabledModules(data.instance_disabled_modules);
        }
    }

    const modOn = (id) => (ctx.isModuleEnabled ? ctx.isModuleEnabled(id) : true);
    const catalog = ctx.moduleCatalog?.() || [];
    const allowedCount = catalog.length ? catalog.filter(m => !ctx.isModuleAllowed || ctx.isModuleAllowed(m.id)).length : 8;
    const enabledCount = catalog.filter(m => modOn(m.id)).length;

    const st = data.logbook || {};
    const nst = data.notes || { total: 0, pinned: 0, drafts: 0 };
    const cst = data.certs || { total: 0, ok: 0, warn: 0, expired: 0, recency_months: 0 };
    const tst = data.tooling || { total: 0, ok: 0, warn: 0, expired: 0 };
    const rst = data.roster || { today: null, tomorrow: null, today_shifts: [], tomorrow_shifts: [], month_hours: 0, month_shifts: 0, month_nights: 0, total_saved: 0 };
    const ost = data.orgs || { org_count: 0, managed_count: 0, shared_notes_count: 0, shared_tools_count: 0 };
    const todayShifts = (rst.today_shifts && rst.today_shifts.length) ? rst.today_shifts : (rst.today ? [rst.today] : []);
    const tomorrowShifts = (rst.tomorrow_shifts && rst.tomorrow_shifts.length) ? rst.tomorrow_shifts : (rst.tomorrow ? [rst.tomorrow] : []);
    const recent = data.recent || [];
    ctx.updateLogbookBadge(st.total_entries || 0);
    ctx.updateNotesBadge(nst.total || 0);
    ctx.updateCertsBadge(modOn('certs') ? cst : { total: 0, warn: 0, expired: 0 });
    ctx.updateToolingBadge(modOn('tooling') ? tst : { total: 0, warn: 0, expired: 0 });
    ctx.updateRosterBadge(todayShifts.length ? todayShifts.map(s => s.shift_code).join('+') : '—');
    ctx.updateOrgsBadge?.(ost.org_count || 0);

    const user = ctx.user || {};
    const engineerBadge = [
        user.full_name || user.username,
        user.licence_number ? `AML ${user.licence_number}` : null,
        user.organization || null,
    ].filter(Boolean).join(' · ');

    const missingProfileHint = (modOn('logbook') && (!user.full_name || !user.licence_number))
        ? `<div class="panel" style="margin-bottom:14px; border-color: rgba(255,165,31,0.45); display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px;">
                <div class="memo warn">
                    <span>▸</span>
                    <span>${L(
                        'Completa <strong>Nome</strong> e <strong>Licenza AML</strong> in Impostazioni per precompilare automaticamente il footer del PDF Logbook.',
                        'Complete your <strong>Name</strong> and <strong>AML Licence</strong> in Settings to auto-fill the Logbook PDF footer.',
                        'Completa tu <strong>Nombre</strong> y <strong>Licencia AML</strong> en Ajustes para autocompletar el pie de página del PDF del Logbook.'
                    )}</span>
                </div>
                <button type="button" class="btn-amber btn-sm" id="hub-go-profile">${L('APRI IMPOSTAZIONI', 'OPEN SETTINGS', 'ABRIR AJUSTES')}</button>
           </div>`
        : '';

    const certAlertBanner = (modOn('certs') && (cst.expired > 0 || cst.warn > 0))
        ? `<div class="panel" style="margin-bottom:14px; border-color: ${cst.expired > 0 ? 'rgba(255,77,61,0.6)' : 'rgba(255,165,31,0.5)'}; border-left: 3px solid ${cst.expired > 0 ? 'var(--crit)' : 'var(--warn)'}; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px;">
                <div class="memo" style="color:${cst.expired > 0 ? 'var(--crit)' : 'var(--warn)'};">
                    <span>⚠</span>
                    <span>
                        <strong>CERTS ALERT:</strong>
                        ${cst.expired > 0 ? `${cst.expired} ${L(cst.expired === 1 ? 'certificato scaduto' : 'certificati scaduti', cst.expired === 1 ? 'expired certificate' : 'expired certificates', cst.expired === 1 ? 'certificado vencido' : 'certificados vencidos')}` : ''}
                        ${cst.expired > 0 && cst.warn > 0 ? ' · ' : ''}
                        ${cst.warn > 0 ? `${cst.warn} ${L('in scadenza', 'expiring soon', cst.warn === 1 ? 'próximo a vencer' : 'próximos a vencer')}` : ''}
                        ${cst.next_expiry_name ? ` — ${L('Prossimo', 'Next', 'Próximo')}: <strong>${esc(cst.next_expiry_name)}</strong> (${formatDateIT(cst.next_expiry_date)})` : ''}
                    </span>
                </div>
                <button type="button" class="${cst.expired > 0 ? 'btn-danger' : 'btn-amber'} btn-sm" id="hub-go-certs-alerts">${L('APRI SCADENZE →', 'OPEN CERTS →', 'ABRIR VENCIMIENTOS →')}</button>
           </div>`
        : '';

    const toolingAlertBanner = (modOn('tooling') && (tst.expired > 0 || tst.warn > 0))
        ? `<div class="panel" style="margin-bottom:14px; border-color: ${tst.expired > 0 ? 'rgba(255,77,61,0.6)' : 'rgba(255,165,31,0.5)'}; border-left: 3px solid ${tst.expired > 0 ? 'var(--crit)' : 'var(--warn)'}; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px;">
                <div class="memo" style="color:${tst.expired > 0 ? 'var(--crit)' : 'var(--warn)'};">
                    <span>⚒</span>
                    <span>
                        <strong>TOOLING CAL ALERT:</strong>
                        ${tst.expired > 0 ? `${tst.expired} ${L(tst.expired === 1 ? 'strumento scaduto (DO NOT USE)' : 'strumenti scaduti (DO NOT USE)', tst.expired === 1 ? 'expired tool (DO NOT USE)' : 'expired tools (DO NOT USE)', tst.expired === 1 ? 'herramienta vencida (DO NOT USE)' : 'herramientas vencidas (DO NOT USE)')}` : ''}
                        ${tst.expired > 0 && tst.warn > 0 ? ' · ' : ''}
                        ${tst.warn > 0 ? `${tst.warn} ${L('in scadenza', 'due soon', tst.warn === 1 ? 'próxima a vencer' : 'próximas a vencer')}` : ''}
                        ${tst.next_due_name ? ` — ${L('Prossimo', 'Next', 'Próximo')}: <strong>${esc(tst.next_due_name)}</strong> (${formatDateIT(tst.next_due_date)})` : ''}
                    </span>
                </div>
                <button type="button" class="${tst.expired > 0 ? 'btn-danger' : 'btn-amber'} btn-sm" id="hub-go-tooling-alerts">${L('APRI TOOLING →', 'OPEN TOOLING →', 'ABRIR TOOLING →')}</button>
           </div>`
        : '';

    const renderShiftBox = (label, shifts) => {
        if (!shifts || shifts.length === 0) {
            return `
                <div class="hub-roster-pill" data-launch="roster" style="--day-color:var(--line2);">
                    <div>
                        <div class="dim-small">${label}</div>
                        <div class="mono dim" style="font-size:12px; margin-top:2px;">${L('Non pianificato', 'Unscheduled', 'Sin planificar')}</div>
                    </div>
                    <span class="badge badge-dim">—</span>
                </div>
            `;
        }
        const primary = shifts[0];
        let totalHrs = 0;
        let otHrs = 0;
        for (const s of shifts) {
            if (s.category === 'OFF') continue;
            const code = String(s.shift_code || '').toUpperCase();
            const nm = String(s.shift_name || '').toLowerCase();
            const isOT = s.category === 'OVERTIME' || code === 'OT' || code === 'OVT' || code === 'STR' || nm.includes('overtime') || nm.includes('straordinar') || nm.includes('horas extra');
            if (isOT) {
                otHrs += (s.hours || 0) + (s.overtime_hours || 0);
            } else {
                totalHrs += (s.hours || 0);
                otHrs += (s.overtime_hours || 0);
            }
        }
        totalHrs += otHrs;

        const subInfo = shifts.length > 1
            ? `${formatHours(totalHrs)}h${otHrs > 0 ? ` (${formatHours(otHrs)}h OT)` : ''}`
            : (primary.start_time && primary.end_time ? `${primary.start_time}–${primary.end_time}` : localizeShiftCategory(primary.category));

        const titleHtml = shifts.length > 1
            ? shifts.map(s => esc(localizeShiftName(s.shift_name) || s.shift_code)).join(' <span class="text-warn">+</span> ')
            : `${esc(localizeShiftName(primary.shift_name) || primary.shift_code)}${primary.overtime_hours > 0 ? `<span class="text-warn"> +${formatHours(primary.overtime_hours)}h OT</span>` : ''}`;

        return `
            <div class="hub-roster-pill" data-launch="roster" style="--day-color:${esc(primary.color || '#38C5DC')};">
                <div style="min-width:0;">
                    <div class="dim-small">${label} · ${esc(subInfo)}</div>
                    <div class="mono" style="font-size:12.5px; font-weight:600; margin-top:2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                        ${titleHtml}
                    </div>
                </div>
                <div class="hub-roster-badges">
                    ${shifts.map(s => `<span class="ros-type-badge" style="background:${esc(s.color || '#38C5DC')};">${esc(s.shift_code)}</span>`).join('')}
                </div>
            </div>
        `;
    };

    const rosterStrip = (modOn('roster') && (todayShifts.length > 0 || tomorrowShifts.length > 0))
        ? `<div class="hub-roster-strip">
                ${renderShiftBox(L('TURNO OGGI', 'TODAY SHIFT', 'TURNO HOY'), todayShifts)}
                ${renderShiftBox(L('TURNO DOMANI', 'TOMORROW SHIFT', 'TURNO MAÑANA'), tomorrowShifts)}
           </div>`
        : '';

    root.innerHTML = `
        <div class="header-bar">
            <div>
                <div class="header-title">${esc(t('hub_title'))}</div>
                <div class="header-sub">${esc(engineerBadge || t('hub_sub'))}</div>
            </div>
            <div class="header-actions">
                ${modOn('logbook') ? `
                    <button type="button" class="btn-primary" id="hub-quick-new">${esc(t('lb_new_task'))}</button>
                    <button type="button" class="btn-amber" id="hub-quick-pdf">${esc(t('lb_export_pdf'))}</button>
                ` : (modOn('notes') ? `<button type="button" class="btn-primary" id="hub-quick-note">${L('+ NUOVA NOTA', '+ NEW NOTE', '+ NUEVA NOTA')}</button>` : '')}
            </div>
        </div>

        ${rosterStrip}
        ${certAlertBanner}
        ${toolingAlertBanner}
        ${missingProfileHint}

        ${modOn('logbook') ? `
        <div class="kpi-grid">
            <div class="kpi-card">
                <div class="kpi-label">${esc(t('kpi_tasks'))}</div>
                <div class="kpi-value warn">${st.total_entries || 0}</div>
                <div class="kpi-sub">${st.last_entry_date ? `${L('ULTIMA', 'LAST', 'ÚLTIMA')}: ${formatDateIT(st.last_entry_date)}` : L('NESSUNA TASK', 'NO ENTRIES YET', 'SIN TAREAS')}</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">${esc(t('kpi_hours'))}</div>
                <div class="kpi-value">${formatHours(st.total_hours)}<span class="dim" style="font-size:13px;"> h</span></div>
                <div class="kpi-sub">${L('CUMULATIVO LOGBOOK', 'LOGBOOK CUMULATIVE', 'ACUMULADO LOGBOOK')}</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">${esc(t('kpi_atas'))}</div>
                <div class="kpi-value ok">${st.distinct_atas || 0}<span class="dim" style="font-size:13px;">/48</span></div>
                <div class="kpi-sub">${L('COPERTURA ATA 100', 'ATA 100 COVERAGE', 'COBERTURA ATA 100')}</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">${esc(t('kpi_fleet'))}</div>
                <div class="kpi-value">${st.distinct_aircraft || 0}<span class="dim" style="font-size:13px;"> / ${st.distinct_regs || 0}</span></div>
                <div class="kpi-sub">${L('TIPI / MARCHE REG.', 'TYPES / REGISTRATIONS', 'TIPOS / MATRÍCULAS')}</div>
            </div>
        </div>
        ` : ''}

        <div class="panel-header" style="margin-top:6px;">
            <span class="panel-label">${esc(t('hub_apps_lbl'))}</span>
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <span class="dim-small tabular">${enabledCount}/${allowedCount} ${L('ATTIVI · HUB MODULARE', 'ACTIVE · MODULAR HUB', 'ACTIVOS · HUB MODULAR')}</span>
                <button type="button" class="btn-ghost btn-sm" id="hub-customize-mods" style="padding:3px 8px; font-size:10px;">⚙ ${L('MODULI', 'MODULES', 'MÓDULOS')}</button>
            </div>
        </div>

        <div class="hub-grid">
            ${modOn('logbook') ? `
            <div class="app-card" data-launch="logbook">
                <div class="app-card-top">
                    <span class="app-card-code">MOD-01 · PART-66</span>
                    <span class="status-pill">ACTIVE</span>
                </div>
                <div class="app-card-title">LOGBOOK</div>
                <div class="app-card-desc">
                    ${L(
                        'Registro attività di manutenzione aeronautica conforme modello EASA con ATA 100 Quick Ref, Flotta e Assessors integrati ed export PDF ufficiale.',
                        'EASA Part-66 Maintenance Experience Record with integrated ATA 100 Quick Ref, Fleet & Assessors lists, CSV import/export and official PDF export.',
                        'Registro de experiencia de mantenimiento EASA Part-66 con ATA 100 Quick Ref, Flota y Assessors integrados, importación/exportación CSV y exportación PDF oficial.'
                    )}
                </div>
                <div class="app-card-foot">
                    <span class="text-warn tabular">${st.total_entries || 0} ${L('TASK', 'TASKS', 'TAREAS')} · ${formatHours(st.total_hours)} h</span>
                    <span class="text-label">${esc(t('hub_open_app'))}</span>
                </div>
            </div>
            ` : ''}

            ${modOn('tools') ? `
            <div class="app-card" data-launch="tools">
                <div class="app-card-top">
                    <span class="app-card-code">MOD-02 · FIELD UTILITIES</span>
                    <span class="status-pill">ACTIVE</span>
                </div>
                <div class="app-card-title">UTILITIES</div>
                <div class="app-card-desc">
                    ${L(
                        'Calcolatori da rampa: Torque & Crowfoot, Refuel/N₂, Hardware & Sheet Metal, Avionics (ARINC 429/400Hz/VSWR), Ramp Timers, Sealant Mix e Air Data.',
                        'Ramp-ready calculators: Torque & Crowfoot, Refuel/N₂, Hardware & Sheet Metal, Avionics (ARINC 429/400Hz/VSWR), Ramp Timers, Sealant Mix & Air Data.',
                        'Calculadoras de rampa: Torque y Crowfoot, Refuel/N₂, Hardware y Chapa, Aviónica (ARINC 429/400Hz/VSWR), Timers, Sellante y Air Data.'
                    )}
                </div>
                <div class="app-card-foot">
                    <span class="text-ok tabular">${L('8 CALCOLATORI · OFFLINE READY', '8 UTILITIES · OFFLINE READY', '8 CALCULADORAS · OFFLINE READY')}</span>
                    <span class="text-label">${esc(t('hub_open_app'))}</span>
                </div>
            </div>
            ` : ''}

            ${modOn('mel') ? `
            <div class="app-card" data-launch="mel">
                <div class="app-card-top">
                    <span class="app-card-code">MOD-03 · MEL / DD</span>
                    <span class="status-pill">ACTIVE</span>
                </div>
                <div class="app-card-title">MEL &amp; DD</div>
                <div class="app-card-desc">
                    ${L(
                        'Calcolatore rapido scadenze MEL (Cat A/B/C/D) e Deferred Defects (60 giorni standard o intervallo custom) con doppio orologio UTC/Locale.',
                        'Fast MEL (Cat A/B/C/D) and Deferred Defects (60-day standard or custom interval) expiry calculator with dual UTC/Local clocks.',
                        'Calculadora rápida de vencimientos MEL (Cat A/B/C/D) y Deferred Defects (60 días estándar o intervalo personalizado) con doble reloj UTC/Local.'
                    )}
                </div>
                <div class="app-card-foot">
                    <span class="text-ok tabular">${L('MEL A/B/C/D · DD 60G / CUSTOM', 'MEL A/B/C/D · DD 60D / CUSTOM', 'MEL A/B/C/D · DD 60D / CUSTOM')}</span>
                    <span class="text-label">${esc(t('hub_open_app'))}</span>
                </div>
            </div>
            ` : ''}

            ${modOn('notes') ? `
            <div class="app-card" data-launch="notes">
                <div class="app-card-top">
                    <span class="app-card-code">MOD-04 · SHIFT / REF</span>
                    <span class="status-pill">ACTIVE</span>
                </div>
                <div class="app-card-title">NOTES &amp; REF</div>
                <div class="app-card-desc">
                    ${L(
                        'Appunti di turno, riferimenti AMM/FIM/IPC, Part Number ricorrenti con copia rapida e bozze convertibili in task del Logbook con un click.',
                        'Shift handover notes, AMM/FIM/IPC references, frequent Part Numbers with 1-click copy, and quick drafts convertible straight into Logbook entries.',
                        'Notas de relevo de turno, referencias AMM/FIM/IPC, Part Numbers frecuentes con copia en 1 clic y borradores convertibles directamente en entradas del Logbook.'
                    )}
                </div>
                <div class="app-card-foot">
                    <span class="text-warn tabular">${nst.total || 0} ${L('NOTE', 'NOTES', 'NOTAS')} · ★ ${nst.pinned || 0} ${L('FISSATE', 'PINNED', 'FIJADAS')}</span>
                    <span class="text-label">${esc(t('hub_open_app'))}</span>
                </div>
            </div>
            ` : ''}

            ${modOn('certs') ? `
            <div class="app-card" data-launch="certs">
                <div class="app-card-top">
                    <span class="app-card-code">MOD-05 · COMPLIANCE</span>
                    <span class="status-pill" ${cst.expired > 0 ? 'style="color:var(--crit); border-color:rgba(255,77,61,0.5);"' : cst.warn > 0 ? 'style="color:var(--warn); border-color:rgba(255,165,31,0.5);"' : ''}>
                        ${cst.expired > 0 ? `${cst.expired} EXPIRED` : cst.warn > 0 ? `${cst.warn} WARN` : 'ACTIVE'}
                    </span>
                </div>
                <div class="app-card-title">CERTS &amp; CURRENCY</div>
                <div class="app-card-desc">
                    ${L(
                        'Scadenziario licenze Part-66, corsi ricorrenti (HF, EWIS, FTS), badge airside e monitor recency EASA 6/24 mesi calcolato live dal Logbook.',
                        'Part-66 licence tracker, recurrent trainings (HF, EWIS, FTS), airside badges & live EASA 6/24-month recency monitor computed from your Logbook.',
                        'Control de vencimientos de licencias Part-66, cursos recurrentes (HF, EWIS, FTS), tarjetas airside y monitor de Recency EASA 6/24 meses calculado en vivo desde el Logbook.'
                    )}
                </div>
                <div class="app-card-foot">
                    <span class="${cst.expired > 0 ? 'text-crit' : cst.warn > 0 ? 'text-warn' : 'text-ok'} tabular">${cst.total || 0} ${L('SCADENZE', 'CERTS', 'CERTS')} · RECENCY ${cst.recency_months || 0}/6M</span>
                    <span class="text-label">${esc(t('hub_open_app'))}</span>
                </div>
            </div>
            ` : ''}

            ${modOn('tooling') ? `
            <div class="app-card" data-launch="tooling">
                <div class="app-card-top">
                    <span class="app-card-code">MOD-06 · CALIBRATION</span>
                    <span class="status-pill" ${tst.expired > 0 ? 'style="color:var(--crit); border-color:rgba(255,77,61,0.5);"' : tst.warn > 0 ? 'style="color:var(--warn); border-color:rgba(255,165,31,0.5);"' : ''}>
                        ${tst.expired > 0 ? `${tst.expired} EXPIRED` : tst.warn > 0 ? `${tst.warn} WARN` : 'ACTIVE'}
                    </span>
                </div>
                <div class="app-card-title">TOOLING</div>
                <div class="app-card-desc">
                    ${L(
                        'Inventario strumenti calibrati (dinamometriche, manometri, multimetri) con S/N, scadenze taratura e copia rapida pronta per i Work Order.',
                        'Calibrated equipment register (torque wrenches, pressure gauges, multimeters) with S/N, calibration due alerts and 1-click copy for Work Orders.',
                        'Registro de herramientas calibradas (llaves dinamométricas, manómetros, multímetros) con S/N, alertas de vencimiento de calibración y copia en 1 clic para Work Orders.'
                    )}
                </div>
                <div class="app-card-foot">
                    <span class="${tst.expired > 0 ? 'text-crit' : tst.warn > 0 ? 'text-warn' : 'text-ok'} tabular">${tst.total || 0} ${L('STRUMENTI', 'TOOLS', 'HERRAMIENTAS')} · ${tst.ok || 0} OK</span>
                    <span class="text-label">${esc(t('hub_open_app'))}</span>
                </div>
            </div>
            ` : ''}

            ${modOn('roster') ? `
            <div class="app-card" data-launch="roster">
                <div class="app-card-top">
                    <span class="app-card-code">MOD-07 · SHIFTS / ROTA</span>
                    <span class="status-pill">${todayShifts.length ? esc(todayShifts.map(s => s.shift_code).join('+')) : 'ACTIVE'}</span>
                </div>
                <div class="app-card-title">ROSTER</div>
                <div class="app-card-desc">
                    ${L(
                        'Calendario turni in stile Supershift con tap-to-paint, rotazioni automatiche fino a 2 anni, straordinari, ferie, statistiche ed export .ics.',
                        'Supershift-style shift calendar with tap-to-paint, repeating rotations up to 2 years, overtime, leave tracking, stats & .ics export.',
                        'Calendario de turnos estilo Supershift con tap-to-paint, rotaciones automáticas de hasta 2 años, horas extra (OT), vacaciones, estadísticas y exportación .ics.'
                    )}
                </div>
                <div class="app-card-foot">
                    <span class="text-label tabular">${formatHours(rst.month_hours)}h ${L('MESE', 'MONTH', 'MES')} · ${rst.month_shifts || 0} ${L('TURNI', 'SHIFTS', 'TURNOS')}</span>
                    <span class="text-label">${esc(t('hub_open_app'))}</span>
                </div>
            </div>
            ` : ''}

            ${modOn('orgs') ? `
            <div class="app-card" data-launch="orgs">
                <div class="app-card-top">
                    <span class="app-card-code">MOD-08 · TEAM / ORG</span>
                    <span class="status-pill">${ost.org_count > 0 ? `${ost.org_count} ORG` : 'ACTIVE'}</span>
                </div>
                <div class="app-card-title">${L('ORGANIZZAZIONI', 'ORGANIZATIONS', 'ORGANIZACIONES')}</div>
                <div class="app-card-desc">
                    ${L(
                        'Gilde e team compagnia per condividere Notes & Ref e Tooling calibrato con i colleghi di stazione, con supporto multi-compagnia, moderatori e codici invito.',
                        'Airline & station teams to share Notes & Ref and calibrated Tooling with teammates, supporting multi-airline membership, moderators & invite codes.',
                        'Equipos de aerolínea y estación para compartir Notes & Ref y Tooling calibrado con compañeros, con soporte multiaerolínea, moderadores y códigos de invitación.'
                    )}
                </div>
                <div class="app-card-foot">
                    <span class="text-ok tabular">${ost.org_count || 0} ${L('TEAM', 'TEAMS', 'EQUIPOS')} · ${ost.shared_notes_count || 0} ${L('NOTE', 'NOTES', 'NOTAS')} · ${ost.shared_tools_count || 0} ${L('STRUMENTI', 'TOOLS', 'HERRAMIENTAS')}</span>
                    <span class="text-label">${esc(t('hub_open_app'))}</span>
                </div>
            </div>
            ` : ''}

            ${enabledCount === 0 ? `
                <div class="panel" style="grid-column: 1 / -1; text-align:center; padding:22px;">
                    <div class="dim-small" style="margin-bottom:10px;">${L('Nessun modulo attivo nel tuo Hub.', 'No active modules in your Hub.', 'No hay módulos activos en tu Hub.')}</div>
                    <button type="button" class="btn-primary btn-sm" id="hub-enable-any-mods">⚙ ${L('ATTIVA MODULI IN IMPOSTAZIONI', 'ENABLE MODULES IN SETTINGS', 'ACTIVAR MÓDULOS EN AJUSTES')}</button>
                </div>
            ` : ''}

            ${user.is_admin ? `
                <div class="app-card" data-launch="admin" style="border-color:rgba(255,165,31,0.45);">
                    <div class="app-card-top">
                        <span class="app-card-code text-warn">SYS · ADMIN ONLY</span>
                        <span class="status-pill" style="color:var(--warn); border-color:rgba(255,165,31,0.5);">⛨ ADMIN</span>
                    </div>
                    <div class="app-card-title">ADMIN CONSOLE</div>
                    <div class="app-card-desc">
                        ${L(
                            'Gestione account, nomina moderatori, reset account demo, snapshot e ripristino database SQLite e panoramica organizzazioni.',
                            'Account management, moderator assignment, demo account reset, SQLite database backup & restore and server organizations overview.',
                            'Gestión de cuentas, asignación de moderadores, reinicio de cuenta demo, copias de seguridad y restauración de base de datos SQLite y resumen de organizaciones.'
                        )}
                    </div>
                    <div class="app-card-foot">
                        <span class="text-warn tabular">${L('SOLO AMMINISTRATORI', 'ADMINISTRATORS ONLY', 'SOLO ADMINISTRADORES')}</span>
                        <span class="text-label">${esc(t('hub_open_app'))}</span>
                    </div>
                </div>
            ` : ''}
        </div>

        ${modOn('logbook') ? `
        <div class="panel">
            <div class="panel-header">
                <span class="panel-label">${esc(t('hub_recent_lbl'))}</span>
                <button type="button" class="btn-ghost btn-sm" id="hub-view-all-lb">${L('APRI LOGBOOK →', 'OPEN LOGBOOK →', 'ABRIR LOGBOOK →')}</button>
            </div>
            ${recent.length === 0
                ? `<div class="empty-state">${esc(t('hub_no_recent'))}</div>`
                : `<div class="recent-list">
                    ${recent.map(r => `
                        <div class="recent-row" data-open-entry="${r.id}">
                            <div class="recent-ata">${esc(r.ata || '--')}</div>
                            <div class="recent-main">
                                <div class="recent-task">${esc(r.task_detail)}</div>
                                <div class="recent-sub">
                                    ${formatDateIT(r.date)} · ${esc(r.reg_marks || '—')} · ${esc(r.aircraft_type || '—')}
                                    ${r.work_order ? ` · WO ${esc(r.work_order)}` : ''}
                                </div>
                            </div>
                            <div style="display:flex; gap:5px; align-items:center; flex-shrink:0;">
                                ${r.category ? `<span class="badge">${esc(r.category)}</span>` : ''}
                                ${r.duration ? `<span class="badge badge-warn">${formatHours(r.duration)}h</span>` : ''}
                            </div>
                        </div>
                    `).join('')}
                   </div>`
            }
        </div>
        ` : ''}
    `;

    root.querySelectorAll('[data-launch]').forEach(el => {
        el.addEventListener('click', () => ctx.navigate(el.dataset.launch));
    });
    const profBtn = document.getElementById('hub-go-profile');
    if (profBtn) profBtn.addEventListener('click', () => ctx.navigate('profile'));
    document.getElementById('hub-customize-mods')?.addEventListener('click', () => ctx.navigate('profile', { section: 'modules' }));
    document.getElementById('hub-enable-any-mods')?.addEventListener('click', () => ctx.navigate('profile', { section: 'modules' }));
    document.getElementById('hub-go-certs-alerts')?.addEventListener('click', () => ctx.navigate('certs', { alertsOnly: true }));
    document.getElementById('hub-go-tooling-alerts')?.addEventListener('click', () => ctx.navigate('tooling', { alertsOnly: true }));

    document.getElementById('hub-view-all-lb')?.addEventListener('click', () => ctx.navigate('logbook'));
    document.getElementById('hub-quick-new')?.addEventListener('click', () => ctx.navigate('logbook', { action: 'new' }));
    document.getElementById('hub-quick-pdf')?.addEventListener('click', () => ctx.navigate('logbook', { action: 'pdf' }));
    document.getElementById('hub-quick-note')?.addEventListener('click', () => ctx.navigate('notes', { action: 'new' }));

    root.querySelectorAll('[data-open-entry]').forEach(el => {
        el.addEventListener('click', () => ctx.navigate('logbook', { editId: Number(el.dataset.openEntry) }));
    });
}
