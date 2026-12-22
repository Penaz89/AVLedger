import { apiFetch, esc, formatDateIT, todayISO, toast, openModal, closeModal } from '../api.js';
import { L } from '../i18n.js';
import {
    openAttachmentViewer,
    openAttachmentsModal,
    renderCardAttachmentsHTML,
    mountAttachmentEditor,
    triggerAttachmentDownload,
} from '../attachments.js?v=__APP_VERSION__';

function toolAttachmentUrl(attId, download = false) {
    return `/api/tooling/attachments/${attId}${download ? '?download=1' : ''}`;
}

const CAT_META = {
    TORQUE: { label: 'TORQUE', cls: 'badge badge-warn' },
    PRESSURE: { label: 'PRESSURE', cls: 'badge' },
    ELECTRICAL: { label: 'ELECTRICAL', cls: 'badge badge-ok' },
    DIMENSIONAL: { label: 'DIMENSIONAL', cls: 'badge badge-cx' },
    SPECIAL: { label: 'SPECIAL', cls: 'badge badge-dim' },
    OTHER: { label: 'OTHER', cls: 'badge badge-dim' },
};

const PRESETS = [
    { name: 'Torque Wrench 1/4"', category: 'TORQUE', measure_range: '5–25 N·m', warn_days: 30, months: 12 },
    { name: 'Torque Wrench 3/8"', category: 'TORQUE', measure_range: '20–100 N·m', warn_days: 30, months: 12 },
    { name: 'Torque Wrench 1/2"', category: 'TORQUE', measure_range: '60–320 N·m', warn_days: 30, months: 12 },
    { name: 'Tire Pressure Gauge', category: 'PRESSURE', measure_range: '0–300 PSI', warn_days: 30, months: 12 },
    { name: 'Digital Multimeter', category: 'ELECTRICAL', measure_range: 'AC/DC V·Ω·A', warn_days: 30, months: 12 },
    { name: 'Digital Caliper / Micrometer', category: 'DIMENSIONAL', measure_range: '0–150 mm', warn_days: 30, months: 12 },
    { name: 'Cable Tensiometer', category: 'SPECIAL', measure_range: 'lbf / daN', warn_days: 30, months: 12 },
    { name: 'Avionics Crimper', category: 'ELECTRICAL', measure_range: 'AWG 12–26', warn_days: 30, months: 12 },
];

const state = {
    tools: [],
    orgs: [],
    summary: { total: 0, ok: 0, warn: 0, expired: 0, personal: 0, shared: 0 },
    maxAttachmentMB: 10,
    maxAttachmentsPerTool: 10,
    filters: {
        q: '',
        category: 'ALL',
        scope: 'ALL', // 'ALL' | 'PERSONAL' | 'ORG:<id>'
        alertsOnly: false,
    },
    searchTimer: null,
};

let currentCtx = null;

function addMonthsISO(baseISO, months) {
    const [y, m, d] = (baseISO || todayISO()).split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 + months, d));
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
}

export async function renderTooling(root, ctx, params = {}) {
    currentCtx = ctx;
    if (params.alertsOnly) state.filters.alertsOnly = true;
    if (params.scope) state.filters.scope = params.scope;
    if (params.q !== undefined) state.filters.q = String(params.q);

    renderShell(root);
    await fetchTools();

    if (params.action === 'new') {
        openToolModal(null);
    }
}

function renderShell(root) {
    root.innerHTML = `
        <div class="header-bar">
            <div>
                <div class="header-title">TOOLING</div>
                <div class="header-sub">${L('STRUMENTI CALIBRATI · S/N · SCADENZE TARATURA · COPIA RAPIDA PER WORK ORDER', 'CALIBRATED TOOLS · S/N · CALIBRATION DUE · 1-CLICK COPY FOR WORK ORDERS', 'HERRAMIENTAS CALIBRADAS · S/N · VENCIMIENTO CALIBRACIÓN · COPIA RÁPIDA PARA WORK ORDERS')}</div>
            </div>
            <div class="header-actions">
                <button type="button" class="btn-primary" id="tl-btn-new">${L('+ NUOVO STRUMENTO', '+ NEW TOOL', '+ NUEVA HERRAMIENTA')}</button>
            </div>
        </div>

        <div id="tl-kpis" class="kpi-grid"></div>

        <!-- Quick Presets -->
        <div class="panel" style="margin-bottom:12px;">
            <div class="panel-header" style="margin-bottom:8px;">
                <span class="panel-label">${L('AGGIUNTA RAPIDA PRESET STRUMENTI', 'QUICK-ADD TOOL PRESETS', 'PRESETS RÁPIDOS DE HERRAMIENTAS')}</span>
                <span class="dim-small">${L('1 CLICK PRECOMPILATO', '1-CLICK PREFILL', 'PRECARGA EN 1 CLIC')}</span>
            </div>
            <div class="preset-chips">
                ${PRESETS.map((p, idx) => `
                    <button type="button" class="ata-chip" data-tl-preset="${idx}">+ ${esc(p.name)}</button>
                `).join('')}
            </div>
        </div>

        <!-- Search & Filter Pills -->
        <div class="panel filters-panel">
            <div class="filters-row">
                <div class="filter-search-wrap">
                    <label class="field-label" for="tl-search">${L('CERCA', 'SEARCH', 'BUSCAR')}</label>
                    <input type="text" id="tl-search" class="field-input" value="${esc(state.filters.q)}" placeholder="${L('Cerca nome, P/N, S/N, ID interno, range, ubicazione, allegati, org...', 'Search name, P/N, S/N, Tool ID, range, location, attachments, org...', 'Buscar nombre, P/N, S/N, Tool ID, rango, ubicación, adjuntos, org...')}">
                </div>
            </div>
            <div class="filter-pills-row hidden" id="tl-scope-pills" style="margin-bottom:6px;"></div>
            <div class="filter-pills-row" id="tl-pills"></div>
        </div>

        <div id="tl-grid" class="certs-grid"></div>
    `;

    document.getElementById('tl-btn-new').addEventListener('click', () => openToolModal(null));
    root.querySelectorAll('[data-tl-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
            const p = PRESETS[Number(btn.dataset.tlPreset)];
            if (p) openToolModal(null, p);
        });
    });

    const searchInput = document.getElementById('tl-search');
    searchInput.addEventListener('input', () => {
        clearTimeout(state.searchTimer);
        state.searchTimer = setTimeout(() => {
            state.filters.q = searchInput.value.trim();
            fetchTools();
        }, 180);
    });

    renderScopePills();
    renderPills();
}

function renderScopePills() {
    const el = document.getElementById('tl-scope-pills');
    if (!el) return;
    if (!state.orgs || state.orgs.length === 0) {
        el.classList.add('hidden');
        el.innerHTML = '';
        return;
    }
    if (state.filters.scope.startsWith('ORG:')) {
        const id = Number(state.filters.scope.slice(4));
        if (!state.orgs.some(o => o.id === id)) {
            state.filters.scope = 'ALL';
        }
    }

    el.classList.remove('hidden');
    const sc = state.filters.scope;
    el.innerHTML = `
        <button type="button" class="toggle-btn ${sc === 'ALL' ? 'active' : ''}" data-tl-scope="ALL">${L('TUTTI GLI SPAZI', 'ALL SPACES', 'TODOS LOS ESPACIOS')}</button>
        <button type="button" class="toggle-btn ${sc === 'PERSONAL' ? 'active' : ''}" data-tl-scope="PERSONAL">🔒 ${L('PERSONALI', 'PERSONAL', 'PERSONALES')}</button>
        ${state.orgs.map(o => {
            const val = `ORG:${o.id}`;
            const lbl = o.code ? `${o.code} · ${o.name}` : o.name;
            return `<button type="button" class="toggle-btn ${sc === val ? 'active' : ''}" data-color="ok" data-tl-scope="${val}">👥 ${esc(lbl)}</button>`;
        }).join('')}
    `;

    el.querySelectorAll('[data-tl-scope]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.filters.scope = btn.dataset.tlScope;
            renderScopePills();
            fetchTools();
        });
    });
}

function renderPills() {
    const el = document.getElementById('tl-pills');
    if (!el) return;
    const f = state.filters;
    const cats = ['ALL', 'TORQUE', 'PRESSURE', 'ELECTRICAL', 'DIMENSIONAL', 'SPECIAL', 'OTHER'];
    el.innerHTML = `
        ${cats.map(c => `
            <button type="button" class="toggle-btn ${f.category === c ? 'active' : ''}" data-tl-cat="${c}">
                ${c === 'ALL' ? L('TUTTI', 'ALL', 'TODAS') : c}
            </button>
        `).join('')}
        <span class="filter-divider"></span>
        <button type="button" class="toggle-btn ${f.alertsOnly ? 'active' : ''}" data-color="warn" id="tl-alerts-toggle">⚠ ${L('SOLO AVVISI', 'ALERTS ONLY', 'SOLO ALERTAS')}</button>
    `;

    el.querySelectorAll('[data-tl-cat]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.filters.category = btn.dataset.tlCat;
            renderPills();
            fetchTools();
        });
    });
    el.querySelector('#tl-alerts-toggle').addEventListener('click', () => {
        state.filters.alertsOnly = !state.filters.alertsOnly;
        renderPills();
        fetchTools();
    });
}

async function fetchTools() {
    const p = new URLSearchParams();
    if (state.filters.q) p.set('q', state.filters.q);
    if (state.filters.category !== 'ALL') p.set('category', state.filters.category);
    if (state.filters.scope && state.filters.scope !== 'ALL') p.set('scope', state.filters.scope);
    if (state.filters.alertsOnly) p.set('status', 'ALERTS');

    try {
        const res = await apiFetch(`/api/tooling?${p.toString()}`);
        state.tools = res.tools || [];
        state.orgs = res.orgs || [];
        state.summary = res.summary || { total: 0, ok: 0, warn: 0, expired: 0, personal: 0, shared: 0 };
        if (res.max_attachment_mb) state.maxAttachmentMB = Number(res.max_attachment_mb) || 10;
        if (res.max_attachments_per_tool) state.maxAttachmentsPerTool = Number(res.max_attachments_per_tool) || 10;
        currentCtx?.updateToolingBadge(res.overall_summary || state.summary);
        currentCtx?.updateOrgsBadge?.(state.orgs.length);
        renderScopePills();
        renderKPIs();
        renderGrid();
    } catch (err) {
        if (state.filters.scope.startsWith('ORG:')) {
            state.filters.scope = 'ALL';
            return fetchTools();
        }
        toast(err.message, 'error');
    }
}

function renderKPIs() {
    const s = state.summary;
    const el = document.getElementById('tl-kpis');
    if (!el) return;

    el.innerHTML = `
        <div class="kpi-card">
            <div class="kpi-label">${L('TARATI (OK)', 'CALIBRATED (OK)', 'CALIBRADAS (OK)')}</div>
            <div class="kpi-value ok">${s.ok}</div>
            <div class="kpi-sub">${L("PRONTI ALL'USO", 'SERVICEABLE', 'EN SERVICIO')}</div>
        </div>
        <div class="kpi-card">
            <div class="kpi-label">${L('IN SCADENZA', 'DUE SOON', 'PRÓXIMAS A VENCER')}</div>
            <div class="kpi-value ${s.warn > 0 ? 'warn' : ''}">${s.warn}</div>
            <div class="kpi-sub">${L('ENTRO SOGLIA AVVISO', 'WITHIN WARN WINDOW', 'EN UMBRAL DE AVISO')}</div>
        </div>
        <div class="kpi-card">
            <div class="kpi-label">${L('SCADUTI', 'EXPIRED', 'VENCIDAS')}</div>
            <div class="kpi-value" style="color:${s.expired > 0 ? 'var(--crit)' : 'var(--dim)'};">${s.expired}</div>
            <div class="kpi-sub">${s.expired > 0 ? L('DO NOT USE · RITIRARE', 'DO NOT USE · QUARANTINE', 'DO NOT USE · CUARENTENA') : L('TUTTO CONFORME', 'ALL COMPLIANT', 'TODO CONFORME')}</div>
        </div>
        <div class="kpi-card">
            <div class="kpi-label">${L('STRUMENTI TOTALI', 'TOTAL TOOLS', 'TOTAL HERRAMIENTAS')}</div>
            <div class="kpi-value">${s.total}</div>
            <div class="kpi-sub">${s.next_due_date ? `${L('PROSSIMA', 'NEXT DUE', 'PRÓX. VENC.')}: ${formatDateIT(s.next_due_date)}` : L('NESSUNO IN LISTA', 'NONE REGISTERED', 'NINGUNA REGISTRADA')}</div>
        </div>
    `;
}

function formatDaysBadge(t) {
    if (t.status === 'EXPIRED') {
        return `<span class="cert-countdown crit">DO NOT USE · -${Math.abs(t.days_left)}${L('G', 'D', 'D')}</span>`;
    }
    if (t.status === 'WARN') {
        return `<span class="cert-countdown warn">${t.days_left === 0 ? L('SCADE OGGI', 'DUE TODAY', 'VENCE HOY') : L(`${t.days_left} GG RIMASTI`, `${t.days_left} DAYS LEFT`, `QUEDAN ${t.days_left} DÍAS`)}</span>`;
    }
    return `<span class="cert-countdown ok">${t.days_left} ${L('GG', 'DAYS', 'DÍAS')}</span>`;
}

function formatWOString(t) {
    const parts = [t.name];
    if (t.part_number) parts.push(`P/N: ${t.part_number}`);
    if (t.serial_number) parts.push(`S/N: ${t.serial_number}`);
    if (t.tool_id) parts.push(`ID: ${t.tool_id}`);
    parts.push(`CAL DUE: ${formatDateIT(t.cal_due)}`);
    return parts.join(' | ');
}

function calcProgressPct(t) {
    if (!t.cal_date || !t.cal_due) return null;
    const t0 = Date.parse(t.cal_date);
    const t1 = Date.parse(t.cal_due);
    const now = Date.now();
    if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) return null;
    return Math.max(0, Math.min(100, Math.round(((t1 - now) / (t1 - t0)) * 100)));
}

function renderGrid() {
    const grid = document.getElementById('tl-grid');
    if (!grid) return;

    if (state.tools.length === 0) {
        grid.innerHTML = `
            <div class="empty-state" style="grid-column:1/-1;">
                ${L(
                    'Nessuno strumento tarato registrato.<br>Aggiungi chiavi dinamometriche, manometri o multimetri con <strong>S/N</strong> e <strong>Cal Due</strong> per monitorarne le scadenze e copiarli al volo nei Work Order.',
                    'No calibrated tools registered yet.<br>Add torque wrenches, pressure gauges or multimeters with <strong>S/N</strong> and <strong>Cal Due</strong> to track expirations and copy them straight into Work Orders.',
                    'Aún no hay herramientas calibradas registradas.<br>Añade llaves dinamométricas, manómetros o multímetros con <strong>S/N</strong> y <strong>Cal Due</strong> para controlar sus vencimientos y copiarlos directamente en los Work Orders.'
                )}
            </div>`;
        return;
    }

    const hasOrgs = state.orgs.length > 0;

    grid.innerHTML = state.tools.map(t => {
        const meta = CAT_META[t.category] || CAT_META.OTHER;
        const pct = calcProgressPct(t);
        const stLower = t.status.toLowerCase();
        const woStr = formatWOString(t);
        const isShared = Boolean(t.org_id);
        const orgTag = isShared ? (t.org_code || t.org_name || 'ORG') : '';
        const atts = Array.isArray(t.attachments) ? t.attachments : [];
        return `
            <article class="cert-card status-${stLower} ${isShared ? 'shared' : ''}">
                <div class="cert-card-top">
                    <div style="display:flex; gap:5px; align-items:center; flex-wrap:wrap;">
                        <span class="${meta.cls}">${meta.label}</span>
                        ${isShared
                            ? `<span class="badge badge-org" title="${esc(t.org_name || '')}">👥 ${esc(orgTag)}</span>`
                            : (hasOrgs ? `<span class="badge badge-dim">🔒 ${L('PERSONALE', 'PERSONAL', 'PERSONAL')}</span>` : '')}
                        ${t.measure_range ? `<span class="badge badge-dim">${esc(t.measure_range)}</span>` : ''}
                        ${atts.length > 0 ? `<button type="button" class="badge ct-att-badge" data-tl-atts="${t.id}" title="${L('Apri certificati di taratura / allegati', 'Open calibration certs / attachments', 'Abrir certificados de calibración / adjuntos')}">📎 ${atts.length}</button>` : ''}
                    </div>
                    ${formatDaysBadge(t)}
                </div>

                <div class="cert-card-title">${esc(t.name)}</div>

                <div class="cert-card-meta">
                    ${t.part_number ? `<div><span class="dim">P/N:</span> ${esc(t.part_number)}</div>` : ''}
                    ${t.serial_number ? `<div><span class="dim">S/N:</span> <strong class="text-label">${esc(t.serial_number)}</strong></div>` : ''}
                    ${t.tool_id ? `<div><span class="dim">TOOL ID:</span> ${esc(t.tool_id)}</div>` : ''}
                    ${t.location ? `<div><span class="dim">${L('POSIZIONE', 'LOCATION', 'UBICACIÓN')}:</span> ${esc(t.location)}</div>` : ''}
                    <div>
                        <span class="dim">CAL DUE:</span>
                        <strong class="${t.status === 'EXPIRED' ? 'text-crit' : t.status === 'WARN' ? 'text-warn' : 'text-ok'}">${formatDateIT(t.cal_due)}</strong>
                        ${t.cal_date ? `<span class="dim"> (${L('tarato', 'cal.', 'cal.')} ${formatDateIT(t.cal_date)})</span>` : ''}
                    </div>
                </div>

                ${pct !== null ? `
                    <div class="cert-bar" title="${L('Validità taratura residua', 'Remaining calibration', 'Validez de calibración restante')}: ${pct}%">
                        <div class="cert-bar-fill status-${stLower}" style="width:${pct}%;"></div>
                    </div>
                ` : ''}

                ${t.notes ? `<div class="dim-small" style="line-height:1.45;">${esc(t.notes)}</div>` : ''}
                ${isShared && t.author_name ? `<div class="dim-small">${L('Registrato da', 'Added by', 'Registrada por')}: <strong style="color:var(--text);">${esc(t.author_name)}</strong></div>` : ''}
                ${renderCardAttachmentsHTML(t.id, atts, 'tl')}

                <div class="cert-card-foot">
                    <button type="button" class="btn-ghost btn-sm" data-tl-copy="${esc(woStr)}" title="${L('Copia stringa pronta per Work Order', 'Copy Work Order ready string', 'Copiar texto listo para Work Order')}">${L('COPIA WO', 'COPY WO', 'COPIAR WO')}</button>
                    <div class="fleet-card-actions">
                        ${t.can_manage ? `<button type="button" class="btn-ok btn-sm" data-tl-cal="${t.id}" title="${L('Registra nuova taratura', 'Log new calibration', 'Registrar nueva calibración')}">↻ ${L('TARATURA', 'CALIBRATE', 'CALIBRAR')}</button>` : ''}
                        ${t.can_edit ? `<button type="button" class="btn-icon" data-tl-edit="${t.id}" title="${L('Modifica', 'Edit', 'Editar')}">✎</button>` : ''}
                        ${t.can_manage ? `<button type="button" class="btn-icon danger" data-tl-del="${t.id}" title="${L('Elimina', 'Delete', 'Eliminar')}">✕</button>` : ''}
                    </div>
                </div>
            </article>
        `;
    }).join('');

    grid.querySelectorAll('[data-tl-atts]').forEach(btn => {
        btn.addEventListener('click', () => {
            const tool = state.tools.find(t => t.id === Number(btn.dataset.tlAtts));
            if (!tool) return;
            openAttachmentsModal({
                title: tool.name,
                subtitle: [tool.serial_number ? `S/N ${tool.serial_number}` : '', tool.tool_id ? `ID ${tool.tool_id}` : ''].filter(Boolean).join(' · '),
                attachments: tool.attachments || [],
                urlBuilder: toolAttachmentUrl,
                onEdit: tool.can_edit ? () => openToolModal(tool) : null,
            });
        });
    });
    grid.querySelectorAll('[data-tl-open-att]').forEach(btn => {
        btn.addEventListener('click', () => {
            const tool = state.tools.find(t => t.id === Number(btn.dataset.tlOpenEntity));
            if (tool) openAttachmentViewer(tool.attachments || [], Number(btn.dataset.tlOpenAtt), toolAttachmentUrl);
        });
    });
    grid.querySelectorAll('[data-tl-dl-att]').forEach(btn => {
        btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            triggerAttachmentDownload(toolAttachmentUrl(Number(btn.dataset.tlDlAtt), true), btn.dataset.tlDlName || 'calibration_cert', btn);
        });
    });

    grid.querySelectorAll('[data-tl-copy]').forEach(btn => {
        btn.addEventListener('click', () => {
            const val = btn.dataset.tlCopy;
            if (navigator.clipboard) {
                navigator.clipboard.writeText(val).then(() => toast(L('Dati strumento copiati per WO', 'Tool data copied for WO', 'Datos de herramienta copiados para WO'), 'ok'));
            }
        });
    });

    grid.querySelectorAll('[data-tl-cal]').forEach(btn => {
        btn.addEventListener('click', () => {
            const tool = state.tools.find(t => t.id === Number(btn.dataset.tlCal));
            if (tool) openCalibrateModal(tool);
        });
    });

    grid.querySelectorAll('[data-tl-edit]').forEach(btn => {
        btn.addEventListener('click', () => {
            const tool = state.tools.find(t => t.id === Number(btn.dataset.tlEdit));
            if (tool) openToolModal(tool);
        });
    });

    grid.querySelectorAll('[data-tl-del]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const tool = state.tools.find(t => t.id === Number(btn.dataset.tlDel));
            if (!tool) return;
            if (!confirm(L(`Eliminare lo strumento "${tool.name}"?`, `Delete tool "${tool.name}"?`, `¿Eliminar la herramienta "${tool.name}"?`))) return;
            try {
                await apiFetch(`/api/tooling/${tool.id}`, { method: 'DELETE' });
                toast(L('Strumento eliminato', 'Tool deleted', 'Herramienta eliminada'), 'warn');
                await fetchTools();
            } catch (err) {
                toast(err.message, 'error');
            }
        });
    });
}

function openToolModal(tool, preset = null) {
    const isEdit = Boolean(tool);
    const today = todayISO();
    const defaultOrgID = (!isEdit && state.filters.scope.startsWith('ORG:'))
        ? Number(state.filters.scope.slice(4))
        : null;

    const d = isEdit ? tool : preset ? {
        org_id: defaultOrgID,
        category: preset.category,
        name: preset.name,
        part_number: '',
        serial_number: '',
        tool_id: '',
        measure_range: preset.measure_range || '',
        cal_date: today,
        cal_due: addMonthsISO(today, preset.months || 12),
        warn_days: preset.warn_days || 30,
        location: '',
        notes: '',
    } : {
        org_id: defaultOrgID,
        category: 'TORQUE',
        name: '',
        part_number: '',
        serial_number: '',
        tool_id: '',
        measure_range: '',
        cal_date: today,
        cal_due: addMonthsISO(today, 12),
        warn_days: 30,
        location: '',
        notes: '',
    };

    const isOthersOrgTool = isEdit && d.org_id && d.user_id !== currentCtx?.user?.id;
    const showScopePicker = state.orgs.length > 0 || Boolean(d.org_id);

    openModal(`
        <div class="modal-card">
            <div class="modal-header">
                <span class="panel-label" style="margin:0;">${isEdit ? L('MODIFICA STRUMENTO', 'EDIT TOOL', 'EDITAR HERRAMIENTA') : L('NUOVO STRUMENTO CALIBRATO', 'NEW CALIBRATED TOOL', 'NUEVA HERRAMIENTA CALIBRADA')}</span>
                <button type="button" class="btn-icon" id="tl-m-close">✕</button>
            </div>
            <form id="tl-form" style="display:flex; flex-direction:column; flex:1; min-height:0;">
                <div class="modal-body">
                    ${showScopePicker ? `
                        <div class="field-group" style="margin-bottom:10px;">
                            <label class="field-label" for="tl-org">${L('VISIBILITÀ / ORGANIZZAZIONE', 'VISIBILITY / ORGANIZATION', 'VISIBILIDAD / ORGANIZACIÓN')}</label>
                            <select id="tl-org" class="field-select" ${isOthersOrgTool ? 'disabled' : ''}>
                                ${!isOthersOrgTool ? `<option value="" ${!d.org_id ? 'selected' : ''}>🔒 ${L('Personale (visibile solo a me)', 'Personal (only visible to me)', 'Personal (visible solo para mí)')}</option>` : ''}
                                ${state.orgs.map(o => `
                                    <option value="${o.id}" ${Number(d.org_id) === o.id ? 'selected' : ''}>
                                        👥 ${esc(o.code ? `${o.code} — ${o.name}` : o.name)} (${L('condiviso con il team', 'shared with team', 'compartida con el equipo')})
                                    </option>
                                `).join('')}
                                ${d.org_id && !state.orgs.some(o => o.id === Number(d.org_id))
                                    ? `<option value="${d.org_id}" selected>👥 ${esc(d.org_name || 'ORG')}</option>`
                                    : ''}
                            </select>
                        </div>
                    ` : ''}

                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="tl-cat">${L('CATEGORIA', 'CATEGORY', 'CATEGORÍA')}</label>
                            <select id="tl-cat" class="field-select">
                                <option value="TORQUE" ${d.category === 'TORQUE' ? 'selected' : ''}>${L('TORQUE (Dinamometriche)', 'TORQUE (Torque Wrenches)', 'TORQUE (Llaves dinamométricas)')}</option>
                                <option value="PRESSURE" ${d.category === 'PRESSURE' ? 'selected' : ''}>${L('PRESSURE (Manometri / Pitot)', 'PRESSURE (Gauges / Pitot)', 'PRESSURE (Manómetros / Pitot)')}</option>
                                <option value="ELECTRICAL" ${d.category === 'ELECTRICAL' ? 'selected' : ''}>${L('ELECTRICAL (Multimetri / Crimpers)', 'ELECTRICAL (Multimeters / Crimpers)', 'ELECTRICAL (Multímetros / Crimpadoras)')}</option>
                                <option value="DIMENSIONAL" ${d.category === 'DIMENSIONAL' ? 'selected' : ''}>${L('DIMENSIONAL (Calibri / Micrometri)', 'DIMENSIONAL (Calipers / Micrometers)', 'DIMENSIONAL (Pies de rey / Micrómetros)')}</option>
                                <option value="SPECIAL" ${d.category === 'SPECIAL' ? 'selected' : ''}>${L('SPECIAL (Tensiometri / NDT)', 'SPECIAL (Tensiometers / NDT)', 'SPECIAL (Tensiómetros / NDT)')}</option>
                                <option value="OTHER" ${d.category === 'OTHER' ? 'selected' : ''}>OTHER</option>
                            </select>
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="tl-range">${L('RANGE DI MISURA', 'MEASUREMENT RANGE', 'RANGO DE MEDICIÓN')}</label>
                            <input type="text" id="tl-range" class="field-input" placeholder="${L('es.', 'e.g.', 'ej.')} 5–25 N·m / 0–300 PSI" value="${esc(d.measure_range)}">
                        </div>
                    </div>

                    <div class="field-group" style="margin-top:10px;">
                        <label class="field-label" for="tl-name">${L('DESCRIZIONE STRUMENTO *', 'TOOL DESCRIPTION *', 'DESCRIPCIÓN DE HERRAMIENTA *')}</label>
                        <input type="text" id="tl-name" class="field-input" required placeholder="${L('es. Chiave Dinamometrica Stahlwille 1/4&quot;', 'e.g. Stahlwille Torque Wrench 1/4&quot;', 'ej. Llave dinamométrica Stahlwille 1/4&quot;')}" value="${esc(d.name)}">
                    </div>

                    <div class="form-grid-3" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="tl-pn">PART NUMBER (P/N)</label>
                            <input type="text" id="tl-pn" class="field-input" placeholder="${L('es.', 'e.g.', 'ej.')} 730N/2" value="${esc(d.part_number)}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="tl-sn">SERIAL NUMBER (S/N)</label>
                            <input type="text" id="tl-sn" class="field-input" placeholder="${L('es.', 'e.g.', 'ej.')} SN-12345" value="${esc(d.serial_number)}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="tl-id">TOOL ID / ASSET</label>
                            <input type="text" id="tl-id" class="field-input" placeholder="${L('es.', 'e.g.', 'ej.')} T-042" value="${esc(d.tool_id)}">
                        </div>
                    </div>

                    <div class="form-grid-3" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="tl-caldate">${L('DATA TARATURA', 'CAL DATE', 'FECHA CALIBRACIÓN')}</label>
                            <input type="date" id="tl-caldate" class="field-input" value="${esc(d.cal_date)}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="tl-caldue">${L('SCADENZA (CAL DUE) *', 'CAL DUE DATE *', 'VENCIMIENTO (CAL DUE) *')}</label>
                            <input type="date" id="tl-caldue" class="field-input" required value="${esc(d.cal_due)}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="tl-warn">${L('AVVISO (GIORNI)', 'WARN (DAYS)', 'AVISO (DÍAS)')}</label>
                            <input type="number" id="tl-warn" class="field-input" min="1" max="365" value="${d.warn_days || 30}">
                        </div>
                    </div>

                    <div class="form-grid-2" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="tl-loc">${L('POSIZIONE / CASSETTA', 'LOCATION / TOOLBOX', 'UBICACIÓN / CAJA DE HERRAMIENTAS')}</label>
                            <input type="text" id="tl-loc" class="field-input" placeholder="${L('es. Cassetta #1 / Line Van', 'e.g. Toolbox #1 / Line Van', 'ej. Caja #1 / Line Van')}" value="${esc(d.location)}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="tl-notes">${L('NOTE / N° CERTIFICATO', 'NOTES / CERT NO.', 'NOTAS / N.º CERTIFICADO')}</label>
                            <input type="text" id="tl-notes" class="field-input" placeholder="${L('es. Cert. Lab #8821', 'e.g. Lab Cert #8821', 'ej. Cert. Lab #8821')}" value="${esc(d.notes)}">
                        </div>
                    </div>

                    <div id="tl-att-editor"></div>

                    <div id="tl-form-error" class="error-msg"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-ghost" id="tl-m-cancel">${L('ANNULLA', 'CANCEL', 'CANCELAR')}</button>
                    <button type="submit" class="btn-primary" id="tl-m-submit">${L('SALVA STRUMENTO', 'SAVE TOOL', 'GUARDAR HERRAMIENTA')}</button>
                </div>
            </form>
        </div>
    `);

    const isDemo = String(currentCtx?.user?.username || '').toLowerCase() === 'demo';
    const attEditor = mountAttachmentEditor({
        container: document.getElementById('tl-att-editor'),
        initialAttachments: isEdit ? (tool.attachments || []) : [],
        maxCount: state.maxAttachmentsPerTool,
        maxMB: state.maxAttachmentMB,
        isDemo,
        urlBuilder: toolAttachmentUrl,
        uploadUrlForId: (id) => `/api/tooling/${id}/attachments`,
        deleteUrlForAttId: (attId) => `/api/tooling/attachments/${attId}`,
        pasteScopeEl: document.getElementById('tl-form'),
        hintIT: 'Allega PDF certificato di taratura, foto etichetta calibrazione o incolla con Ctrl+V',
        hintEN: 'Attach lab calibration PDF, calibration sticker photo, or paste with Ctrl+V',
        hintES: 'Adjunta PDF de calibración, foto de etiqueta o pega con Ctrl+V',
    });

    const closeAll = () => {
        attEditor.cleanup();
        closeModal();
    };
    document.getElementById('tl-m-close').addEventListener('click', closeAll);
    document.getElementById('tl-m-cancel').addEventListener('click', closeAll);

    document.getElementById('tl-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const errEl = document.getElementById('tl-form-error');
        const submitBtn = document.getElementById('tl-m-submit');
        errEl.textContent = '';

        const orgSel = document.getElementById('tl-org');
        const orgVal = orgSel ? Number(orgSel.value) : 0;

        const payload = {
            org_id: orgVal > 0 ? orgVal : null,
            category: document.getElementById('tl-cat').value,
            name: document.getElementById('tl-name').value.trim(),
            part_number: document.getElementById('tl-pn').value.trim(),
            serial_number: document.getElementById('tl-sn').value.trim(),
            tool_id: document.getElementById('tl-id').value.trim(),
            measure_range: document.getElementById('tl-range').value.trim(),
            cal_date: document.getElementById('tl-caldate').value,
            cal_due: document.getElementById('tl-caldue').value,
            warn_days: parseInt(document.getElementById('tl-warn').value, 10) || 30,
            location: document.getElementById('tl-loc').value.trim(),
            notes: document.getElementById('tl-notes').value.trim(),
        };

        if (submitBtn) submitBtn.disabled = true;
        try {
            let savedId = isEdit ? tool.id : 0;
            if (isEdit) {
                await apiFetch(`/api/tooling/${tool.id}`, { method: 'PUT', body: JSON.stringify(payload) });
            } else {
                const res = await apiFetch('/api/tooling', { method: 'POST', body: JSON.stringify(payload) });
                savedId = res.tool?.id || 0;
            }
            if (savedId > 0 && !isDemo) {
                const sync = await attEditor.syncToServer(savedId);
                if (sync.errors.length > 0) {
                    toast(L(`Salvato ma alcuni allegati hanno fallito: ${sync.errors[0]}`, `Saved, but some attachments failed: ${sync.errors[0]}`, `Guardado, pero fallaron algunos adjuntos: ${sync.errors[0]}`), 'warn');
                }
            }
            toast(isEdit ? L('Strumento aggiornato', 'Tool updated', 'Herramienta actualizada') : L('Strumento salvato', 'Tool saved', 'Herramienta guardada'), 'ok');
            closeAll();
            await fetchTools();
        } catch (err) {
            errEl.textContent = err.message;
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    });
}

function openCalibrateModal(tool) {
    const today = todayISO();
    openModal(`
        <div class="modal-card modal-sm">
            <div class="modal-header">
                <span class="panel-label text-ok" style="margin:0;">↻ ${L('REGISTRA NUOVA TARATURA', 'LOG NEW CALIBRATION', 'REGISTRAR NUEVA CALIBRACIÓN')}</span>
                <button type="button" class="btn-icon" id="cal-close">✕</button>
            </div>
            <form id="cal-form">
                <div class="modal-body">
                    <div class="mono" style="font-size:13px; font-weight:600; margin-bottom:4px;">${esc(tool.name)}</div>
                    <div class="mono dim" style="font-size:10.5px; margin-bottom:12px;">${tool.serial_number ? `S/N: ${esc(tool.serial_number)}` : ''}</div>

                    <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px;">
                        <button type="button" class="toggle-btn" data-cal-m="6">${L('+6 MESI', '+6 MONTHS', '+6 MESES')}</button>
                        <button type="button" class="toggle-btn active" data-cal-m="12">${L('+1 ANNO', '+1 YEAR', '+1 AÑO')}</button>
                        <button type="button" class="toggle-btn" data-cal-m="24">${L('+2 ANNI', '+2 YEARS', '+2 AÑOS')}</button>
                    </div>

                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="cal-date">${L('DATA TARATURA', 'CAL DATE', 'FECHA CALIBRACIÓN')}</label>
                            <input type="date" id="cal-date" class="field-input" value="${today}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="cal-due">${L('NUOVA CAL DUE *', 'NEW CAL DUE *', 'NUEVA CAL DUE *')}</label>
                            <input type="date" id="cal-due" class="field-input" required value="${addMonthsISO(today, 12)}">
                        </div>
                    </div>
                    <div id="cal-error" class="error-msg"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-ghost" id="cal-cancel">${L('ANNULLA', 'CANCEL', 'CANCELAR')}</button>
                    <button type="submit" class="btn-ok">${L('SALVA TARATURA', 'SAVE CALIBRATION', 'GUARDAR CALIBRACIÓN')}</button>
                </div>
            </form>
        </div>
    `);

    document.getElementById('cal-close').addEventListener('click', closeModal);
    document.getElementById('cal-cancel').addEventListener('click', closeModal);
    document.querySelectorAll('[data-cal-m]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('[data-cal-m]').forEach(b => b.classList.toggle('active', b === btn));
            const base = document.getElementById('cal-date').value || today;
            document.getElementById('cal-due').value = addMonthsISO(base, Number(btn.dataset.calM));
        });
    });

    document.getElementById('cal-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
            await apiFetch(`/api/tooling/${tool.id}/calibrate`, {
                method: 'POST',
                body: JSON.stringify({
                    cal_date: document.getElementById('cal-date').value,
                    cal_due: document.getElementById('cal-due').value,
                }),
            });
            toast(L('Taratura aggiornata', 'Calibration updated', 'Calibración actualizada'), 'ok');
            closeModal();
            await fetchTools();
        } catch (err) {
            document.getElementById('cal-error').textContent = err.message;
        }
    });
}
