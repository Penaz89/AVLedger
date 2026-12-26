import { apiFetch, esc, formatDateIT, formatHours, openModal, closeModal } from './api.js';
import { ATA_CHAPTERS } from './ata.js';
import { L, localizeShiftName } from './i18n.js';

const QUICK_COMMANDS = [
    { route: 'logbook', params: { action: 'new' }, icon: '▤', titleIT: 'Nuova Task Logbook', titleEN: 'New Logbook Task', titleES: 'Nueva tarea Logbook', sub: 'LOGBOOK', kw: 'nuova task nueva tarea logbook entry part-66' },
    { route: 'logbook', params: { tab: 'summary' }, icon: '◫', titleIT: 'Riepilogo Part-66 / Copertina PDF', titleEN: 'Part-66 Summary & PDF Cover Sheet', titleES: 'Resumen Part-66 y Portada PDF', sub: 'LOGBOOK', kw: 'summary riepilogo resumen part-66 cover sheet copertina portada aml ata continuity pdf' },
    { route: 'notes', params: { action: 'new' }, icon: '✎', titleIT: 'Nuova Nota / Ref Markdown', titleEN: 'New Markdown Note / Ref', titleES: 'Nueva nota / Ref Markdown', sub: 'NOTES & REF', kw: 'nuova nota nueva ref amm pn markdown handover relevo' },
    { route: 'mel', params: { tab: 'mel' }, icon: '◷', titleIT: 'Calcolatore MEL (Cat A/B/C/D)', titleEN: 'MEL Calculator (Cat A/B/C/D)', titleES: 'Calculadora MEL (Cat A/B/C/D)', sub: 'MEL & DD', kw: 'mel cat a b c d scadenza vencimiento caducidad utc zulu' },
    { route: 'mel', params: { tab: 'dd' }, icon: '⚠', titleIT: 'Calcolatore Deferred Defects (DD 60g)', titleEN: 'Deferred Defects Calculator (DD 60d)', titleES: 'Calculadora Deferred Defects (DD 60d)', sub: 'MEL & DD', kw: 'dd deferred defect 60 giorni dias custom diferidos' },
    { route: 'tools', params: { tab: 'torque' }, icon: '⚙', titleIT: 'Torque & Crowfoot Calculator', titleEN: 'Torque & Crowfoot Calculator', titleES: 'Calculadora Torque y Crowfoot', sub: 'UTILITIES', kw: 'torque crowfoot drag run-on nm lbft coppia par apriete llave' },
    { route: 'tools', params: { tab: 'conv' }, icon: '⚙', titleIT: 'Conversioni Pressione / Fuel / Refuel Uplift / Pollici', titleEN: 'Pressure / Fuel / Refuel Uplift / Inch Converters', titleES: 'Conversor Presión / Combustible / Refuel Uplift / Pulgadas', sub: 'UTILITIES', kw: 'psi bar fuel refuel uplift fob discrepancy rifornimento repostaje combustible jet a1 kg lb pollici pulgadas mm' },
    { route: 'tools', params: { tab: 'tires' }, icon: '⚙', titleIT: 'Compensazione Pressione Gomme / N₂', titleEN: 'Tires / N₂ Pressure Compensation', titleES: 'Compensación Presión Neumáticos / N₂', sub: 'UTILITIES', kw: 'n2 azoto nitrogeno gomme neumaticos ruedas tire pressure loaded unloaded temperatura' },
    { route: 'tools', params: { tab: 'hardware' }, icon: '⚙', titleIT: 'Hardware, Sheet Metal, Lockwire & Drill (AN / NAS)', titleEN: 'Hardware, Sheet Metal, Lockwire & Drill (AN / NAS)', titleES: 'Tornillería, Chapa, Lockwire y Brocas (AN / NAS)', sub: 'UTILITIES', kw: 'an nas drill punte brocas rivetti remaches hi-lok socket sheet metal lamiera chapa bend allowance setback lockwire safety wire ms20995' },
    { route: 'tools', params: { tab: 'avionics' }, icon: '⚙', titleIT: 'Avionics / Electrical (AWG · Ohm · 400Hz · ARINC 429 · VSWR)', titleEN: 'Avionics / Electrical (AWG · Ohm · 400Hz · ARINC 429 · VSWR)', titleES: 'Aviónica / Electricidad (AWG · Ohm · 400Hz · ARINC 429 · VSWR)', sub: 'UTILITIES', kw: 'awg ohm wire cable voltage drop m39029 pidg avionica arinc 429 3 phase trifase 400hz 115v 200v vswr return loss coax antenna' },
    { route: 'tools', params: { tab: 'timers' }, icon: '⚙', titleIT: 'Multi-Timer da Rampa & Pressure Decay (Leak Check)', titleEN: 'Ramp Multi-Timers & Pressure Decay (Leak Check)', titleES: 'Temporizadores de Línea y Prueba de Fugas (Leak)', sub: 'UTILITIES', kw: 'timer eng run engine idle oil check 5 30 fuel sump settle leak pressure decay pitot static cooldown freno' },
    { route: 'tools', params: { tab: 'mix' }, icon: '⚙', titleIT: 'Calcolatore Miscela Sealant & Epoxy 2-Part', titleEN: '2-Part Sealant & Epoxy Mixing Calculator', titleES: 'Calculadora Mezcla Sellante y Epoxi 2-Part', sub: 'UTILITIES', kw: 'sealant prc pro-seal pr1422 pr1425 pr1776 epoxy mix ratio catalizzatore catalyst peso bilancia' },
    { route: 'tools', params: { tab: 'airdata' }, icon: '⚙', titleIT: 'Air Data (QNH/Mach), Zone ATA 100, NATO & Acronimi', titleEN: 'Air Data (QNH/Mach), ATA 100 Zones, NATO & Acronyms', titleES: 'Air Data (QNH/Mach), Zonas ATA 100, OTAN y Acrónimos', sub: 'UTILITIES', kw: 'qnh qfe std 1013 inhg altimetro mach knots air data zones 100 800 nato alfabeto phonetic acronimi glossary fadec bite crs' },
    { route: 'roster', params: { tab: 'calendar' }, icon: '▦', titleIT: 'Calendario Turni & Foglio Ore PDF', titleEN: 'Shift Calendar & Monthly PDF Timesheet', titleES: 'Calendario de Turnos y Parte de Horas PDF', sub: 'ROSTER', kw: 'roster turni turnos overtime straordinari horas extra pdf ics' },
    { route: 'tooling', params: {}, icon: '⚒', titleIT: 'Tooling Calibrato & Scadenze', titleEN: 'Calibrated Tooling & Due Dates', titleES: 'Tooling Calibrado y Vencimientos', sub: 'TOOLING', kw: 'tooling dinamometriche taratura calibrazione calibracion herramientas sn' },
    { route: 'certs', params: {}, icon: '✦', titleIT: 'Certificati, Licenze & Recency 6/24M', titleEN: 'Certs, Licences & 6/24M Recency', titleES: 'Certificados, Licencias y Recency 6/24M', sub: 'CERTS', kw: 'certs licenze licencias certificados ewis hf fts recency scadenze vencimientos' },
    { route: 'orgs', params: {}, icon: '⬡', titleIT: 'Organizzazioni & Codici Invito', titleEN: 'Organizations & Invite Codes', titleES: 'Organizaciones y Códigos de Invitación', sub: 'ORG / TEAM', kw: 'org team gilda compagnia aerolinea invito invitacion membri miembros' },
    { run: (ctx) => ctx?.toggleTheme?.(), icon: '☀', titleIT: 'Cambia Tema (Nightshift ↔ Dayshift)', titleEN: 'Toggle Theme (Nightshift ↔ Dayshift)', titleES: 'Cambiar Tema (Nightshift ↔ Dayshift)', sub: 'DISPLAY', kw: 'tema theme dark light daylight nightshift dayshift notte giorno rampa sole sun ramp mode noche dia' },
];

let searchSeq = 0;

const MAX_SEARCH_TOKENS = 8;
const ATA_CODE_RE = /^\d{2}(?:-\d{2}){0,2}$/;

/**
 * Splits a raw search query into AND-ed tokens matching backend search.Parse:
 * - "quoted phrase" stays intact as an exact phrase
 * - unquoted words split on whitespace
 * - unquoted "ATA 32", "ATA32", "ATA 32-41" fold into smart ATA tokens
 */
export function parseSearchTokens(raw) {
    const s = String(raw || '').trim();
    if (!s) return [];

    const rawTokens = [];
    let i = 0;
    const n = s.length;
    while (i < n) {
        while (i < n && /\s/.test(s[i])) i++;
        if (i >= n) break;
        if (s[i] === '"') {
            i++;
            const start = i;
            while (i < n && s[i] !== '"') i++;
            const val = s.slice(start, i).trim();
            if (i < n && s[i] === '"') i++;
            if (val) rawTokens.push({ value: val, quoted: true, isATA: false });
            continue;
        }
        const start = i;
        while (i < n && !/\s/.test(s[i]) && s[i] !== '"') i++;
        const val = s.slice(start, i);
        if (val) rawTokens.push({ value: val, quoted: false, isATA: false });
    }

    const out = [];
    const seen = new Set();
    const push = (tok) => {
        if (out.length >= MAX_SEARCH_TOKENS) return;
        const key = `${tok.isATA ? 'A' : 'T'}:${tok.value.toLowerCase()}`;
        if (seen.has(key)) return;
        seen.add(key);
        out.push(tok);
    };

    for (let idx = 0; idx < rawTokens.length; idx++) {
        const tok = rawTokens[idx];
        if (!tok.quoted && tok.value.toLowerCase() === 'ata' && idx + 1 < rawTokens.length && !rawTokens[idx + 1].quoted && ATA_CODE_RE.test(rawTokens[idx + 1].value)) {
            push({ value: rawTokens[idx + 1].value, quoted: false, isATA: true });
            idx++;
            continue;
        }
        if (!tok.quoted && tok.value.length > 3 && tok.value.slice(0, 3).toLowerCase() === 'ata' && ATA_CODE_RE.test(tok.value.slice(3))) {
            push({ value: tok.value.slice(3), quoted: false, isATA: true });
            continue;
        }
        push(tok);
    }
    return out;
}

export function matchesSearchTokens(tokens, ataValue = '', ...fields) {
    if (!tokens || tokens.length === 0) return true;
    const ataLower = String(ataValue || '').trim().toLowerCase();
    const hay = fields.filter(Boolean).join(' ').toLowerCase();

    for (const tok of tokens) {
        const valLower = tok.value.toLowerCase();
        if (tok.isATA) {
            if (ataLower && (ataLower === valLower || ataLower.startsWith(`${valLower}-`))) {
                continue;
            }
            if (hay.includes(`ata ${valLower}`) || hay.includes(`ata${valLower}`)) {
                continue;
            }
            if (valLower.includes('-') && hay.includes(valLower)) {
                continue;
            }
            return false;
        }
        if (ataLower && ataLower.includes(valLower)) {
            continue;
        }
        if (!hay.includes(valLower)) {
            return false;
        }
    }
    return true;
}

export function openGlobalSearch(ctx) {
    openModal(`
        <div class="modal-card gsearch-card">
            <div class="gsearch-head">
                <span class="gsearch-icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
                </span>
                <input type="text" id="gsearch-input" class="gsearch-input" autocomplete="off" spellcheck="false"
                       placeholder="${L('Cerca task, note, P/N, ATA, marche, strumenti, turni, utilities...', 'Search tasks, notes, P/N, ATA, regs, tools, shifts, utilities...', 'Buscar tareas, notas, P/N, ATA, matrículas, herramientas, turnos, utilities...')}">
                <kbd class="gsearch-kbd">ESC</kbd>
                <button type="button" class="btn-icon" id="gsearch-close" aria-label="Close">✕</button>
            </div>
            <div class="modal-body gsearch-body" id="gsearch-results"></div>
            <div class="gsearch-foot">
                <span class="dim-small">↑↓ ${L('naviga', 'navigate', 'navegar')} · ↵ ${L('apri', 'open', 'abrir')} · ESC ${L('chiudi', 'close', 'cerrar')}</span>
                <span class="dim-small" id="gsearch-count"></span>
            </div>
        </div>
    `);

    const input = document.getElementById('gsearch-input');
    const resultsEl = document.getElementById('gsearch-results');
    const countEl = document.getElementById('gsearch-count');
    let timer = null;
    let activeIdx = -1;
    let flatActions = [];

    document.getElementById('gsearch-close')?.addEventListener('click', closeModal);

    const setActive = (next) => {
        const items = resultsEl.querySelectorAll('[data-gs-idx]');
        if (items.length === 0) {
            activeIdx = -1;
            return;
        }
        activeIdx = ((next % items.length) + items.length) % items.length;
        items.forEach((el, i) => el.classList.toggle('active', i === activeIdx));
        items[activeIdx]?.scrollIntoView({ block: 'nearest' });
    };

    const launchAction = (idx) => {
        const act = flatActions[idx];
        if (!act) return;
        closeModal();
        if (typeof act.run === 'function') {
            act.run(ctx);
            return;
        }
        ctx.navigate(act.route, act.params || {});
    };

    const modEnabled = (r) => !r || !ctx?.isModuleEnabled || ctx.isModuleEnabled(r);

    const renderEmptyHints = () => {
        flatActions = [];
        activeIdx = -1;
        if (countEl) countEl.textContent = '';

        const quickChips = [
            { txt: 'ATA 32', mod: 'logbook' },
            { txt: 'Torque', mod: 'tools' },
            { txt: 'MEL', mod: 'mel' },
            { txt: 'AMM', mod: 'notes' },
            { txt: 'EWIS', mod: 'certs' },
        ].filter(c => modEnabled(c.mod)).map(c => c.txt);
        const cmds = QUICK_COMMANDS.filter(c => modEnabled(c.route)).slice(0, 6);
        let html = quickChips.length > 0 ? `
            <div class="gsearch-hints">
                <span class="dim-small">${L('RICERCHE RAPIDE:', 'QUICK SEARCHES:', 'BÚSQUEDAS RÁPIDAS:')}</span>
                ${quickChips.map(c => `<button type="button" class="ata-chip" data-gs-fill="${esc(c)}">${esc(c)}</button>`).join('')}
            </div>
            <div class="gsearch-sec-lbl">${L('ACCESSO RAPIDO MODULI', 'QUICK MODULE JUMP', 'ACCESO RÁPIDO A MÓDULOS')}</div>
        ` : `<div class="gsearch-sec-lbl">${L('ACCESSO RAPIDO MODULI', 'QUICK MODULE JUMP', 'ACCESO RÁPIDO A MÓDULOS')}</div>`;
        html += cmds.map((c) => {
            const idx = flatActions.length;
            flatActions.push({ route: c.route, params: c.params, run: c.run });
            return `
                <button type="button" class="gsearch-item" data-gs-idx="${idx}">
                    <span class="gsearch-item-icon">${c.icon}</span>
                    <div class="gsearch-item-main">
                        <div class="gsearch-item-title">${esc(L(c.titleIT, c.titleEN, c.titleES))}</div>
                        <div class="gsearch-item-sub">${esc(c.sub)}</div>
                    </div>
                    <span class="gsearch-item-go">→</span>
                </button>
            `;
        }).join('');
        resultsEl.innerHTML = html;
        bindResultClicks();
    };

    const bindResultClicks = () => {
        resultsEl.querySelectorAll('[data-gs-fill]').forEach(btn => {
            btn.addEventListener('click', () => {
                input.value = btn.dataset.gsFill;
                input.focus();
                runSearch(input.value);
            });
        });
        resultsEl.querySelectorAll('[data-gs-idx]').forEach(btn => {
            btn.addEventListener('click', () => launchAction(Number(btn.dataset.gsIdx)));
        });
    };

    const renderResults = (q, serverData, offlineNote = false) => {
        flatActions = [];
        activeIdx = -1;
        const tokens = parseSearchTokens(q);
        const sections = [];

        const pushSection = (title, itemsHtml) => {
            if (itemsHtml.length > 0) {
                sections.push(`<div class="gsearch-sec-lbl">${title}</div>${itemsHtml.join('')}`);
            }
        };

        // 1. Notes & Ref
        const starterTitles = new Set(['Guida rapida Markdown & Notes', 'Markdown & Notes Quick Guide', 'Guía rápida de Markdown y Notas']);
        const notes = serverData?.notes || [];
        pushSection(`✎ NOTES & REF (${notes.length})`, notes.map(n => {
            const idx = flatActions.length;
            flatActions.push({ route: 'notes', params: { viewId: n.id, highlight: q } });
            const dispTitle = (!n.org_id && n.reference_code === 'MARKDOWN' && starterTitles.has(n.title))
                ? L('Guida rapida Markdown & Notes', 'Markdown & Notes Quick Guide', 'Guía rápida de Markdown y Notas')
                : n.title;
            const orgPill = n.org_id ? `<span class="badge badge-org">👥 ${esc(n.org_code || n.org_name)}</span>` : '';
            const meta = [n.reference_code, n.ata ? `ATA ${n.ata}` : '', n.reg_marks, n.matched_attachment ? `📎 ${n.matched_attachment}` : ''].filter(Boolean).join(' · ');
            return `
                <button type="button" class="gsearch-item" data-gs-idx="${idx}">
                    <span class="gsearch-item-icon">✎</span>
                    <div class="gsearch-item-main">
                        <div class="gsearch-item-title">${esc(dispTitle)} ${orgPill}</div>
                        <div class="gsearch-item-sub">${esc(meta || n.kind)}</div>
                    </div>
                    <span class="badge">${esc(n.kind)}</span>
                </button>
            `;
        }));

        // 2. Logbook
        const lb = serverData?.logbook || [];
        pushSection(`▤ LOGBOOK (${lb.length})`, lb.map(e => {
            const idx = flatActions.length;
            flatActions.push({ route: 'logbook', params: { editId: e.id } });
            const meta = [formatDateIT(e.date), e.reg_marks, e.aircraft_type, e.work_order ? `WO ${e.work_order}` : ''].filter(Boolean).join(' · ');
            return `
                <button type="button" class="gsearch-item" data-gs-idx="${idx}">
                    <span class="gsearch-item-icon text-warn">${esc(e.ata || '▤')}</span>
                    <div class="gsearch-item-main">
                        <div class="gsearch-item-title">${esc(e.task_detail)}</div>
                        <div class="gsearch-item-sub">${esc(meta)}</div>
                    </div>
                    ${e.duration ? `<span class="badge badge-warn">${formatHours(e.duration)}h</span>` : ''}
                </button>
            `;
        }));

        // 3. Tooling
        const tools = serverData?.tooling || [];
        pushSection(`⚒ TOOLING (${tools.length})`, tools.map(t => {
            const idx = flatActions.length;
            flatActions.push({ route: 'tooling', params: { q: t.serial_number || t.name } });
            const orgPill = t.org_id ? `<span class="badge badge-org">👥 ${esc(t.org_code || t.org_name)}</span>` : '';
            const meta = [t.serial_number ? `S/N ${t.serial_number}` : '', t.part_number ? `P/N ${t.part_number}` : '', t.location, t.cal_due ? `DUE ${formatDateIT(t.cal_due)}` : '', t.matched_attachment ? `📎 ${t.matched_attachment}` : ''].filter(Boolean).join(' · ');
            return `
                <button type="button" class="gsearch-item" data-gs-idx="${idx}">
                    <span class="gsearch-item-icon">⚒</span>
                    <div class="gsearch-item-main">
                        <div class="gsearch-item-title">${esc(t.name)} ${orgPill}</div>
                        <div class="gsearch-item-sub">${esc(meta)}</div>
                    </div>
                    <span class="badge badge-dim">${esc(t.category)}</span>
                </button>
            `;
        }));

        // 4. Certs & Currency
        const certs = serverData?.certs || [];
        pushSection(`✦ CERTS & CURRENCY (${certs.length})`, certs.map(c => {
            const idx = flatActions.length;
            flatActions.push({ route: 'certs', params: {} });
            const meta = [c.cert_number, c.issuer, c.expiry_date ? `${L('Scad.', 'Exp.', 'Venc.')} ${formatDateIT(c.expiry_date)}` : '', c.matched_attachment ? `📎 ${c.matched_attachment}` : ''].filter(Boolean).join(' · ');
            return `
                <button type="button" class="gsearch-item" data-gs-idx="${idx}">
                    <span class="gsearch-item-icon">✦</span>
                    <div class="gsearch-item-main">
                        <div class="gsearch-item-title">${esc(c.name)}</div>
                        <div class="gsearch-item-sub">${esc(meta)}</div>
                    </div>
                    <span class="badge badge-dim">${esc(c.category)}</span>
                </button>
            `;
        }));

        // 5. Roster
        const shifts = serverData?.roster || [];
        pushSection(`▦ ROSTER (${shifts.length})`, shifts.map(s => {
            const idx = flatActions.length;
            const [yy, mm] = (s.shift_date || '').split('-').map(Number);
            flatActions.push({ route: 'roster', params: { tab: 'calendar', year: yy, month: mm, openDate: s.shift_date } });
            const meta = [formatDateIT(s.shift_date), s.hours > 0 ? `${formatHours(s.hours)}h` : '', s.notes].filter(Boolean).join(' · ');
            return `
                <button type="button" class="gsearch-item" data-gs-idx="${idx}">
                    <span class="ros-type-badge" style="background:${esc(s.color || '#38C5DC')}; min-width:34px; padding:3px 5px; font-size:10px;">${esc(s.shift_code)}</span>
                    <div class="gsearch-item-main">
                        <div class="gsearch-item-title">${esc(localizeShiftName(s.shift_name) || s.shift_code)}</div>
                        <div class="gsearch-item-sub">${esc(meta)}</div>
                    </div>
                    <span class="gsearch-item-go">→</span>
                </button>
            `;
        }));

        // 6. Local ATA 100 chapters (works offline too, shown when Logbook is active)
        const ataHits = modEnabled('logbook')
            ? ATA_CHAPTERS.filter(a =>
                matchesSearchTokens(tokens, a.code, `ATA ${a.code}`, a.title, a.group || '')
            ).slice(0, 5)
            : [];
        pushSection(`◈ ATA 100 REF (${ataHits.length})`, ataHits.map(a => {
            const idx = flatActions.length;
            flatActions.push({ route: 'logbook', params: { ata: a.code } });
            return `
                <button type="button" class="gsearch-item" data-gs-idx="${idx}">
                    <span class="gsearch-item-icon text-label">${esc(a.code)}</span>
                    <div class="gsearch-item-main">
                        <div class="gsearch-item-title">ATA ${esc(a.code)} — ${esc(a.title)}</div>
                        <div class="gsearch-item-sub">${esc(a.group || 'ATA 100')} · ${L('Filtra Logbook per ATA', 'Filter Logbook by ATA', 'Filtrar Logbook por ATA')}</div>
                    </div>
                    <span class="gsearch-item-go">→</span>
                </button>
            `;
        }));

        // 7. Quick Module / Utility commands (works offline too, filtered by active modules)
        const cmdHits = QUICK_COMMANDS.filter(c =>
            modEnabled(c.route) &&
            matchesSearchTokens(tokens, '', c.titleIT, c.titleEN, c.titleES, c.sub, c.kw)
        ).slice(0, 4);
        pushSection(`⚡ ${L('STRUMENTI & AZIONI', 'TOOLS & ACTIONS', 'HERRAMIENTAS Y ACCIONES')} (${cmdHits.length})`, cmdHits.map(c => {
            const idx = flatActions.length;
            flatActions.push({ route: c.route, params: c.params, run: c.run });
            return `
                <button type="button" class="gsearch-item" data-gs-idx="${idx}">
                    <span class="gsearch-item-icon">${c.icon}</span>
                    <div class="gsearch-item-main">
                        <div class="gsearch-item-title">${esc(L(c.titleIT, c.titleEN, c.titleES))}</div>
                        <div class="gsearch-item-sub">${esc(c.sub)}</div>
                    </div>
                    <span class="gsearch-item-go">→</span>
                </button>
            `;
        }));

        if (sections.length === 0) {
            resultsEl.innerHTML = `
                <div class="empty-state">
                    ${L(`Nessun risultato per "<strong>${esc(q)}</strong>".`, `No results found for "<strong>${esc(q)}</strong>".`, `Sin resultados para "<strong>${esc(q)}</strong>".`)}
                </div>
            `;
        } else {
            const banner = offlineNote
                ? `<div class="dim-small" style="color:var(--warn); margin-bottom:8px;">⚡ ${L('Offline: mostrati solo risultati locali (ATA 100 & Utilities)', 'Offline: showing local results only (ATA 100 & Utilities)', 'Offline: mostrando solo resultados locales (ATA 100 y Utilities)')}</div>`
                : '';
            resultsEl.innerHTML = banner + sections.join('');
        }

        if (countEl) {
            countEl.textContent = `${flatActions.length} ${flatActions.length === 1 ? L('risultato', 'result', 'resultado') : L('risultati', 'results', 'resultados')}`;
        }
        bindResultClicks();
        if (flatActions.length > 0) setActive(0);
    };

    const runSearch = async (raw) => {
        const q = raw.trim();
        if (!q) {
            renderEmptyHints();
            return;
        }
        const mySeq = ++searchSeq;
        // Show instant local results first while server query flies
        renderResults(q, null, false);
        try {
            const data = await apiFetch(`/api/hub/search?q=${encodeURIComponent(q)}`);
            if (mySeq !== searchSeq) return;
            renderResults(q, data, false);
        } catch {
            if (mySeq !== searchSeq) return;
            renderResults(q, null, true);
        }
    };

    input.addEventListener('input', () => {
        clearTimeout(timer);
        const val = input.value;
        if (!val.trim()) {
            renderEmptyHints();
            return;
        }
        timer = setTimeout(() => runSearch(val), 150);
    });

    input.addEventListener('keydown', (ev) => {
        if (ev.key === 'ArrowDown') {
            ev.preventDefault();
            setActive(activeIdx + 1);
        } else if (ev.key === 'ArrowUp') {
            ev.preventDefault();
            setActive(activeIdx - 1);
        } else if (ev.key === 'Enter' && activeIdx >= 0) {
            ev.preventDefault();
            launchAction(activeIdx);
        }
    });

    renderEmptyHints();
    setTimeout(() => input.focus(), 20);
}
