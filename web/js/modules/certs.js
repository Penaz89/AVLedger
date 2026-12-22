import { apiFetch, esc, formatDateIT, formatHours, todayISO, toast, openModal, closeModal } from '../api.js';
import { L } from '../i18n.js';
import {
    openAttachmentViewer,
    openAttachmentsModal,
    renderCardAttachmentsHTML,
    mountAttachmentEditor,
    triggerAttachmentDownload,
} from '../attachments.js?v=__APP_VERSION__';

function certAttachmentUrl(attId, download = false) {
    return `/api/certs/attachments/${attId}${download ? '?download=1' : ''}`;
}

const CAT_META = {
    LICENCE: { label: 'LICENCE', cls: 'badge' },
    AUTH: { label: 'AUTH', cls: 'badge badge-warn' },
    TRAINING: { label: 'TRAINING', cls: 'badge badge-ok' },
    AIRSIDE: { label: 'AIRSIDE', cls: 'badge badge-cx' },
    MEDICAL: { label: 'MEDICAL', cls: 'badge badge-dim' },
    OTHER: { label: 'OTHER', cls: 'badge badge-dim' },
};

const PRESETS = [
    { name: 'Part-66 AML Licence', category: 'LICENCE', warn_days: 180, years: 5 },
    { name: 'Company Certification Auth', category: 'AUTH', warn_days: 60, years: 2 },
    { name: 'Human Factors (HF)', category: 'TRAINING', warn_days: 60, years: 2 },
    { name: 'EWIS', category: 'TRAINING', warn_days: 60, years: 2 },
    { name: 'Fuel Tank Safety (FTS)', category: 'TRAINING', warn_days: 60, years: 2 },
    { name: 'Part-145 Continuation Training', category: 'TRAINING', warn_days: 60, years: 2 },
    { name: 'Airport Badge / Airside Driving', category: 'AIRSIDE', warn_days: 45, years: 1 },
    { name: 'Engine Run-Up / Towing Auth', category: 'AUTH', warn_days: 60, years: 2 },
];

const state = {
    certs: [],
    summary: { total: 0, ok: 0, warn: 0, expired: 0, recency_months: 0 },
    recency: null,
    maxAttachmentMB: 10,
    maxAttachmentsPerCert: 10,
    filters: {
        category: 'ALL',
        alertsOnly: false,
    },
};

let currentCtx = null;

function addYearsISO(baseISO, years) {
    const [y, m, d] = (baseISO || todayISO()).split('-').map(Number);
    const dt = new Date(Date.UTC(y + years, m - 1, d));
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
}

export async function renderCerts(root, ctx, params = {}) {
    currentCtx = ctx;
    if (params.alertsOnly) state.filters.alertsOnly = true;

    renderShell(root);
    await fetchCerts();

    if (params.action === 'new') {
        openCertModal(null);
    }
}

function renderShell(root) {
    root.innerHTML = `
        <div class="header-bar">
            <div>
                <div class="header-title">CERTS &amp; CURRENCY</div>
                <div class="header-sub">${L('SCADENZIARIO LICENZE · CORSI RICORRENTI · EASA 6/24M RECENCY MONITOR', 'LICENCE TRACKER · RECURRENT TRAININGS · EASA 6/24M RECENCY MONITOR', 'CONTROL DE LICENCIAS · CURSOS RECURRENTES · EASA 6/24M RECENCY MONITOR')}</div>
            </div>
            <div class="header-actions">
                <button type="button" class="btn-primary" id="ct-btn-new">${L('+ NUOVA SCADENZA', '+ NEW CERT / EXPIRY', '+ NUEVO VENCIMIENTO')}</button>
            </div>
        </div>

        <div id="ct-kpis" class="kpi-grid"></div>
        <div id="ct-recency-panel" style="margin-bottom:14px;"></div>

        <!-- Quick Presets -->
        <div class="panel" style="margin-bottom:12px;">
            <div class="panel-header" style="margin-bottom:8px;">
                <span class="panel-label">${L('AGGIUNTA RAPIDA PRESET AME', 'QUICK-ADD AME PRESETS', 'AÑADIR PRESETS RÁPIDOS AME')}</span>
                <span class="dim-small">${L('1 CLICK PRECOMPILATO', '1-CLICK PREFILL', 'PRECARGA EN 1 CLIC')}</span>
            </div>
            <div class="preset-chips">
                ${PRESETS.map((p, idx) => `
                    <button type="button" class="ata-chip" data-ct-preset="${idx}">+ ${esc(p.name)}</button>
                `).join('')}
            </div>
        </div>

        <!-- Filter Pills -->
        <div class="panel filters-panel">
            <div class="filter-pills-row" id="ct-pills" style="margin-top:0;"></div>
        </div>

        <div id="ct-grid" class="certs-grid"></div>
    `;

    document.getElementById('ct-btn-new').addEventListener('click', () => openCertModal(null));
    root.querySelectorAll('[data-ct-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
            const p = PRESETS[Number(btn.dataset.ctPreset)];
            if (p) openCertModal(null, p);
        });
    });

    renderPills();
}

function renderPills() {
    const el = document.getElementById('ct-pills');
    if (!el) return;
    const f = state.filters;
    const cats = ['ALL', 'LICENCE', 'AUTH', 'TRAINING', 'AIRSIDE', 'MEDICAL', 'OTHER'];
    el.innerHTML = `
        ${cats.map(c => `
            <button type="button" class="toggle-btn ${f.category === c ? 'active' : ''}" data-ct-cat="${c}">
                ${c === 'ALL' ? L('TUTTI', 'ALL', 'TODOS') : c}
            </button>
        `).join('')}
        <span class="filter-divider"></span>
        <button type="button" class="toggle-btn ${f.alertsOnly ? 'active' : ''}" data-color="warn" id="ct-alerts-toggle">⚠ ${L('SOLO AVVISI', 'ALERTS ONLY', 'SOLO AVISOS')}</button>
    `;

    el.querySelectorAll('[data-ct-cat]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.filters.category = btn.dataset.ctCat;
            renderPills();
            fetchCerts();
        });
    });
    el.querySelector('#ct-alerts-toggle').addEventListener('click', () => {
        state.filters.alertsOnly = !state.filters.alertsOnly;
        renderPills();
        fetchCerts();
    });
}

async function fetchCerts() {
    const p = new URLSearchParams();
    if (state.filters.category !== 'ALL') p.set('category', state.filters.category);
    if (state.filters.alertsOnly) p.set('status', 'ALERTS');

    try {
        const res = await apiFetch(`/api/certs?${p.toString()}`);
        state.certs = res.certs || [];
        state.summary = res.summary || { total: 0, ok: 0, warn: 0, expired: 0, recency_months: 0 };
        state.recency = res.recency || null;
        if (res.max_attachment_mb) state.maxAttachmentMB = Number(res.max_attachment_mb) || 10;
        if (res.max_attachments_per_cert) state.maxAttachmentsPerCert = Number(res.max_attachments_per_cert) || 10;
        currentCtx?.updateCertsBadge(state.summary);
        renderKPIs();
        renderRecency();
        renderGrid();
    } catch (err) {
        toast(err.message, 'error');
    }
}

function renderKPIs() {
    const s = state.summary;
    const rec = state.recency;
    const el = document.getElementById('ct-kpis');
    if (!el) return;

    const recM = rec ? rec.active_months : (s.recency_months || 0);
    const recOk = rec ? rec.current : recM >= 6;

    el.innerHTML = `
        <div class="kpi-card">
            <div class="kpi-label">${L('VALIDI (OK)', 'VALID (OK)', 'VÁLIDOS (OK)')}</div>
            <div class="kpi-value ok">${s.ok}</div>
            <div class="kpi-sub">${L('TOTALE MONITORATI', 'TOTAL TRACKED', 'TOTAL CONTROLADOS')}: ${s.total}</div>
        </div>
        <div class="kpi-card">
            <div class="kpi-label">${L('IN SCADENZA', 'EXPIRING SOON', 'PRÓXIMOS A VENCER')}</div>
            <div class="kpi-value ${s.warn > 0 ? 'warn' : ''}">${s.warn}</div>
            <div class="kpi-sub">${L('ENTRO SOGLIA AVVISO', 'WITHIN WARN WINDOW', 'DENTRO DEL UMBRAL DE AVISO')}</div>
        </div>
        <div class="kpi-card">
            <div class="kpi-label">${L('SCADUTI', 'EXPIRED', 'CADUCADOS')}</div>
            <div class="kpi-value" style="color:${s.expired > 0 ? 'var(--crit)' : 'var(--dim)'};">${s.expired}</div>
            <div class="kpi-sub">${s.expired > 0 ? L('AZIONE RICHIESTA', 'ACTION REQUIRED', 'ACCIÓN REQUERIDA') : L('NESSUNO SCADUTO', 'NONE EXPIRED', 'NINGUNO CADUCADO')}</div>
        </div>
        <div class="kpi-card">
            <div class="kpi-label">RECENCY EASA 24M</div>
            <div class="kpi-value ${recOk ? 'ok' : 'warn'}">${recM}<span class="dim" style="font-size:13px;">/6 ${L('MESI', 'MOS', 'MESES')}</span></div>
            <div class="kpi-sub">${recOk ? 'CURRENT (LOGBOOK)' : L('SOTTO SOGLIA 6/24', 'BELOW 6/24 THRESHOLD', 'BAJO UMBRAL 6/24')}</div>
        </div>
    `;
}

function renderRecency() {
    const wrap = document.getElementById('ct-recency-panel');
    const rec = state.recency;
    if (!wrap || !rec) return;

    const cells = (rec.timeline || []).map(b => `
        <div class="rec-cell ${b.tasks > 0 ? 'active' : ''}" title="${esc(b.label)}: ${b.tasks} ${L('task', 'tasks', 'tareas')}">
            <span class="rec-cell-bar"></span>
            <span class="rec-cell-lbl">${esc(b.label.split(' ')[0])}</span>
        </div>
    `).join('');

    const acRows = (rec.by_aircraft || []).length > 0
        ? `<div class="rec-ac-list">
            ${rec.by_aircraft.map(a => `
                <div class="rec-ac-row">
                    <span class="mono" style="font-size:11.5px; color:var(--text);">${esc(a.aircraft_type)}</span>
                    <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                        <span class="mono dim" style="font-size:10px;">${a.tasks} ${L('task', 'tasks', 'tareas')} · ${formatHours(a.hours)}h · ${L('ultima', 'last', 'última')} ${formatDateIT(a.last_date)}</span>
                        <span class="badge ${a.current ? 'badge-ok' : 'badge-warn'}">${a.active_months}/6 ${L('MESI', 'MOS', 'MESES')}</span>
                    </div>
                </div>
            `).join('')}
           </div>`
        : `<div class="dim-small" style="margin-top:8px;">${L('Registra attività nel Logbook per alimentare automaticamente il monitor Recency 6/24 mesi.', 'Log maintenance entries in your Logbook to automatically feed the 6/24-month Recency monitor.', 'Registra actividades en tu Logbook para alimentar automáticamente el monitor de Recency 6/24M.')}</div>`;

    wrap.innerHTML = `
        <div class="panel">
            <div class="panel-header">
                <span class="panel-label">${L('EASA PART-66 / 145 RECENCY MONITOR (ULTIMI 24 MESI LIVE DAL LOGBOOK)', 'EASA PART-66 / 145 RECENCY MONITOR (ROLLING 24 MONTHS FROM LOGBOOK)', 'EASA PART-66 / 145 RECENCY MONITOR (ÚLTIMOS 24 MESES EN VIVO DEL LOGBOOK)')}</span>
                <span class="badge ${rec.current ? 'badge-ok' : 'badge-warn'}">
                    ${rec.current ? `CURRENT · ${rec.active_months}/24 ${L('MESI ATTIVI', 'ACTIVE MOS', 'MESES ACTIVOS')}` : `${rec.active_months}/6 ${L('MESI ATTIVI', 'ACTIVE MOS', 'MESES ACTIVOS')}`}
                </span>
            </div>
            <div class="rec-timeline">${cells}</div>
            <div class="memos-list" style="margin-top:10px; padding-top:8px;">
                <div class="memo ${rec.current ? 'ok' : 'warn'}">
                    <span>•</span>
                    <span>${L('Finestra', 'Window', 'Ventana')} ${formatDateIT(rec.window_start)} → ${formatDateIT(rec.window_end)}: <strong>${rec.active_months} ${L('mesi attivi', 'active months', 'meses activos')}</strong> (${rec.total_tasks} ${L('task', 'tasks', 'tareas')} · ${formatHours(rec.total_hours)} ${L('ore', 'hours', 'horas')})</span>
                </div>
            </div>
            ${acRows}
        </div>
    `;
}

function formatDaysBadge(c) {
    if (c.status === 'EXPIRED') {
        const d = Math.abs(c.days_left);
        return `<span class="cert-countdown crit">${L(`SCADUTO ${d}G FA`, `EXPIRED ${d}D AGO`, `CADUCADO HACE ${d}D`)}</span>`;
    }
    if (c.status === 'WARN') {
        return `<span class="cert-countdown warn">${c.days_left === 0 ? L('SCADE OGGI', 'EXPIRES TODAY', 'CADUCA HOY') : L(`${c.days_left} GG RIMASTI`, `${c.days_left} DAYS LEFT`, `QUEDAN ${c.days_left} DÍAS`)}</span>`;
    }
    return `<span class="cert-countdown ok">${c.days_left} ${L('GG', 'DAYS', 'DÍAS')}</span>`;
}

function calcProgressPct(c) {
    if (!c.issue_date || !c.expiry_date) return null;
    const t0 = Date.parse(c.issue_date);
    const t1 = Date.parse(c.expiry_date);
    const now = Date.now();
    if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) return null;
    const pct = ((t1 - now) / (t1 - t0)) * 100;
    return Math.max(0, Math.min(100, Math.round(pct)));
}

function renderGrid() {
    const grid = document.getElementById('ct-grid');
    if (!grid) return;

    if (state.certs.length === 0) {
        grid.innerHTML = `
            <div class="empty-state" style="grid-column:1/-1;">
                ${L(
                    'Nessuna scadenza registrata.<br>Usa i <strong>preset AME</strong> qui sopra (Part-66 AML, Human Factors, EWIS, FTS, Airport Badge...) o clicca <strong>+ NUOVA SCADENZA</strong>.',
                    'No certificates or deadlines yet.<br>Use the <strong>AME presets</strong> above (Part-66 AML, Human Factors, EWIS, FTS, Airport Badge...) or click <strong>+ NEW CERT / EXPIRY</strong>.',
                    'Aún no hay certificados ni vencimientos registrados.<br>Usa los <strong>presets AME</strong> de arriba (Part-66 AML, Human Factors, EWIS, FTS, Airport Badge...) o pulsa <strong>+ NUEVO VENCIMIENTO</strong>.'
                )}
            </div>`;
        return;
    }

    grid.innerHTML = state.certs.map(c => {
        const meta = CAT_META[c.category] || CAT_META.OTHER;
        const pct = calcProgressPct(c);
        const stLower = c.status.toLowerCase();
        const atts = Array.isArray(c.attachments) ? c.attachments : [];
        return `
            <article class="cert-card status-${stLower}">
                <div class="cert-card-top">
                    <div style="display:flex; gap:5px; align-items:center; flex-wrap:wrap;">
                        <span class="${meta.cls}">${meta.label}</span>
                        ${atts.length > 0 ? `<button type="button" class="badge ct-att-badge" data-ct-atts="${c.id}" title="${L('Apri documenti allegati', 'Open attached documents', 'Abrir documentos adjuntos')}">📎 ${atts.length}</button>` : ''}
                    </div>
                    ${formatDaysBadge(c)}
                </div>

                <div class="cert-card-title">${esc(c.name)}</div>

                <div class="cert-card-meta">
                    ${c.cert_number ? `<div><span class="dim">${L('N°', 'NO.', 'N.º')}:</span> ${esc(c.cert_number)}</div>` : ''}
                    ${c.issuer ? `<div><span class="dim">${L('ENTE', 'ISSUER', 'EMISOR')}:</span> ${esc(c.issuer)}</div>` : ''}
                    <div>
                        <span class="dim">${L('SCADENZA', 'EXPIRY', 'VENCIMIENTO')}:</span>
                        <strong class="${c.status === 'EXPIRED' ? 'text-crit' : c.status === 'WARN' ? 'text-warn' : 'text-label'}">${formatDateIT(c.expiry_date)}</strong>
                        ${c.issue_date ? `<span class="dim"> (${L('dal', 'from', 'desde')} ${formatDateIT(c.issue_date)})</span>` : ''}
                    </div>
                </div>

                ${pct !== null ? `
                    <div class="cert-bar" title="${L('Validità residua', 'Remaining validity', 'Validez restante')}: ${pct}%">
                        <div class="cert-bar-fill status-${stLower}" style="width:${pct}%;"></div>
                    </div>
                ` : ''}

                ${c.notes ? `<div class="dim-small" style="line-height:1.45;">${esc(c.notes)}</div>` : ''}
                ${renderCardAttachmentsHTML(c.id, atts, 'ct')}

                <div class="cert-card-foot">
                    <span class="mono dim" style="font-size:9.5px;">${L('AVVISO', 'WARN', 'AVISO')}: ${c.warn_days} ${L('GG', 'D', 'D')}</span>
                    <div class="fleet-card-actions">
                        <button type="button" class="btn-ok btn-sm" data-ct-renew="${c.id}" title="${L('Rinnova scadenza', 'Renew certificate', 'Renovar certificado')}">↻ ${L('RINNOVA', 'RENEW', 'RENOVAR')}</button>
                        <button type="button" class="btn-icon" data-ct-edit="${c.id}" title="${L('Modifica', 'Edit', 'Editar')}">✎</button>
                        <button type="button" class="btn-icon danger" data-ct-del="${c.id}" title="${L('Elimina', 'Delete', 'Eliminar')}">✕</button>
                    </div>
                </div>
            </article>
        `;
    }).join('');

    grid.querySelectorAll('[data-ct-atts]').forEach(btn => {
        btn.addEventListener('click', () => {
            const cert = state.certs.find(c => c.id === Number(btn.dataset.ctAtts));
            if (!cert) return;
            openAttachmentsModal({
                title: cert.name,
                subtitle: [cert.cert_number, cert.issuer].filter(Boolean).join(' · '),
                attachments: cert.attachments || [],
                urlBuilder: certAttachmentUrl,
                onEdit: () => openCertModal(cert),
            });
        });
    });
    grid.querySelectorAll('[data-ct-open-att]').forEach(btn => {
        btn.addEventListener('click', () => {
            const cert = state.certs.find(c => c.id === Number(btn.dataset.ctOpenEntity));
            if (cert) openAttachmentViewer(cert.attachments || [], Number(btn.dataset.ctOpenAtt), certAttachmentUrl);
        });
    });
    grid.querySelectorAll('[data-ct-dl-att]').forEach(btn => {
        btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            triggerAttachmentDownload(certAttachmentUrl(Number(btn.dataset.ctDlAtt), true), btn.dataset.ctDlName || 'certificate', btn);
        });
    });

    grid.querySelectorAll('[data-ct-renew]').forEach(btn => {
        btn.addEventListener('click', () => {
            const cert = state.certs.find(c => c.id === Number(btn.dataset.ctRenew));
            if (cert) openRenewModal(cert);
        });
    });
    grid.querySelectorAll('[data-ct-edit]').forEach(btn => {
        btn.addEventListener('click', () => {
            const cert = state.certs.find(c => c.id === Number(btn.dataset.ctEdit));
            if (cert) openCertModal(cert);
        });
    });
    grid.querySelectorAll('[data-ct-del]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const cert = state.certs.find(c => c.id === Number(btn.dataset.ctDel));
            if (!cert) return;
            if (!confirm(L(`Eliminare "${cert.name}" dalle scadenze?`, `Delete "${cert.name}" from certificates?`, `¿Eliminar "${cert.name}" de los certificados?`))) return;
            try {
                await apiFetch(`/api/certs/${cert.id}`, { method: 'DELETE' });
                toast(L('Scadenza eliminata', 'Certificate deleted', 'Certificado eliminado'), 'warn');
                await fetchCerts();
            } catch (err) {
                toast(err.message, 'error');
            }
        });
    });
}

function openCertModal(cert, preset = null) {
    const isEdit = Boolean(cert);
    const user = currentCtx?.user || {};
    const today = todayISO();

    const d = isEdit ? cert : preset ? {
        category: preset.category,
        name: preset.name,
        cert_number: preset.category === 'LICENCE' ? (user.licence_number || '') : '',
        issuer: preset.category === 'AUTH' ? (user.organization || '') : '',
        issue_date: today,
        expiry_date: addYearsISO(today, preset.years || 2),
        warn_days: preset.warn_days || 60,
        notes: '',
    } : {
        category: 'TRAINING',
        name: '',
        cert_number: '',
        issuer: '',
        issue_date: today,
        expiry_date: addYearsISO(today, 2),
        warn_days: 60,
        notes: '',
    };

    openModal(`
        <div class="modal-card">
            <div class="modal-header">
                <span class="panel-label" style="margin:0;">${isEdit ? L('MODIFICA SCADENZA', 'EDIT CERTIFICATE', 'EDITAR CERTIFICADO') : L('NUOVA SCADENZA / CERTIFICATO', 'NEW CERTIFICATE / EXPIRY', 'NUEVO CERTIFICADO / VENCIMIENTO')}</span>
                <button type="button" class="btn-icon" id="ct-m-close">✕</button>
            </div>
            <form id="ct-form" style="display:flex; flex-direction:column; flex:1; min-height:0;">
                <div class="modal-body">
                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="ct-cat">${L('CATEGORIA', 'CATEGORY', 'CATEGORÍA')}</label>
                            <select id="ct-cat" class="field-select">
                                <option value="LICENCE" ${d.category === 'LICENCE' ? 'selected' : ''}>LICENCE (Part-66 AML)</option>
                                <option value="AUTH" ${d.category === 'AUTH' ? 'selected' : ''}>AUTH (Company / Run-up / Towing)</option>
                                <option value="TRAINING" ${d.category === 'TRAINING' ? 'selected' : ''}>TRAINING (HF / EWIS / FTS / Cont.)</option>
                                <option value="AIRSIDE" ${d.category === 'AIRSIDE' ? 'selected' : ''}>${L('AIRSIDE (Badge / Patente)', 'AIRSIDE (Badge / Airside Driving)', 'AIRSIDE (Tarjeta / Conducción Airside)')}</option>
                                <option value="MEDICAL" ${d.category === 'MEDICAL' ? 'selected' : ''}>${L('MEDICAL (Visita / Color Vision)', 'MEDICAL (Exam / Color Vision)', 'MEDICAL (Reconocimiento / Color Vision)')}</option>
                                <option value="OTHER" ${d.category === 'OTHER' ? 'selected' : ''}>OTHER</option>
                            </select>
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="ct-warn">${L('SOGLIA AVVISO (GIORNI)', 'WARNING THRESHOLD (DAYS)', 'UMBRAL DE AVISO (DÍAS)')}</label>
                            <input type="number" id="ct-warn" class="field-input" min="1" max="365" value="${d.warn_days || 60}">
                        </div>
                    </div>

                    <div class="field-group" style="margin-top:10px;">
                        <label class="field-label" for="ct-name">${L('NOME CERTIFICATO / SCADENZA *', 'CERTIFICATE / EXPIRY NAME *', 'NOMBRE DEL CERTIFICADO / VENCIMIENTO *')}</label>
                        <input type="text" id="ct-name" class="field-input" required placeholder="${L('es.', 'e.g.', 'ej.')} Human Factors / Part-66 AML" value="${esc(d.name)}">
                    </div>

                    <div class="form-grid-2" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="ct-num">${L('NUMERO / ID CERTIFICATO', 'CERTIFICATE / ID NUMBER', 'NÚMERO / ID DE CERTIFICADO')}</label>
                            <input type="text" id="ct-num" class="field-input" placeholder="${L('es. IT.66.XXXXX', 'e.g. IT.66.XXXXX', 'ej. ES.66.XXXXX')}" value="${esc(d.cert_number)}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="ct-issuer">${L('ENTE / ORGANIZZAZIONE', 'ISSUER / ORGANIZATION', 'ENTIDAD / ORGANIZACIÓN')}</label>
                            <input type="text" id="ct-issuer" class="field-input" placeholder="${L('es. ENAC / Part-145', 'e.g. ENAC / Part-145', 'ej. AESA / Part-145')}" value="${esc(d.issuer)}">
                        </div>
                    </div>

                    <div class="form-grid-2" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="ct-issue">${L('DATA RILASCIO', 'ISSUE DATE', 'FECHA DE EMISIÓN')}</label>
                            <input type="date" id="ct-issue" class="field-input" value="${esc(d.issue_date)}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="ct-exp">${L('DATA SCADENZA *', 'EXPIRY DATE *', 'FECHA DE VENCIMIENTO *')}</label>
                            <input type="date" id="ct-exp" class="field-input" required value="${esc(d.expiry_date)}">
                        </div>
                    </div>

                    <div class="field-group" style="margin-top:10px;">
                        <label class="field-label" for="ct-notes">${L('NOTE', 'NOTES', 'NOTAS')}</label>
                        <input type="text" id="ct-notes" class="field-input" placeholder="${L('Note opzionali, link corso, promemoria...', 'Optional notes, course link, reminder...', 'Notas opcionales, enlace del curso, recordatorio...')}" value="${esc(d.notes)}">
                    </div>

                    <div id="ct-att-editor"></div>

                    <div id="ct-form-error" class="error-msg"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-ghost" id="ct-m-cancel">${L('ANNULLA', 'CANCEL', 'CANCELAR')}</button>
                    <button type="submit" class="btn-primary" id="ct-m-submit">${L('SALVA SCADENZA', 'SAVE CERTIFICATE', 'GUARDAR CERTIFICADO')}</button>
                </div>
            </form>
        </div>
    `);

    const isDemo = String(user.username || '').toLowerCase() === 'demo';
    const attEditor = mountAttachmentEditor({
        container: document.getElementById('ct-att-editor'),
        initialAttachments: isEdit ? (cert.attachments || []) : [],
        maxCount: state.maxAttachmentsPerCert,
        maxMB: state.maxAttachmentMB,
        isDemo,
        urlBuilder: certAttachmentUrl,
        uploadUrlForId: (id) => `/api/certs/${id}/attachments`,
        deleteUrlForAttId: (attId) => `/api/certs/attachments/${attId}`,
        pasteScopeEl: document.getElementById('ct-form'),
        hintIT: 'Allega PDF licenza AML, attestati EWIS/HF/FTS, foto badge o incolla con Ctrl+V',
        hintEN: 'Attach AML licence PDF, EWIS/HF/FTS certificates, badge photo, or paste with Ctrl+V',
        hintES: 'Adjunta PDF de licencia AML, certificados EWIS/HF/FTS, foto o pega con Ctrl+V',
    });

    const closeAll = () => {
        attEditor.cleanup();
        closeModal();
    };
    document.getElementById('ct-m-close').addEventListener('click', closeAll);
    document.getElementById('ct-m-cancel').addEventListener('click', closeAll);

    document.getElementById('ct-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const errEl = document.getElementById('ct-form-error');
        const submitBtn = document.getElementById('ct-m-submit');
        errEl.textContent = '';

        const payload = {
            category: document.getElementById('ct-cat').value,
            name: document.getElementById('ct-name').value.trim(),
            cert_number: document.getElementById('ct-num').value.trim(),
            issuer: document.getElementById('ct-issuer').value.trim(),
            issue_date: document.getElementById('ct-issue').value,
            expiry_date: document.getElementById('ct-exp').value,
            warn_days: parseInt(document.getElementById('ct-warn').value, 10) || 60,
            notes: document.getElementById('ct-notes').value.trim(),
        };

        if (submitBtn) submitBtn.disabled = true;
        try {
            let savedId = isEdit ? cert.id : 0;
            if (isEdit) {
                await apiFetch(`/api/certs/${cert.id}`, { method: 'PUT', body: JSON.stringify(payload) });
            } else {
                const res = await apiFetch('/api/certs', { method: 'POST', body: JSON.stringify(payload) });
                savedId = res.cert?.id || 0;
            }
            if (savedId > 0 && !isDemo) {
                const sync = await attEditor.syncToServer(savedId);
                if (sync.errors.length > 0) {
                    toast(L(`Salvato ma alcuni allegati hanno fallito: ${sync.errors[0]}`, `Saved, but some attachments failed: ${sync.errors[0]}`, `Guardado, pero fallaron algunos adjuntos: ${sync.errors[0]}`), 'warn');
                }
            }
            toast(isEdit ? L('Scadenza aggiornata', 'Certificate updated', 'Certificado actualizado') : L('Scadenza salvata', 'Certificate saved', 'Certificado guardado'), 'ok');
            closeAll();
            await fetchCerts();
        } catch (err) {
            errEl.textContent = err.message;
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    });
}

function openRenewModal(cert) {
    const today = todayISO();
    const defaultYears = cert.category === 'LICENCE' ? 5 : cert.category === 'AIRSIDE' ? 1 : 2;
    const suggestedExp = addYearsISO(today, defaultYears);

    openModal(`
        <div class="modal-card modal-sm">
            <div class="modal-header">
                <span class="panel-label text-ok" style="margin:0;">↻ ${L('RINNOVA CERTIFICATO', 'RENEW CERTIFICATE', 'RENOVAR CERTIFICADO')}</span>
                <button type="button" class="btn-icon" id="rn-close">✕</button>
            </div>
            <form id="rn-form">
                <div class="modal-body">
                    <div class="mono" style="font-size:13px; font-weight:600; margin-bottom:12px;">${esc(cert.name)}</div>

                    <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px;">
                        <button type="button" class="toggle-btn" data-rn-yrs="1">${L('+1 ANNO', '+1 YEAR', '+1 AÑO')}</button>
                        <button type="button" class="toggle-btn" data-rn-yrs="2">${L('+2 ANNI', '+2 YEARS', '+2 AÑOS')}</button>
                        <button type="button" class="toggle-btn" data-rn-yrs="5">${L('+5 ANNI', '+5 YEARS', '+5 AÑOS')}</button>
                    </div>

                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="rn-issue">${L('DATA RINNOVO', 'RENEWAL DATE', 'FECHA DE RENOVACIÓN')}</label>
                            <input type="date" id="rn-issue" class="field-input" value="${today}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="rn-exp">${L('NUOVA SCADENZA *', 'NEW EXPIRY *', 'NUEVO VENCIMIENTO *')}</label>
                            <input type="date" id="rn-exp" class="field-input" required value="${suggestedExp}">
                        </div>
                    </div>

                    <div class="field-group" style="margin-top:10px;">
                        <label class="field-label" for="rn-num">${L('NUOVO N° CERTIFICATO (OPZIONALE)', 'NEW CERTIFICATE NO. (OPTIONAL)', 'NUEVO N.º DE CERTIFICADO (OPCIONAL)')}</label>
                        <input type="text" id="rn-num" class="field-input" value="${esc(cert.cert_number || '')}">
                    </div>
                    <div id="rn-error" class="error-msg"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-ghost" id="rn-cancel">${L('ANNULLA', 'CANCEL', 'CANCELAR')}</button>
                    <button type="submit" class="btn-ok">${L('CONFERMA RINNOVO', 'CONFIRM RENEWAL', 'CONFIRMAR RENOVACIÓN')}</button>
                </div>
            </form>
        </div>
    `);

    document.getElementById('rn-close').addEventListener('click', closeModal);
    document.getElementById('rn-cancel').addEventListener('click', closeModal);
    document.querySelectorAll('[data-rn-yrs]').forEach(btn => {
        btn.addEventListener('click', () => {
            const base = document.getElementById('rn-issue').value || today;
            document.getElementById('rn-exp').value = addYearsISO(base, Number(btn.dataset.rnYrs));
        });
    });

    document.getElementById('rn-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
            await apiFetch(`/api/certs/${cert.id}/renew`, {
                method: 'POST',
                body: JSON.stringify({
                    issue_date: document.getElementById('rn-issue').value,
                    expiry_date: document.getElementById('rn-exp').value,
                    cert_number: document.getElementById('rn-num').value.trim(),
                }),
            });
            toast(L('Certificato rinnovato', 'Certificate renewed', 'Certificado renovado'), 'ok');
            closeModal();
            await fetchCerts();
        } catch (err) {
            document.getElementById('rn-error').textContent = err.message;
        }
    });
}
