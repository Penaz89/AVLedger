import { apiFetch, downloadFile, esc, formatHours, toast, openModal, closeModal } from '../api.js';
import { L, getLang, localizeShiftName, localizeShiftCategory } from '../i18n.js';
import { openPdfViewer } from '../pdf_viewer.js?v=__APP_VERSION__';

const nowInit = new Date();

const state = {
    activeTab: 'calendar', // 'calendar' | 'rotations' | 'stats' | 'types'
    year: nowInit.getFullYear(),
    month: nowInit.getMonth() + 1, // 1..12
    types: [],
    daysMap: {}, // 'YYYY-MM-DD' -> RosterDay[]
    todayObj: null,
    todayShifts: [],
    todayHours: 0,
    todayPay: 0,
    curWeek: null,
    monthWeeks: [],
    monthStats: null,
    yearStats: null,
    paintMode: false,
    paintCode: '', // shift code or '__CLEAR__'
    patternSeq: ['M', 'M', 'P', 'P', 'N', 'N', 'OFF', 'OFF', 'OFF', 'OFF'],
    patternDays: 180,
    editingTypeId: null,
};

let currentCtx = null;

const MONTHS_IT = ['GENNAIO', 'FEBBRAIO', 'MARZO', 'APRILE', 'MAGGIO', 'GIUGNO', 'LUGLIO', 'AGOSTO', 'SETTEMBRE', 'OTTOBRE', 'NOVEMBRE', 'DICEMBRE'];
const MONTHS_EN = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
const MONTHS_ES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
const DOW_IT = ['LUN', 'MAR', 'MER', 'GIO', 'VEN', 'SAB', 'DOM'];
const DOW_EN = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const DOW_ES = ['LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB', 'DOM'];

function getMonths() {
    const lang = getLang();
    if (lang === 'en') return MONTHS_EN;
    if (lang === 'es') return MONTHS_ES;
    return MONTHS_IT;
}

function getDows() {
    const lang = getLang();
    if (lang === 'en') return DOW_EN;
    if (lang === 'es') return DOW_ES;
    return DOW_IT;
}

const SHIFT_COLORS = [
    '#38C5DC', '#FFA51F', '#A855F7', '#38D94A', '#818CF8',
    '#10B981', '#FF4D3D', '#06B6D4', '#EAB308', '#EC4899', '#475569',
];

const ROTATION_PRESETS = [
    { id: 'cont', labelIT: 'Continental (MM-PP-NN-OOOO)', labelEN: 'Continental (MM-PP-NN-OOOO)', labelES: 'Continental (MM-PP-NN-OOOO)', seq: ['M', 'M', 'P', 'P', 'N', 'N', 'OFF', 'OFF', 'OFF', 'OFF'] },
    { id: '4on4off12', labelIT: '4-on / 4-off (2D 2N 4OFF)', labelEN: '4-on / 4-off (2D 2N 4OFF)', labelES: '4-on / 4-off (2D 2N 4OFF)', seq: ['D', 'D', 'N12', 'N12', 'OFF', 'OFF', 'OFF', 'OFF'] },
    { id: '4on4offD', labelIT: '4-on / 4-off (4D 4OFF)', labelEN: '4-on / 4-off (4D 4OFF)', labelES: '4-on / 4-off (4D 4OFF)', seq: ['D', 'D', 'D', 'D', 'OFF', 'OFF', 'OFF', 'OFF'] },
    { id: '5on5off', labelIT: '5-on / 5-off (5D 5OFF)', labelEN: '5-on / 5-off (5D 5OFF)', labelES: '5-on / 5-off (5D 5OFF)', seq: ['D', 'D', 'D', 'D', 'D', 'OFF', 'OFF', 'OFF', 'OFF', 'OFF'] },
    { id: '7on7off', labelIT: '7-on / 7-off (7D 7OFF)', labelEN: '7-on / 7-off (7D 7OFF)', labelES: '7-on / 7-off (7D 7OFF)', seq: ['D', 'D', 'D', 'D', 'D', 'D', 'D', 'OFF', 'OFF', 'OFF', 'OFF', 'OFF', 'OFF', 'OFF'] },
    { id: 'pitman', labelIT: '2-2-3 Pitman (12h)', labelEN: '2-2-3 Pitman (12h)', labelES: '2-2-3 Pitman (12h)', seq: ['D', 'D', 'OFF', 'OFF', 'D', 'D', 'D', 'OFF', 'OFF', 'D', 'D', 'OFF', 'OFF', 'OFF'] },
    { id: '5on2off', labelIT: '5-on / 2-off (Lun–Ven)', labelEN: '5-on / 2-off (Mon–Fri)', labelES: '5-on / 2-off (Lun–Vie)', seq: ['M', 'M', 'M', 'M', 'M', 'OFF', 'OFF'] },
];

function pad2(n) {
    return String(n).padStart(2, '0');
}

function fmtMoney(v) {
    const n = Number(v) || 0;
    const lang = getLang();
    const locale = lang === 'en' ? 'en-US' : (lang === 'es' ? 'es-ES' : 'it-IT');
    return `€ ${n.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtMoneyShort(v) {
    const n = Number(v) || 0;
    if (Math.abs(n - Math.round(n)) < 0.01) return `€${Math.round(n)}`;
    return `€${n.toFixed(1)}`;
}

function fmtShortDay(iso) {
    if (!iso || iso.length < 10) return iso || '';
    return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

function todayLocalISO() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function monthBounds(year, month) {
    const lastDay = new Date(year, month, 0).getDate();
    return {
        from: `${year}-${pad2(month)}-01`,
        to: `${year}-${pad2(month)}-${pad2(lastDay)}`,
        lastDay,
    };
}

function calcHoursBetween(startStr, endStr) {
    if (!startStr || !endStr) return null;
    const sp = startStr.split(':').map(Number);
    const ep = endStr.split(':').map(Number);
    if (sp.length < 2 || ep.length < 2 || sp.some(Number.isNaN) || ep.some(Number.isNaN)) return null;
    let diff = (ep[0] * 60 + ep[1]) - (sp[0] * 60 + sp[1]);
    if (diff < 0) diff += 24 * 60; // overnight crossover (e.g. 22:00 -> 01:30 = 3.5h)
    return Math.round((diff / 60) * 100) / 100;
}

export async function renderRoster(root, ctx, params = {}) {
    currentCtx = ctx;
    if (params && ['calendar', 'rotations', 'stats', 'types'].includes(params.tab)) {
        state.activeTab = params.tab;
    }
    if (params && params.year >= 2000 && params.year <= 2100) {
        state.year = Number(params.year);
    }
    if (params && params.month >= 1 && params.month <= 12) {
        state.month = Number(params.month);
    }

    root.innerHTML = `
        <div class="header-bar">
            <div>
                <div class="header-title">ROSTER</div>
                <div class="header-sub">${L(
                    'CALENDARIO TURNI · TAP-TO-PAINT · ROTAZIONI FINO A 2 ANNI · EXPORT .ICS',
                    'SHIFT CALENDAR · TAP-TO-PAINT · ROTATIONS UP TO 2 YEARS · .ICS EXPORT',
                    'CALENDARIO DE TURNOS · TAP-TO-PAINT · ROTACIONES HASTA 2 AÑOS · EXPORTACIÓN .ICS'
                )}</div>
            </div>
            <div class="header-actions">
                <button type="button" class="btn-primary" id="ros-export-pdf-btn">↓ ${L('PDF MESE', 'MONTH PDF', 'PDF MES')}</button>
                <button type="button" class="btn-ghost" id="ros-sync-cal-btn">↻ ${L('SYNC CALENDARIO', 'CALENDAR SYNC', 'SYNC CALENDARIO')}</button>
                <button type="button" class="btn-amber" id="ros-export-ics-btn">↓ ${L('EXPORT .ICS', 'EXPORT .ICS', 'EXPORTAR .ICS')}</button>
            </div>
        </div>

        <div class="subtabs-bar" role="tablist">
            <button type="button" class="subtab-btn" data-ros-tab="calendar"><span>▦ ${L('CALENDARIO', 'CALENDAR', 'CALENDARIO')}</span></button>
            <button type="button" class="subtab-btn" data-ros-tab="rotations"><span>↻ ${L('ROTAZIONI', 'ROTATIONS', 'ROTACIONES')}</span></button>
            <button type="button" class="subtab-btn" data-ros-tab="stats"><span>▤ ${L('STATISTICHE', 'STATS', 'ESTADÍSTICAS')}</span></button>
            <button type="button" class="subtab-btn" data-ros-tab="types"><span>⚙ ${L('TIPI TURNO', 'SHIFT TYPES', 'TIPOS DE TURNO')}</span></button>
        </div>

        <!-- TAB 1: MONTHLY CALENDAR -->
        <div id="ros-pane-calendar">
            <div class="panel">
                <div class="ros-cal-bar">
                    <div class="ros-month-nav">
                        <button type="button" class="btn-ghost btn-sm" id="ros-prev-month" aria-label="${L('Mese precedente', 'Previous month', 'Mes anterior')}">‹</button>
                        <div class="ros-month-title" id="ros-month-title">—</div>
                        <button type="button" class="btn-ghost btn-sm" id="ros-next-month" aria-label="${L('Mese successivo', 'Next month', 'Mes siguiente')}">›</button>
                        <button type="button" class="btn-ghost btn-sm" id="ros-today-btn">${L('OGGI', 'TODAY', 'HOY')}</button>
                    </div>
                    <div class="ros-cal-actions">
                        <button type="button" class="toggle-btn ${state.paintMode ? 'active' : ''}" data-color="warn" id="ros-paint-toggle">
                            ✎ ${L('DIPINGI TURNI', 'PAINT MODE', 'MODO PINCEL')}
                        </button>
                    </div>
                </div>

                <div id="ros-paint-palette" class="ros-palette ${state.paintMode ? '' : 'hidden'}"></div>

                <div class="ros-cal-grid-wrap">
                    <div class="ros-dow-row" id="ros-dow-row"></div>
                    <div class="ros-days-grid" id="ros-days-grid"></div>
                </div>

                <div class="ros-cal-foot">
                    <span class="dim-small" id="ros-mode-hint"></span>
                    <button type="button" class="btn-ghost btn-sm" id="ros-clear-month-btn">${L('PULISCI MESE', 'CLEAR MONTH', 'LIMPIAR MES')}</button>
                </div>
            </div>

            <div id="ros-earnings-strip" style="margin-top:12px;"></div>
            <div class="kpi-grid" id="ros-month-kpis" style="margin-top:12px;"></div>
        </div>

        <!-- TAB 2: ROTATIONS / PATTERNS -->
        <div id="ros-pane-rotations" class="hidden">
            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label">${L('ROTAZIONI AUTOMATICHE (FINO A 2 ANNI)', 'AUTOMATIC ROTATIONS (UP TO 2 YEARS)', 'ROTACIONES AUTOMÁTICAS (HASTA 2 AÑOS)')}</span>
                    <span class="dim-small">SUPERSHIFT PATTERN ENGINE</span>
                </div>

                <div class="field-group">
                    <label class="field-label">${L('PRESET RAPIDI AVIAZIONE', 'QUICK AVIATION PRESETS', 'PREAJUSTES RÁPIDOS DE AVIACIÓN')}</label>
                    <div style="display:flex; flex-wrap:wrap; gap:6px;" id="ros-presets-bar">
                        ${ROTATION_PRESETS.map(p => `
                            <button type="button" class="btn-ghost btn-sm" data-ros-preset="${p.id}">${esc(L(p.labelIT, p.labelEN, p.labelES))}</button>
                        `).join('')}
                    </div>
                </div>

                <div class="field-group" style="margin-top:12px;">
                    <label class="field-label">
                        <span>${L('COSTRUISCI SEQUENZA (TOCCA I TURNI PER AGGIUNGERE)', 'BUILD SEQUENCE (TAP SHIFTS TO APPEND)', 'CREAR SECUENCIA (TOCA LOS TURNOS PARA AÑADIR)')}</span>
                        <button type="button" class="btn-ghost btn-sm" id="ros-seq-clear">${L('SVUOTA', 'CLEAR', 'VACIAR')}</button>
                    </label>
                    <div class="ros-palette" id="ros-seq-picker"></div>
                    <div class="ros-seq-preview" id="ros-seq-preview"></div>
                </div>

                <div class="form-grid-2" style="margin-top:12px;">
                    <div class="field-group">
                        <label class="field-label" for="ros-pat-start">${L('DATA INIZIO ROTAZIONE (GIORNO 1)', 'ROTATION START DATE (DAY 1)', 'FECHA DE INICIO DE ROTACIÓN (DÍA 1)')}</label>
                        <input type="date" id="ros-pat-start" class="field-input" value="${todayLocalISO()}">
                    </div>
                    <div class="field-group">
                        <label class="field-label">${L('DURATA APPLICAZIONE', 'APPLY DURATION', 'DURACIÓN A APLICAR')}</label>
                        <div style="display:flex; flex-wrap:wrap; gap:6px;" id="ros-dur-pills">
                            <button type="button" class="toggle-btn" data-pat-days="30">1M (30${L('g', 'd', 'd')})</button>
                            <button type="button" class="toggle-btn" data-pat-days="90">3M (90${L('g', 'd', 'd')})</button>
                            <button type="button" class="toggle-btn active" data-pat-days="180">6M (180${L('g', 'd', 'd')})</button>
                            <button type="button" class="toggle-btn" data-pat-days="365">1${L('A', 'Y', 'A')} (365${L('g', 'd', 'd')})</button>
                            <button type="button" class="toggle-btn" data-pat-days="730">2${L('A', 'Y', 'A')} (730${L('g', 'd', 'd')})</button>
                        </div>
                    </div>
                </div>

                <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-top:14px; padding-top:12px; border-top:1px solid var(--line);">
                    <label class="check-row">
                        <input type="checkbox" id="ros-pat-preserve" checked>
                        <span>${L('Preserva ferie, malattie, straordinari e note già inserite', 'Preserve existing leave, sick days, overtime & notes', 'Conservar vacaciones, bajas, horas extra y notas ya registradas')}</span>
                    </label>
                    <button type="button" class="btn-primary" id="ros-pat-apply-btn">${L('✓ APPLICA ROTAZIONE', '✓ APPLY ROTATION', '✓ APLICAR ROTACIÓN')}</button>
                </div>
            </div>
        </div>

        <!-- TAB 3: STATISTICS -->
        <div id="ros-pane-stats" class="hidden">
            <div class="tools-grid-2">
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label" id="ros-stats-month-lbl">${L('RIEPILOGO MESE', 'MONTH SUMMARY', 'RESUMEN DEL MES')}</span>
                        <div style="display:flex; gap:5px;">
                            <button type="button" class="btn-ghost btn-sm" id="ros-st-prev">‹</button>
                            <button type="button" class="btn-ghost btn-sm" id="ros-st-next">›</button>
                        </div>
                    </div>
                    <div id="ros-stats-month-body"></div>
                </div>
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label" id="ros-stats-year-lbl">${L('RIEPILOGO ANNO', 'YEAR SUMMARY', 'RESUMEN DEL AÑO')}</span>
                        <span class="dim-small" id="ros-stats-year-sub">—</span>
                    </div>
                    <div id="ros-stats-year-body"></div>
                </div>
            </div>
            <div class="panel" style="margin-top:12px;">
                <div class="panel-header">
                    <span class="panel-label" id="ros-stats-weeks-lbl">${L('DETTAGLIO SETTIMANALE DEL MESE', 'WEEKLY BREAKDOWN (SELECTED MONTH)', 'DESGLOSE SEMANAL DEL MES')}</span>
                    <span class="dim-small">${L('LUN – DOM', 'MON – SUN', 'LUN – DOM')}</span>
                </div>
                <div id="ros-stats-weeks-body"></div>
            </div>
        </div>

        <!-- TAB 4: SHIFT TYPES MANAGER -->
        <div id="ros-pane-types" class="hidden">
            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label" id="ros-type-form-title">${L('NUOVO TIPO TURNO', 'NEW SHIFT TYPE', 'NUEVO TIPO DE TURNO')}</span>
                    <span class="dim-small">${L('PERSONALIZZABILI CON COLORI E ORARI', 'CUSTOMIZABLE COLORS & HOURS', 'PERSONALIZABLES CON COLORES Y HORARIOS')}</span>
                </div>
                <form id="ros-type-form">
                    <div class="form-grid-3">
                        <div class="field-group">
                            <label class="field-label" for="rt-code">${L('CODICE * (MAX 8)', 'CODE * (MAX 8)', 'CÓDIGO * (MÁX. 8)')}</label>
                            <input type="text" id="rt-code" class="field-input" maxlength="8" required placeholder="${L('es. M1', 'e.g. M1', 'ej. M1')}" style="text-transform:uppercase;">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="rt-name">${L('NOME *', 'NAME *', 'NOMBRE *')}</label>
                            <input type="text" id="rt-name" class="field-input" required placeholder="${L('es. Mattina Rampa', 'e.g. Early Line', 'ej. Mañana Línea')}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="rt-cat">${L('CATEGORIA', 'CATEGORY', 'CATEGORÍA')}</label>
                            <select id="rt-cat" class="field-select">
                                <option value="WORK">${L('LAVORO (WORK)', 'WORK', 'TRABAJO (WORK)')}</option>
                                <option value="NIGHT">${L('NOTTE (NIGHT)', 'NIGHT', 'NOCHE (NIGHT)')}</option>
                                <option value="OFF">${L('RIPOSO (OFF)', 'OFF', 'LIBRE (OFF)')}</option>
                                <option value="LEAVE">${L('FERIE (LEAVE)', 'LEAVE', 'VACACIONES (LEAVE)')}</option>
                                <option value="SICK">${L('MALATTIA (SICK)', 'SICK', 'BAJA (SICK)')}</option>
                                <option value="TRAINING">${L('CORSO (TRAINING)', 'TRAINING', 'FORMACIÓN (TRAINING)')}</option>
                                <option value="STANDBY">${L('REPERIBILITÀ (STANDBY)', 'STANDBY', 'GUARDIA (STANDBY)')}</option>
                                <option value="AOG">AOG</option>
                                <option value="TRAVELLING">${L('TRAVELLING / TRASFERTA', 'TRAVELLING', 'TRAVELLING / DESPLAZAMIENTO')}</option>
                                <option value="OVERTIME">${L('STRAORDINARIO (OVERTIME)', 'OVERTIME', 'HORAS EXTRA (OVERTIME)')}</option>
                            </select>
                        </div>
                    </div>

                    <div class="form-grid-2" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="rt-start">${L('INIZIO (OPZ.)', 'START (OPT.)', 'INICIO (OPC.)')}</label>
                            <input type="time" id="rt-start" class="field-input" value="06:00">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="rt-end">${L('FINE (OPZ.)', 'END (OPT.)', 'FIN (OPC.)')}</label>
                            <input type="time" id="rt-end" class="field-input" value="14:00">
                        </div>
                    </div>

                    <div class="form-grid-2" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="rt-hours">${L('ORE BASE', 'BASE HOURS', 'HORAS BASE')}</label>
                            <input type="number" id="rt-hours" class="field-input" step="any" min="0" value="8">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="rt-rate">${L('COSTO / TARIFFA ORARIA (€/h)', 'HOURLY RATE (€/h)', 'TARIFA HORARIA (€/h)')} <span class="field-hint" id="rt-day-preview"></span></label>
                            <input type="number" id="rt-rate" class="field-input" step="0.5" min="0" value="0" placeholder="${L('es. 25.00', 'e.g. 25.00', 'ej. 25.00')}">
                        </div>
                    </div>

                    <div class="field-group" style="margin-top:10px;">
                        <label class="field-label">${L('COLORE TURNO', 'SHIFT COLOR', 'COLOR DEL TURNO')}</label>
                        <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;" id="rt-color-swatches">
                            ${SHIFT_COLORS.map((hex, i) => `
                                <button type="button" class="ros-color-btn ${i === 0 ? 'active' : ''}" data-rt-color="${hex}" style="background:${hex};" aria-label="${hex}"></button>
                            `).join('')}
                            <input type="color" id="rt-color-input" value="#38C5DC" style="width:32px; height:28px; background:transparent; border:1px solid var(--line2); border-radius:4px; cursor:pointer;">
                        </div>
                    </div>

                    <div style="display:flex; gap:8px; justify-content:flex-end; margin-top:12px;">
                        <button type="button" class="btn-ghost btn-sm hidden" id="rt-cancel-btn">${L('ANNULLA', 'CANCEL', 'CANCELAR')}</button>
                        <button type="submit" class="btn-primary btn-sm" id="rt-save-btn">${L('+ SALVA TURNO', '+ SAVE SHIFT', '+ GUARDAR TURNO')}</button>
                    </div>
                </form>
            </div>

            <div class="panel" style="margin-top:12px;">
                <div class="panel-header">
                    <span class="panel-label">${L('TIPI TURNO CONFIGURATI', 'CONFIGURED SHIFT TYPES', 'TIPOS DE TURNO CONFIGURADOS')}</span>
                    <span class="dim-small" id="ros-types-count">0</span>
                </div>
                <div class="ros-types-list" id="ros-types-list"></div>
            </div>
        </div>
    `;

    bindStaticEvents();
    applyActiveTab();
    await loadMonthData();
    if (params && params.openDate) {
        openDayModal(params.openDate);
    }
}

function applyActiveTab() {
    document.querySelectorAll('[data-ros-tab]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.rosTab === state.activeTab);
    });
    ['calendar', 'rotations', 'stats', 'types'].forEach(id => {
        document.getElementById(`ros-pane-${id}`)?.classList.toggle('hidden', id !== state.activeTab);
    });
}

function bindStaticEvents() {
    document.querySelectorAll('[data-ros-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.activeTab = btn.dataset.rosTab;
            applyActiveTab();
        });
    });

    const shiftMonth = async (delta) => {
        let m = state.month + delta;
        let y = state.year;
        if (m < 1) { m = 12; y--; }
        if (m > 12) { m = 1; y++; }
        state.year = y;
        state.month = m;
        await loadMonthData();
    };

    document.getElementById('ros-prev-month')?.addEventListener('click', () => shiftMonth(-1));
    document.getElementById('ros-next-month')?.addEventListener('click', () => shiftMonth(1));
    document.getElementById('ros-st-prev')?.addEventListener('click', () => shiftMonth(-1));
    document.getElementById('ros-st-next')?.addEventListener('click', () => shiftMonth(1));

    document.getElementById('ros-today-btn')?.addEventListener('click', async () => {
        const d = new Date();
        state.year = d.getFullYear();
        state.month = d.getMonth() + 1;
        await loadMonthData();
    });

    document.getElementById('ros-paint-toggle')?.addEventListener('click', () => {
        state.paintMode = !state.paintMode;
        if (state.paintMode && !state.paintCode && state.types.length > 0) {
            state.paintCode = state.types[0].code;
        }
        document.getElementById('ros-paint-toggle')?.classList.toggle('active', state.paintMode);
        document.getElementById('ros-paint-palette')?.classList.toggle('hidden', !state.paintMode);
        updateModeHint();
        renderPaintPalette();
    });

    document.getElementById('ros-clear-month-btn')?.addEventListener('click', async () => {
        const bounds = monthBounds(state.year, state.month);
        const mName = getMonths()[state.month - 1];
        if (!confirm(L(
            `Rimuovere tutti i turni di ${mName} ${state.year}?`,
            `Clear all shifts for ${mName} ${state.year}?`,
            `¿Eliminar todos los turnos de ${mName} ${state.year}?`
        ))) return;
        try {
            await apiFetch('/api/roster/clear-range', {
                method: 'POST',
                body: JSON.stringify({ from: bounds.from, to: bounds.to }),
            });
            toast(L('Mese pulito', 'Month cleared', 'Mes limpiado'), 'warn');
            await loadMonthData();
        } catch (err) {
            toast(err.message, 'error');
        }
    });

    document.getElementById('ros-export-pdf-btn')?.addEventListener('click', openExportPDFModal);
    document.getElementById('ros-sync-cal-btn')?.addEventListener('click', openSyncCalendarModal);
    document.getElementById('ros-export-ics-btn')?.addEventListener('click', openExportICSModal);

    // Rotations
    document.querySelectorAll('[data-ros-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
            const p = ROTATION_PRESETS.find(x => x.id === btn.dataset.rosPreset);
            if (!p) return;
            state.patternSeq = [...p.seq];
            renderPatternPreview();
        });
    });

    document.getElementById('ros-seq-clear')?.addEventListener('click', () => {
        state.patternSeq = [];
        renderPatternPreview();
    });

    document.querySelectorAll('[data-pat-days]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.patternDays = Number(btn.dataset.patDays);
            document.querySelectorAll('[data-pat-days]').forEach(b => b.classList.toggle('active', b === btn));
        });
    });

    document.getElementById('ros-pat-apply-btn')?.addEventListener('click', async () => {
        if (state.patternSeq.length === 0) {
            toast(L('Aggiungi almeno un turno alla sequenza', 'Add at least one shift to the sequence', 'Añade al menos un turno a la secuencia'), 'error');
            return;
        }
        const startDate = document.getElementById('ros-pat-start').value;
        if (!startDate) {
            toast(L('Seleziona la data di inizio', 'Select a start date', 'Selecciona la fecha de inicio'), 'error');
            return;
        }
        const preserve = document.getElementById('ros-pat-preserve').checked;
        const btn = document.getElementById('ros-pat-apply-btn');
        btn.disabled = true;
        try {
            const res = await apiFetch('/api/roster/apply-pattern', {
                method: 'POST',
                body: JSON.stringify({
                    start_date: startDate,
                    days_count: state.patternDays,
                    sequence: state.patternSeq,
                    preserve_custom: preserve,
                }),
            });
            toast(L(
                `Rotazione applicata: ${res.applied} giorni (${res.skipped || 0} preservati)`,
                `Rotation applied: ${res.applied} days (${res.skipped || 0} preserved)`,
                `Rotación aplicada: ${res.applied} días (${res.skipped || 0} conservados)`
            ), 'ok');
            const [sy, sm] = startDate.split('-').map(Number);
            state.year = sy;
            state.month = sm;
            state.activeTab = 'calendar';
            applyActiveTab();
            await loadMonthData();
        } catch (err) {
            toast(err.message, 'error');
        } finally {
            btn.disabled = false;
        }
    });

    // Shift types form
    const colorInput = document.getElementById('rt-color-input');
    document.querySelectorAll('[data-rt-color]').forEach(btn => {
        btn.addEventListener('click', () => {
            colorInput.value = btn.dataset.rtColor;
            document.querySelectorAll('[data-rt-color]').forEach(b => b.classList.toggle('active', b === btn));
        });
    });
    colorInput?.addEventListener('input', () => {
        document.querySelectorAll('[data-rt-color]').forEach(b => b.classList.remove('active'));
    });

    const updateRatePreview = () => {
        const hrs = parseFloat(document.getElementById('rt-hours')?.value) || 0;
        const rate = parseFloat(document.getElementById('rt-rate')?.value) || 0;
        const prev = document.getElementById('rt-day-preview');
        if (prev) prev.textContent = rate > 0 && hrs > 0 ? `= ${fmtMoney(hrs * rate)}/${L('g', 'd', 'd')}` : '';
    };
    const syncTypeCatFields = () => {
        const isOff = document.getElementById('rt-cat')?.value === 'OFF';
        const hrsEl = document.getElementById('rt-hours');
        const rateEl = document.getElementById('rt-rate');
        const stEl = document.getElementById('rt-start');
        const endEl = document.getElementById('rt-end');
        if (isOff) {
            if (hrsEl) { hrsEl.value = '0'; hrsEl.disabled = true; }
            if (rateEl) { rateEl.value = '0'; rateEl.disabled = true; }
            if (stEl) stEl.value = '';
            if (endEl) endEl.value = '';
        } else {
            if (hrsEl) hrsEl.disabled = false;
            if (rateEl) rateEl.disabled = false;
        }
        updateRatePreview();
    };
    const autoCalcTypeHours = () => {
        if (document.getElementById('rt-cat')?.value === 'OFF') return;
        const hrsEl = document.getElementById('rt-hours');
        const calc = calcHoursBetween(
            document.getElementById('rt-start')?.value,
            document.getElementById('rt-end')?.value
        );
        if (calc !== null && hrsEl) {
            hrsEl.value = calc;
            updateRatePreview();
        }
    };
    document.getElementById('rt-cat')?.addEventListener('change', syncTypeCatFields);
    ['rt-start', 'rt-end'].forEach(id => {
        const el = document.getElementById(id);
        el?.addEventListener('input', autoCalcTypeHours);
        el?.addEventListener('change', autoCalcTypeHours);
        el?.addEventListener('blur', autoCalcTypeHours);
    });
    document.getElementById('rt-hours')?.addEventListener('input', updateRatePreview);
    document.getElementById('rt-rate')?.addEventListener('input', updateRatePreview);

    document.getElementById('rt-cancel-btn')?.addEventListener('click', resetTypeForm);
    document.getElementById('ros-type-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const enteredName = document.getElementById('rt-name').value.trim();
        // Preserve canonical seeded name if user edited other fields without changing the displayed label
        const finalName = (state.editingTypeId && state.editingOrigRawName && enteredName === state.editingOrigDispName)
            ? state.editingOrigRawName
            : enteredName;
        const payload = {
            code: document.getElementById('rt-code').value.trim().toUpperCase(),
            name: finalName,
            category: document.getElementById('rt-cat').value,
            start_time: document.getElementById('rt-start').value,
            end_time: document.getElementById('rt-end').value,
            hours: parseFloat(document.getElementById('rt-hours').value) || 0,
            hourly_rate: parseFloat(document.getElementById('rt-rate').value) || 0,
            color: colorInput.value,
        };
        try {
            if (state.editingTypeId) {
                await apiFetch(`/api/roster/types/${state.editingTypeId}`, { method: 'PUT', body: JSON.stringify(payload) });
                toast(L('Tipo turno aggiornato', 'Shift type updated', 'Tipo de turno actualizado'), 'ok');
            } else {
                await apiFetch('/api/roster/types', { method: 'POST', body: JSON.stringify(payload) });
                toast(L('Tipo turno creato', 'Shift type created', 'Tipo de turno creado'), 'ok');
            }
            resetTypeForm();
            await loadMonthData();
        } catch (err) {
            toast(err.message, 'error');
        }
    });
}

function resetTypeForm() {
    state.editingTypeId = null;
    state.editingOrigRawName = null;
    state.editingOrigDispName = null;
    document.getElementById('ros-type-form')?.reset();
    document.getElementById('rt-color-input').value = '#38C5DC';
    const hrsEl = document.getElementById('rt-hours');
    const rateEl = document.getElementById('rt-rate');
    if (hrsEl) hrsEl.disabled = false;
    if (rateEl) rateEl.disabled = false;
    const prev = document.getElementById('rt-day-preview');
    if (prev) prev.textContent = '';
    document.getElementById('ros-type-form-title').textContent = L('NUOVO TIPO TURNO', 'NEW SHIFT TYPE', 'NUEVO TIPO DE TURNO');
    document.getElementById('rt-save-btn').textContent = L('+ SALVA TURNO', '+ SAVE SHIFT', '+ GUARDAR TURNO');
    document.getElementById('rt-cancel-btn')?.classList.add('hidden');
}

function isOTShift(s) {
    if (!s || s.category === 'OFF') return false;
    if (s.category === 'OVERTIME') return true;
    const code = String(s.shift_code || s.code || '').trim().toUpperCase();
    if (code === 'OT' || code === 'OVT' || code === 'STR') return true;
    const name = String(s.shift_name || s.name || '').toLowerCase();
    return name.includes('overtime') || name.includes('straordinar') || name.includes('horas extra') || name.includes('hora extra');
}

function dayTotals(list) {
    const arr = Array.isArray(list) ? list : (list ? [list] : []);
    let baseHours = 0;
    let otHours = 0;
    let totalPay = 0;
    const notes = [];
    for (const d of arr) {
        if (d.category === 'OFF') continue;
        if (isOTShift(d)) {
            otHours += (d.hours || 0) + (d.overtime_hours || 0);
        } else {
            baseHours += (d.hours || 0);
            otHours += (d.overtime_hours || 0);
        }
        totalPay += (d.day_pay || 0);
        if (d.notes) notes.push(`${d.shift_code}: ${d.notes}`);
    }
    return {
        entries: arr,
        primary: arr[0] || null,
        extras: arr.slice(1),
        baseHours,
        otHours,
        totalHours: baseHours + otHours,
        totalPay,
        notes,
    };
}

async function loadMonthData() {
    try {
        const res = await apiFetch(`/api/roster/days?year=${state.year}&month=${state.month}`);
        state.types = res.types || [];
        state.daysMap = {};
        (res.days || []).forEach(d => {
            if (!state.daysMap[d.shift_date]) state.daysMap[d.shift_date] = [];
            state.daysMap[d.shift_date].push(d);
        });
        state.todayObj = res.today || null;
        state.todayShifts = (res.today_shifts && res.today_shifts.length)
            ? res.today_shifts
            : (res.today ? [res.today] : []);
        state.todayHours = res.today_hours != null
            ? res.today_hours
            : dayTotals(state.todayShifts).totalHours;
        state.todayPay = res.today_pay != null
            ? res.today_pay
            : dayTotals(state.todayShifts).totalPay;
        state.curWeek = res.cur_week || null;
        state.monthWeeks = res.month_weeks || [];
        state.monthStats = res.month_stats || null;
        state.yearStats = res.year_stats || null;

        if (!state.paintCode && state.types.length > 0) {
            state.paintCode = state.types[0].code;
        }

        if (state.todayShifts.length > 0) {
            currentCtx?.updateRosterBadge?.(state.todayShifts.map(s => s.shift_code).join('+'));
        } else {
            currentCtx?.updateRosterBadge?.('—');
        }

        renderCalendar();
        renderPaintPalette();
        renderPatternPicker();
        renderPatternPreview();
        renderStatsView();
        renderTypesList();
        updateModeHint();
    } catch (err) {
        toast(err.message, 'error');
    }
}

function updateModeHint() {
    const el = document.getElementById('ros-mode-hint');
    if (!el) return;
    if (!state.paintMode) {
        el.textContent = L(
            'Tocca un giorno per aggiungere più turni (es. Day + Overtime), ore e note',
            'Tap any day to add multiple shifts (e.g. Day + Overtime), hours & notes',
            'Toca un día para añadir varios turnos (ej. Día + Horas extra), horas y notas'
        );
        return;
    }
    const sel = state.types.find(x => x.code === state.paintCode);
    if (sel && isOTShift(sel)) {
        el.textContent = L(
            `MODALITÀ DIPINGI (${sel.code}) · Tocca un giorno con turno per AGGIUNGERE straordinario senza sovrascrivere`,
            `PAINT MODE (${sel.code}) · Tap a scheduled day to APPEND overtime without overwriting`,
            `MODO PINCEL (${sel.code}) · Toca un día con turno para AÑADIR horas extra sin sobrescribir`
        );
    } else if (state.paintCode === '__CLEAR__') {
        el.textContent = L(
            'MODALITÀ GOMMA · Tocca un giorno per rimuovere tutti i turni di quella data',
            'ERASE MODE · Tap a day to clear all shifts on that date',
            'MODO BORRADOR · Toca un día para eliminar todos los turnos de esa fecha'
        );
    } else {
        el.textContent = L(
            'MODALITÀ DIPINGI ATTIVA · Tocca i giorni per assegnare il turno principale',
            'PAINT MODE ACTIVE · Tap days to assign primary shift',
            'MODO PINCEL ACTIVO · Toca los días para asignar el turno principal'
        );
    }
}

function renderPaintPalette() {
    const el = document.getElementById('ros-paint-palette');
    if (!el) return;
    el.innerHTML = `
        ${state.types.map(st => `
            <button type="button" class="ros-chip ${state.paintCode === st.code ? 'active' : ''}" data-paint-code="${esc(st.code)}" title="${esc(localizeShiftName(st.name))}" style="--chip-color:${esc(st.color)};">
                <span class="ros-chip-dot" style="background:${esc(st.color)};"></span>
                <span>${esc(st.code)}${isOTShift(st) ? '+' : ''}</span>
            </button>
        `).join('')}
        <button type="button" class="ros-chip ${state.paintCode === '__CLEAR__' ? 'active' : ''}" data-paint-code="__CLEAR__" style="--chip-color:var(--crit);">
            <span>✕ ${L('GOMMA', 'ERASE', 'BORRAR')}</span>
        </button>
    `;
    el.querySelectorAll('[data-paint-code]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.paintCode = btn.dataset.paintCode;
            renderPaintPalette();
            updateModeHint();
        });
    });
}

function renderCalendar() {
    const months = getMonths();
    const dows = getDows();

    const titleEl = document.getElementById('ros-month-title');
    if (titleEl) titleEl.textContent = `${months[state.month - 1]} ${state.year}`;

    const dowEl = document.getElementById('ros-dow-row');
    if (dowEl) {
        dowEl.innerHTML = dows.map((d, i) => `<div class="ros-dow ${i >= 5 ? 'wknd' : ''}">${d}</div>`).join('');
    }

    const gridEl = document.getElementById('ros-days-grid');
    if (!gridEl) return;

    const firstDate = new Date(state.year, state.month - 1, 1);
    // Monday = 0 .. Sunday = 6
    const startOffset = (firstDate.getDay() + 6) % 7;
    const daysInMonth = new Date(state.year, state.month, 0).getDate();
    const todayISO = todayLocalISO();

    const cells = [];
    for (let i = 0; i < startOffset; i++) {
        cells.push(`<div class="ros-day empty"></div>`);
    }

    for (let day = 1; day <= daysInMonth; day++) {
        const iso = `${state.year}-${pad2(state.month)}-${pad2(day)}`;
        const entries = state.daysMap[iso] || [];
        const isToday = iso === todayISO;
        const dowIdx = (startOffset + day - 1) % 7;
        const isWknd = dowIdx >= 5;

        if (entries.length > 0) {
            const dt = dayTotals(entries);
            const p = dt.primary;
            const extrasHtml = dt.extras.length > 0
                ? `<div class="ros-day-extras">${dt.extras.slice(0, 2).map(ex =>
                    `<span class="ros-day-extra-pill" style="--extra-color:${esc(ex.color || '#FFA51F')};">+${esc(ex.shift_code)}</span>`
                ).join('')}${dt.extras.length > 2 ? `<span class="ros-day-extra-more">+${dt.extras.length - 2}</span>` : ''}</div>`
                : '';

            let subHtml = '<span>&nbsp;</span>';
            if (dt.extras.length > 0) {
                if (dt.totalPay > 0) {
                    subHtml = `<span class="text-ok">${fmtMoneyShort(dt.totalPay)}</span>`;
                } else if (dt.totalHours > 0) {
                    subHtml = `<span class="ros-ot-tag">${formatHours(dt.totalHours)}h</span>`;
                }
            } else if (isOTShift(p) && p.hours > 0) {
                subHtml = dt.totalPay > 0
                    ? `<span class="ros-ot-tag">${formatHours(p.hours)}h · ${fmtMoneyShort(dt.totalPay)}</span>`
                    : `<span class="ros-ot-tag">+${formatHours(p.hours)}h OT</span>`;
            } else if (p.overtime_hours > 0) {
                subHtml = `<span class="ros-ot-tag">+${formatHours(p.overtime_hours)}h</span>`;
            } else if (dt.totalPay > 0) {
                subHtml = `<span class="text-ok">${fmtMoneyShort(dt.totalPay)}</span>`;
            } else if (p.start_time) {
                subHtml = `<span>${esc(p.start_time.slice(0, 5))}</span>`;
            }

            cells.push(`
                <button type="button" class="ros-day filled ${dt.extras.length > 0 ? 'multi' : ''} ${isToday ? 'today' : ''} ${isWknd ? 'wknd' : ''}"
                        data-ros-date="${iso}" style="--day-color:${esc(p.color || '#38C5DC')};">
                    <div class="ros-day-top">
                        <span class="ros-day-num">${day}</span>
                        ${dt.notes.length > 0 ? `<span class="ros-note-dot" title="${esc(dt.notes.join(' · '))}"></span>` : ''}
                    </div>
                    <div class="ros-day-code">${esc(p.shift_code || '—')}</div>
                    ${extrasHtml}
                    <div class="ros-day-sub">${subHtml}</div>
                </button>
            `);
        } else {
            cells.push(`
                <button type="button" class="ros-day ${isToday ? 'today' : ''} ${isWknd ? 'wknd' : ''}" data-ros-date="${iso}">
                    <div class="ros-day-top"><span class="ros-day-num">${day}</span></div>
                    <div class="ros-day-code dim">·</div>
                    <div class="ros-day-sub"><span>&nbsp;</span></div>
                </button>
            `);
        }
    }

    gridEl.innerHTML = cells.join('');

    gridEl.querySelectorAll('[data-ros-date]').forEach(btn => {
        btn.addEventListener('click', () => {
            const iso = btn.dataset.rosDate;
            if (state.paintMode) {
                paintDay(iso);
            } else {
                openDayModal(iso);
            }
        });
    });

    // Earnings strip: Daily (Today) / Weekly (Current Week) / Monthly (Selected Month)
    const mst = state.monthStats || { base_hours: 0, total_hours: 0, overtime_hours: 0, work_shifts: 0, night_shifts: 0, leave_days: 0, sick_days: 0, off_days: 0, total_pay: 0 };
    const cw = state.curWeek || { from: '', to: '', total_hours: 0, total_pay: 0, work_shifts: 0 };
    const todayPay = state.todayPay || 0;
    const todayLabel = state.todayShifts.length > 0
        ? `${state.todayShifts.map(s => esc(s.shift_code)).join(' + ')} · ${formatHours(state.todayHours)}h`
        : L('Nessun turno oggi', 'No shift today', 'Sin turno hoy');
    const hasRates = state.types.some(t => (t.hourly_rate || 0) > 0) || mst.total_pay > 0 || cw.total_pay > 0 || todayPay > 0;
    const earnEl = document.getElementById('ros-earnings-strip');
    if (earnEl) {
        if (hasRates) {
            earnEl.innerHTML = `
                <div class="panel" style="border-left: 3px solid var(--ok);">
                    <div class="panel-header" style="margin-bottom:8px;">
                        <span class="panel-label text-ok">${L('GUADAGNO IN CHIARO (GIORNO · SETTIMANA · MESE)', 'EARNINGS SUMMARY (DAILY · WEEKLY · MONTHLY)', 'RESUMEN DE INGRESOS (DIARIO · SEMANAL · MENSUAL)')}</span>
                        <span class="dim-small">${L('BASE + STRAORDINARI', 'BASE + OVERTIME', 'BASE + HORAS EXTRA')}</span>
                    </div>
                    <div class="form-grid-3">
                        <div class="ros-stat-mini">
                            <span class="dim-small">${L('OGGI (GIORNALIERO)', 'TODAY (DAILY)', 'HOY (DIARIO)')}</span>
                            <strong class="mono text-ok">${fmtMoney(todayPay)}</strong>
                            <span class="dim-small">${todayLabel}</span>
                        </div>
                        <div class="ros-stat-mini">
                            <span class="dim-small">${L('SETTIMANA CORRENTE', 'CURRENT WEEK', 'SEMANA ACTUAL')} (${fmtShortDay(cw.from)}–${fmtShortDay(cw.to)})</span>
                            <strong class="mono text-label">${fmtMoney(cw.total_pay)}</strong>
                            <span class="dim-small">${cw.work_shifts || 0} ${L('turni', 'shifts', 'turnos')} · ${formatHours(cw.total_hours)}h</span>
                        </div>
                        <div class="ros-stat-mini">
                            <span class="dim-small">${L('MESE', 'MONTH', 'MES')} (${months[state.month - 1]})</span>
                            <strong class="mono text-warn">${fmtMoney(mst.total_pay)}</strong>
                            <span class="dim-small">${mst.work_shifts || 0} ${L('turni', 'shifts', 'turnos')} · ${formatHours(mst.total_hours)}h</span>
                        </div>
                    </div>
                </div>
            `;
        } else {
            earnEl.innerHTML = '';
        }
    }

    // Month KPIs under calendar
    const kpiEl = document.getElementById('ros-month-kpis');
    if (kpiEl) {
        kpiEl.innerHTML = `
            <div class="kpi-card">
                <div class="kpi-label">${L('ORE LAVORATE (MESE)', 'HOURS (MONTH)', 'HORAS TRABAJADAS (MES)')}</div>
                <div class="kpi-value">${formatHours(mst.total_hours)}<span class="dim" style="font-size:13px;"> h</span></div>
                <div class="kpi-sub">${mst.overtime_hours > 0
                    ? `${formatHours(mst.base_hours)}h BASE + <span class="text-warn">${formatHours(mst.overtime_hours)}h OT</span>`
                    : L('NESSUNO STRAORDINARIO', 'NO OVERTIME', 'SIN HORAS EXTRA')}</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">${L('TURNI / NOTTI', 'SHIFTS / NIGHTS', 'TURNOS / NOCHES')}</div>
                <div class="kpi-value warn">${mst.work_shifts || 0}<span class="dim" style="font-size:13px;"> · ${mst.night_shifts || 0}N</span></div>
                <div class="kpi-sub">${L('GIORNI OPERATIVI', 'WORK DAYS', 'DÍAS OPERATIVOS')}</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">${L('FERIE / MALATTIA', 'LEAVE / SICK', 'VACACIONES / BAJA')}</div>
                <div class="kpi-value ok">${mst.leave_days || 0}<span class="dim" style="font-size:13px;"> / ${mst.sick_days || 0}</span></div>
                <div class="kpi-sub">${L('GIORNI NEL MESE', 'DAYS THIS MONTH', 'DÍAS EN EL MES')}</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">${L('RIPOSI (OFF)', 'DAYS OFF', 'DÍAS LIBRES (OFF)')}</div>
                <div class="kpi-value">${mst.off_days || 0}</div>
                <div class="kpi-sub">${mst.aog_days ? `${mst.aog_days} AOG · ` : ''}${mst.travelling_days ? `${mst.travelling_days} TRV · ` : ''}${mst.training_days || 0} TRN · ${mst.standby_days || 0} STB</div>
            </div>
        `;
    }
}

async function paintDay(iso) {
    if (!state.paintCode) return;
    try {
        if (state.paintCode === '__CLEAR__') {
            await apiFetch(`/api/roster/days/${iso}`, { method: 'DELETE' });
        } else {
            const st = state.types.find(x => x.code === state.paintCode);
            if (!st) return;
            const existingList = state.daysMap[iso] || [];
            if (isOTShift(st) && existingList.length > 0) {
                // Append overtime as an additional shift on the same day without overwriting the primary shift
                await apiFetch(`/api/roster/days/${iso}`, {
                    method: 'POST',
                    body: JSON.stringify({
                        shift_type_id: st.id,
                        shift_code: st.code,
                    }),
                });
            } else {
                const prev = existingList[0] || null;
                await apiFetch(`/api/roster/days/${iso}`, {
                    method: 'PUT',
                    body: JSON.stringify({
                        shift_type_id: st.id,
                        shift_code: st.code,
                        overtime_hours: prev?.overtime_hours || 0,
                        notes: prev?.notes || '',
                    }),
                });
            }
        }
        await loadMonthData();
    } catch (err) {
        toast(err.message, 'error');
    }
}

function openDayModal(iso, editingId = null) {
    const entries = state.daysMap[iso] || [];
    const dt = dayTotals(entries);
    const [y, m, d] = iso.split('-');
    const dispDate = `${d}/${m}/${y}`;

    const editingEntry = editingId ? entries.find(e => e.id === editingId) : null;
    const isAddExtra = !editingEntry && entries.length > 0;
    const defaultOTType = isAddExtra
        ? (state.types.find(t => t.category === 'OVERTIME')
            || state.types.find(t => /^(OT|OVT|STR)$/i.test(t.code) || /overtime|straord|horas?\s*extra/i.test(t.name)))
        : null;

    let selectedCode = editingEntry
        ? editingEntry.shift_code
        : (defaultOTType ? defaultOTType.code : '');

    const initStart = editingEntry ? (editingEntry.start_time || '') : (defaultOTType?.start_time || '');
    const initEnd = editingEntry ? (editingEntry.end_time || '') : (defaultOTType?.end_time || '');
    const initHours = editingEntry ? (editingEntry.hours ?? 0) : (defaultOTType ? (defaultOTType.hours ?? 0) : 0);
    const initRate = editingEntry ? (editingEntry.hourly_rate ?? 0) : (defaultOTType ? (defaultOTType.hourly_rate ?? 0) : 0);
    const initLegacyOT = editingEntry ? (editingEntry.overtime_hours || 0) : 0;
    const initNotes = editingEntry ? (editingEntry.notes || '') : '';

    const formTitle = editingEntry
        ? `${L('MODIFICA TURNO', 'EDIT SHIFT', 'EDITAR TURNO')}: ${esc(editingEntry.shift_code)}`
        : (isAddExtra
            ? L('+ AGGIUNGI ALTRO TURNO / STRAORDINARIO (OT)', '+ ADD ANOTHER SHIFT / OVERTIME (OT)', '+ AÑADIR OTRO TURNO / HORAS EXTRA (OT)')
            : L('SELEZIONA TURNO', 'SELECT SHIFT', 'SELECCIONAR TURNO'));

    const submitLabel = editingEntry
        ? L('SALVA MODIFICHE', 'SAVE CHANGES', 'GUARDAR CAMBIOS')
        : (isAddExtra ? L('+ AGGIUNGI TURNO', '+ ADD SHIFT', '+ AÑADIR TURNO') : L('SALVA', 'SAVE', 'GUARDAR'));

    const existingListHtml = entries.length > 0 ? `
        <div class="ros-day-summary-bar">
            <div>
                <div class="dim-small">${L('TOTALE GIORNATA', 'DAY TOTAL', 'TOTAL DEL DÍA')} (${entries.length} ${entries.length === 1 ? L('turno', 'shift', 'turno') : L('turni', 'shifts', 'turnos')})</div>
                <div class="mono" style="font-size:13px; font-weight:700; margin-top:2px;">
                    ${formatHours(dt.totalHours)} h
                    ${dt.otHours > 0 ? `<span class="dim" style="font-size:11px; font-weight:500;">(${formatHours(dt.baseHours)}h base + <span class="text-warn">${formatHours(dt.otHours)}h OT</span>)</span>` : ''}
                </div>
            </div>
            ${dt.totalPay > 0 ? `<div class="mono text-ok" style="font-size:15px; font-weight:700;">${fmtMoney(dt.totalPay)}</div>` : ''}
        </div>

        <div class="ros-modal-shifts">
            ${entries.map(e => {
                const isOT = isOTShift(e);
                const isEditingThis = editingEntry && editingEntry.id === e.id;
                const totalRowHrs = e.category === 'OFF' ? 0 : ((e.hours || 0) + (e.overtime_hours || 0));
                return `
                    <div class="ros-modal-shift-row ${isEditingThis ? 'editing' : ''}" style="--row-color:${esc(e.color || '#38C5DC')};">
                        <div style="display:flex; align-items:center; gap:9px; min-width:0;">
                            <span class="ros-type-badge" style="background:${esc(e.color || '#38C5DC')}; min-width:38px; padding:4px 6px;">${esc(e.shift_code)}</span>
                            <div style="min-width:0;">
                                <div class="mono" style="font-size:11.5px; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                                    ${esc(localizeShiftName(e.shift_name) || e.shift_code)}
                                    ${isOT ? `<span class="text-warn" style="font-size:10px;"> · OT</span>` : ''}
                                </div>
                                <div class="dim-small" style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                                    ${e.start_time && e.end_time ? `${esc(e.start_time)}–${esc(e.end_time)} · ` : ''}${formatHours(totalRowHrs)}h${e.hourly_rate > 0 ? ` · ${fmtMoney(e.hourly_rate)}/h` : ''}${e.day_pay > 0 ? ` · <strong class="text-ok">${fmtMoney(e.day_pay)}</strong>` : ''}
                                </div>
                                ${e.notes ? `<div class="dim-small" style="color:var(--warn); margin-top:1px;">▸ ${esc(e.notes)}</div>` : ''}
                            </div>
                        </div>
                        <div style="display:flex; gap:5px; flex-shrink:0;">
                            <button type="button" class="btn-icon" data-rd-edit-entry="${e.id}" title="${L('Modifica turno', 'Edit shift', 'Editar turno')}">✎</button>
                            <button type="button" class="btn-icon danger" data-rd-del-entry="${e.id}" title="${L('Elimina turno', 'Delete shift', 'Eliminar turno')}">✕</button>
                        </div>
                    </div>
                `;
            }).join('')}
        </div>
    ` : '';

    openModal(`
        <div class="modal-card modal-sm">
            <div class="modal-header">
                <span class="panel-label" style="margin:0;">${L('TURNI DEL', 'SHIFTS FOR', 'TURNOS DEL')} ${dispDate}</span>
                <button type="button" class="btn-icon" id="rd-close-x">✕</button>
            </div>
            <div class="modal-body">
                ${existingListHtml}

                <div class="ros-modal-section-head ${entries.length > 0 ? 'has-sep' : ''}">
                    <span class="field-label" style="margin:0;">${formTitle}</span>
                    ${editingEntry ? `<button type="button" class="btn-ghost btn-sm" id="rd-switch-add">${L('+ AGGIUNGI ALTRO', '+ ADD ANOTHER', '+ AÑADIR OTRO')}</button>` : ''}
                </div>

                <form id="ros-day-form">
                    <div class="field-group">
                        <div class="ros-palette" id="rd-type-chips">
                            ${state.types.map(st => `
                                <button type="button" class="ros-chip ${selectedCode === st.code ? 'active' : ''}" data-rd-code="${esc(st.code)}" title="${esc(localizeShiftName(st.name))}" style="--chip-color:${esc(st.color)};">
                                    <span class="ros-chip-dot" style="background:${esc(st.color)};"></span>
                                    <span>${esc(st.code)}</span>
                                </button>
                            `).join('')}
                        </div>
                    </div>

                    <div class="form-grid-3" style="margin-top:8px;">
                        <div class="field-group">
                            <label class="field-label" for="rd-start">${L('INIZIO', 'START', 'INICIO')}</label>
                            <input type="time" id="rd-start" class="field-input" value="${esc(initStart)}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="rd-end">${L('FINE', 'END', 'FIN')}</label>
                            <input type="time" id="rd-end" class="field-input" value="${esc(initEnd)}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="rd-hours" id="rd-hours-lbl">${L('ORE', 'HOURS', 'HORAS')}</label>
                            <input type="number" id="rd-hours" class="field-input" step="any" min="0" value="${initHours}">
                        </div>
                    </div>

                    <div class="form-grid-2" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="rd-rate">${L('TARIFFA (€/h)', 'HOURLY RATE (€/h)', 'TARIFA (€/h)')}</label>
                            <input type="number" id="rd-rate" class="field-input" step="0.5" min="0" value="${initRate}">
                        </div>
                        <div class="field-group ${initLegacyOT > 0 ? '' : 'hidden'}" id="rd-ot-wrap">
                            <label class="field-label" for="rd-ot">${L('EXTRA OT INLINE', 'INLINE OT HRS', 'OT ADICIONAL')}</label>
                            <input type="number" id="rd-ot" class="field-input" step="0.25" min="0" value="${initLegacyOT}">
                        </div>
                        <div class="field-group ${initLegacyOT > 0 ? 'hidden' : ''}" id="rd-pay-inline">
                            <label class="field-label">${L('SUBTOTALE TURNO', 'SHIFT PAY', 'SUBTOTAL TURNO')}</label>
                            <div class="field-input mono text-ok" id="rd-pay-val" style="display:flex; align-items:center; font-weight:700;">${fmtMoney(0)}</div>
                        </div>
                    </div>

                    <div class="field-group" style="margin-top:10px;">
                        <label class="field-label" for="rd-notes">${L('NOTE TURNO', 'SHIFT NOTES', 'NOTAS DEL TURNO')}</label>
                        <input type="text" id="rd-notes" class="field-input" value="${esc(initNotes)}" placeholder="${L('es. AOG, Estensione partenza, Hangar...', 'e.g. AOG, Late departure, Hangar...', 'ej. AOG, Salida retrasada, Hangar...')}">
                    </div>
                </form>
            </div>
            <div class="modal-footer">
                ${entries.length > 0 ? `<button type="button" class="btn-danger" id="rd-clear-btn">${L('SVUOTA GIORNO', 'CLEAR DAY', 'VACIAR DÍA')}</button>` : ''}
                <button type="button" class="btn-ghost" id="rd-cancel-btn">${L('CHIUDI', 'CLOSE', 'CERRAR')}</button>
                <button type="button" class="btn-primary" id="rd-save-btn">${submitLabel}</button>
            </div>
        </div>
    `);
    document.getElementById('rd-close-x')?.addEventListener('click', closeModal);
    document.getElementById('rd-cancel-btn')?.addEventListener('click', closeModal);

    // Edit/delete existing individual shift rows
    document.querySelectorAll('[data-rd-edit-entry]').forEach(btn => {
        btn.addEventListener('click', () => {
            openDayModal(iso, Number(btn.dataset.rdEditEntry));
        });
    });
    document.querySelectorAll('[data-rd-del-entry]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const id = Number(btn.dataset.rdDelEntry);
            try {
                await apiFetch(`/api/roster/entries/${id}`, { method: 'DELETE' });
                toast(L('Turno rimosso', 'Shift removed', 'Turno eliminado'), 'warn');
                await loadMonthData();
                if ((state.daysMap[iso] || []).length > 0) {
                    openDayModal(iso);
                } else {
                    closeModal();
                }
            } catch (err) {
                toast(err.message, 'error');
            }
        });
    });
    document.getElementById('rd-switch-add')?.addEventListener('click', () => openDayModal(iso, null));

    const startEl = document.getElementById('rd-start');
    const endEl = document.getElementById('rd-end');
    const hrsEl = document.getElementById('rd-hours');
    const hrsLbl = document.getElementById('rd-hours-lbl');
    const otEl = document.getElementById('rd-ot');
    const rateEl = document.getElementById('rd-rate');
    const payValEl = document.getElementById('rd-pay-val');

    const syncSelectedCategoryUI = () => {
        const st = state.types.find(x => x.code === selectedCode);
        const isOff = st?.category === 'OFF';
        const isOT = isOTShift(st);
        if (hrsLbl) {
            hrsLbl.textContent = isOT ? L('ORE OT', 'OT HOURS', 'HORAS OT') : L('ORE', 'HOURS', 'HORAS');
        }
        if (isOff) {
            hrsEl.value = '0';
            rateEl.value = '0';
            hrsEl.disabled = true;
            rateEl.disabled = true;
        } else {
            hrsEl.disabled = false;
            rateEl.disabled = false;
        }
        const h = isOff ? 0 : ((parseFloat(hrsEl.value) || 0) + (parseFloat(otEl?.value) || 0));
        const r = isOff ? 0 : (parseFloat(rateEl.value) || 0);
        if (payValEl) payValEl.textContent = fmtMoney(h * r);
    };

    document.querySelectorAll('[data-rd-code]').forEach(btn => {
        btn.addEventListener('click', () => {
            selectedCode = btn.dataset.rdCode;
            document.querySelectorAll('[data-rd-code]').forEach(b => b.classList.toggle('active', b === btn));
            const st = state.types.find(x => x.code === selectedCode);
            if (st) {
                const hasTypeTimes = Boolean(st.start_time || st.end_time);
                if (st.category === 'OFF') {
                    startEl.value = '';
                    endEl.value = '';
                    hrsEl.value = 0;
                    rateEl.value = 0;
                } else if (hasTypeTimes) {
                    startEl.value = st.start_time || '';
                    endEl.value = st.end_time || '';
                    hrsEl.value = st.hours ?? 0;
                    rateEl.value = st.hourly_rate ?? 0;
                } else {
                    // Shift type has no fixed times (e.g. Overtime): keep any start/end already entered and compute hours
                    const typedCalc = calcHoursBetween(startEl.value, endEl.value);
                    hrsEl.value = typedCalc !== null ? typedCalc : (st.hours ?? 0);
                    rateEl.value = st.hourly_rate ?? 0;
                }
            }
            syncSelectedCategoryUI();
        });
    });

    const autoCalcShiftHours = () => {
        const st = state.types.find(x => x.code === selectedCode);
        if (st?.category === 'OFF') return;
        const calc = calcHoursBetween(startEl.value, endEl.value);
        if (calc !== null) {
            hrsEl.value = calc;
            syncSelectedCategoryUI();
        }
    };

    [startEl, endEl].forEach(el => {
        el?.addEventListener('input', autoCalcShiftHours);
        el?.addEventListener('change', autoCalcShiftHours);
        el?.addEventListener('blur', autoCalcShiftHours);
    });
    [hrsEl, otEl, rateEl].forEach(el => el?.addEventListener('input', syncSelectedCategoryUI));
    syncSelectedCategoryUI();

    document.getElementById('rd-clear-btn')?.addEventListener('click', async () => {
        try {
            await apiFetch(`/api/roster/days/${iso}`, { method: 'DELETE' });
            toast(L('Giornata svuotata', 'Day cleared', 'Día vaciado'), 'warn');
            closeModal();
            await loadMonthData();
        } catch (err) {
            toast(err.message, 'error');
        }
    });

    document.getElementById('rd-save-btn')?.addEventListener('click', async () => {
        if (!selectedCode) {
            toast(L('Seleziona un tipo di turno', 'Select a shift type', 'Selecciona un tipo de turno'), 'error');
            return;
        }
        const st = state.types.find(x => x.code === selectedCode);
        const payload = {
            shift_type_id: st ? st.id : null,
            shift_code: selectedCode,
            start_time: startEl.value,
            end_time: endEl.value,
            hours: parseFloat(hrsEl.value) || 0,
            overtime_hours: parseFloat(otEl?.value) || 0,
            hourly_rate: parseFloat(rateEl.value) || 0,
            notes: document.getElementById('rd-notes').value.trim(),
        };
        try {
            if (editingEntry) {
                await apiFetch(`/api/roster/entries/${editingEntry.id}`, { method: 'PUT', body: JSON.stringify(payload) });
                toast(L('Turno aggiornato', 'Shift updated', 'Turno actualizado'), 'ok');
                await loadMonthData();
                openDayModal(iso);
            } else if (isAddExtra) {
                await apiFetch(`/api/roster/days/${iso}`, { method: 'POST', body: JSON.stringify(payload) });
                toast(L('Turno aggiunto alla giornata', 'Shift added to day', 'Turno añadido al día'), 'ok');
                await loadMonthData();
                openDayModal(iso);
            } else {
                await apiFetch(`/api/roster/days/${iso}`, { method: 'PUT', body: JSON.stringify(payload) });
                toast(L('Turno salvato', 'Shift saved', 'Turno guardado'), 'ok');
                closeModal();
                await loadMonthData();
            }
        } catch (err) {
            toast(err.message, 'error');
        }
    });
}

function renderPatternPicker() {
    const el = document.getElementById('ros-seq-picker');
    if (!el) return;
    el.innerHTML = state.types.map(st => `
        <button type="button" class="ros-chip" data-seq-add="${esc(st.code)}" title="${esc(localizeShiftName(st.name))}" style="--chip-color:${esc(st.color)};">
            <span class="ros-chip-dot" style="background:${esc(st.color)};"></span>
            <span>+${esc(st.code)}</span>
        </button>
    `).join('');

    el.querySelectorAll('[data-seq-add]').forEach(btn => {
        btn.addEventListener('click', () => {
            if (state.patternSeq.length >= 60) {
                toast(L('Max 60 giorni per sequenza', 'Max 60 days per sequence', 'Máx. 60 días por secuencia'), 'warn');
                return;
            }
            state.patternSeq.push(btn.dataset.seqAdd);
            renderPatternPreview();
        });
    });
}

function renderPatternPreview() {
    const el = document.getElementById('ros-seq-preview');
    if (!el) return;
    if (state.patternSeq.length === 0) {
        el.innerHTML = `<span class="dim-small">${L('Sequenza vuota — seleziona un preset o tocca i turni sopra.', 'Empty sequence — pick a preset or tap shifts above.', 'Secuencia vacía — elige un preajuste o toca los turnos de arriba.')}</span>`;
        return;
    }
    const byCode = Object.fromEntries(state.types.map(t => [t.code, t]));
    el.innerHTML = `
        <div class="dim-small" style="width:100%; margin-bottom:4px;">${L(
            `CICLO DI ${state.patternSeq.length} GIORNI (tocca un giorno per rimuoverlo):`,
            `${state.patternSeq.length}-DAY CYCLE (tap a day to remove):`,
            `CICLO DE ${state.patternSeq.length} DÍAS (toca un día para eliminarlo):`
        )}</div>
        ${state.patternSeq.map((code, idx) => {
            const st = byCode[code];
            const col = st?.color || '#38C5DC';
            return `
                <button type="button" class="ros-seq-step" data-seq-rm="${idx}" style="border-color:${esc(col)};">
                    <span class="dim" style="font-size:8.5px;">${L('G', 'D', 'D')}${idx + 1}</span>
                    <strong style="color:${esc(col)};">${esc(code)}</strong>
                </button>
            `;
        }).join('')}
    `;
    el.querySelectorAll('[data-seq-rm]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.patternSeq.splice(Number(btn.dataset.seqRm), 1);
            renderPatternPreview();
        });
    });
}

function renderStatsBlock(st) {
    if (!st || st.total_days === 0) {
        return `<div class="empty-state">${L('Nessun turno registrato in questo periodo.', 'No shifts recorded for this period.', 'Ningún turno registrado en este periodo.')}</div>`;
    }
    const maxCnt = Math.max(1, ...(st.breakdown || []).map(b => b.count));
    return `
        <div class="ros-stats-grid">
            <div class="ros-stat-mini">
                <span class="dim-small">${L('GUADAGNO TOTALE', 'TOTAL EARNINGS', 'INGRESOS TOTALES')}</span>
                <strong class="mono text-ok">${fmtMoney(st.total_pay)}</strong>
            </div>
            <div class="ros-stat-mini">
                <span class="dim-small">${L('ORE TOTALI', 'TOTAL HOURS', 'HORAS TOTALES')}</span>
                <strong class="mono text-label">${formatHours(st.total_hours)} h</strong>
                <span class="dim-small">${formatHours(st.base_hours)}h base + <span class="text-warn">${formatHours(st.overtime_hours)}h OT</span></span>
            </div>
            <div class="ros-stat-mini">
                <span class="dim-small">${L('TURNI / NOTTI', 'SHIFTS / NIGHTS', 'TURNOS / NOCHES')}</span>
                <strong class="mono">${st.work_shifts} (${st.night_shifts}N${st.aog_days ? ` · ${st.aog_days} AOG` : ''})</strong>
            </div>
            <div class="ros-stat-mini">
                <span class="dim-small">${L('FERIE / MAL.', 'LEAVE / SICK', 'VACAC. / BAJA')}</span>
                <strong class="mono text-warn">${st.leave_days} / ${st.sick_days}</strong>
            </div>
        </div>
        <div style="margin-top:12px; display:flex; flex-direction:column; gap:7px;">
            ${(st.breakdown || []).map(b => {
                const pct = Math.round((b.count / maxCnt) * 100);
                return `
                    <div>
                        <div style="display:flex; justify-content:space-between; font-size:11px; margin-bottom:3px; gap:8px; flex-wrap:wrap;">
                            <span class="mono"><span class="color-dot" style="background:${esc(b.color)};"></span><strong>${esc(b.code)}</strong> <span class="dim">${esc(localizeShiftName(b.name))}</span></span>
                            <span class="mono">${b.count} ${L('gg', 'd', 'd')}${b.hours > 0 ? ` · ${formatHours(b.hours)}h` : ''}${b.pay > 0 ? ` · <strong class="text-ok">${fmtMoney(b.pay)}</strong>` : ''}</span>
                        </div>
                        <div style="height:6px; background:var(--bg-input); border-radius:2px; overflow:hidden;">
                            <div style="width:${pct}%; height:100%; background:${esc(b.color)};"></div>
                        </div>
                    </div>
                `;
            }).join('')}
        </div>
    `;
}

function renderStatsView() {
    const months = getMonths();
    const mLbl = document.getElementById('ros-stats-month-lbl');
    if (mLbl) mLbl.textContent = `${months[state.month - 1]} ${state.year}`;
    const yLbl = document.getElementById('ros-stats-year-lbl');
    if (yLbl) yLbl.textContent = `${L('ANNO', 'YEAR', 'AÑO')} ${state.year}`;
    const ySub = document.getElementById('ros-stats-year-sub');
    if (ySub) ySub.textContent = `${state.yearStats?.total_days || 0} ${L('GIORNI PIANIFICATI', 'DAYS SCHEDULED', 'DÍAS PLANIFICADOS')}`;

    const mb = document.getElementById('ros-stats-month-body');
    if (mb) mb.innerHTML = renderStatsBlock(state.monthStats);
    const yb = document.getElementById('ros-stats-year-body');
    if (yb) yb.innerHTML = renderStatsBlock(state.yearStats);

    const wb = document.getElementById('ros-stats-weeks-body');
    if (wb) {
        if (!state.monthWeeks || state.monthWeeks.length === 0) {
            wb.innerHTML = `<div class="empty-state">${L('Nessun dato settimanale.', 'No weekly data.', 'Sin datos semanales.')}</div>`;
        } else {
            wb.innerHTML = `
                <div class="table-scroll">
                    <table class="data-table">
                        <thead>
                            <tr>
                                <th>${L('SETT.', 'WEEK', 'SEM.')}</th>
                                <th>${L('PERIODO', 'RANGE', 'PERIODO')}</th>
                                <th>${L('TURNI', 'SHIFTS', 'TURNOS')}</th>
                                <th>${L('ORE', 'HOURS', 'HORAS')}</th>
                                <th>${L('GUADAGNO', 'EARNINGS', 'INGRESOS')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${state.monthWeeks.map((w, idx) => `
                                <tr>
                                    <td class="mono text-label"><strong>W${idx + 1}</strong></td>
                                    <td class="mono">${fmtShortDay(w.from)} – ${fmtShortDay(w.to)}</td>
                                    <td class="mono">${w.work_shifts}</td>
                                    <td class="mono">${formatHours(w.total_hours)} h</td>
                                    <td class="mono text-ok"><strong>${fmtMoney(w.total_pay)}</strong></td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            `;
        }
    }
}

function renderTypesList() {
    const el = document.getElementById('ros-types-list');
    const cnt = document.getElementById('ros-types-count');
    if (cnt) cnt.textContent = `${state.types.length}`;
    if (!el) return;

    el.innerHTML = state.types.map(st => `
        <div class="admin-user-row">
            <div style="display:flex; align-items:center; gap:10px; min-width:0;">
                <span class="ros-type-badge" style="background:${esc(st.color)};">${esc(st.code)}</span>
                <div style="min-width:0;">
                    <div class="mono" style="font-size:12px; font-weight:600;">${esc(localizeShiftName(st.name))}</div>
                    <div class="dim-small">
                        ${esc(localizeShiftCategory(st.category))}
                        ${st.start_time && st.end_time ? ` · ${esc(st.start_time)}–${esc(st.end_time)}` : ''}
                        ${st.hours > 0 ? ` · ${formatHours(st.hours)}h` : ''}
                        ${st.hourly_rate > 0 ? ` · <span class="text-ok">${fmtMoney(st.hourly_rate)}/h${st.hours > 0 ? ` (${fmtMoney(st.hours * st.hourly_rate)}/${L('g', 'd', 'd')})` : ''}</span>` : ''}
                    </div>
                </div>
            </div>
            <div style="display:flex; gap:6px; flex-shrink:0;">
                <button type="button" class="btn-icon" data-rt-edit="${st.id}" title="${L('Modifica', 'Edit', 'Editar')}">✎</button>
                <button type="button" class="btn-icon danger" data-rt-del="${st.id}" title="${L('Elimina', 'Delete', 'Eliminar')}">✕</button>
            </div>
        </div>
    `).join('');

    el.querySelectorAll('[data-rt-edit]').forEach(btn => {
        btn.addEventListener('click', () => {
            const st = state.types.find(x => x.id === Number(btn.dataset.rtEdit));
            if (!st) return;
            state.editingTypeId = st.id;
            const dispName = localizeShiftName(st.name);
            state.editingOrigRawName = st.name;
            state.editingOrigDispName = dispName;
            document.getElementById('rt-code').value = st.code;
            document.getElementById('rt-name').value = dispName;
            document.getElementById('rt-cat').value = st.category;
            document.getElementById('rt-start').value = st.start_time || '';
            document.getElementById('rt-end').value = st.end_time || '';
            document.getElementById('rt-hours').value = st.category === 'OFF' ? 0 : (st.hours ?? 0);
            document.getElementById('rt-rate').value = st.category === 'OFF' ? 0 : (st.hourly_rate ?? 0);
            document.getElementById('rt-hours').disabled = st.category === 'OFF';
            document.getElementById('rt-rate').disabled = st.category === 'OFF';
            document.getElementById('rt-color-input').value = st.color || '#38C5DC';
            const prev = document.getElementById('rt-day-preview');
            if (prev) prev.textContent = (st.hourly_rate > 0 && st.hours > 0) ? `= ${fmtMoney(st.hours * st.hourly_rate)}/${L('g', 'd', 'd')}` : '';
            document.getElementById('ros-type-form-title').textContent = `${L('MODIFICA TURNO', 'EDIT SHIFT', 'EDITAR TURNO')}: ${st.code}`;
            document.getElementById('rt-save-btn').textContent = L('SALVA MODIFICHE', 'SAVE CHANGES', 'GUARDAR CAMBIOS');
            document.getElementById('rt-cancel-btn')?.classList.remove('hidden');
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
    });

    el.querySelectorAll('[data-rt-del]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const id = Number(btn.dataset.rtDel);
            if (!confirm(L(
                'Eliminare questo tipo turno? (I giorni già salvati nel calendario restano intatti)',
                'Delete this shift type? (Existing calendar days are preserved)',
                '¿Eliminar este tipo de turno? (Los días ya guardados en el calendario se conservan)'
            ))) return;
            try {
                await apiFetch(`/api/roster/types/${id}`, { method: 'DELETE' });
                toast(L('Tipo turno eliminato', 'Shift type deleted', 'Tipo de turno eliminado'), 'warn');
                await loadMonthData();
            } catch (err) {
                toast(err.message, 'error');
            }
        });
    });
}

function openExportPDFModal() {
    const months = getMonths();
    const hasRates = state.types.some(t => (t.hourly_rate || 0) > 0) || (state.monthStats?.total_pay || 0) > 0;

    openModal(`
        <div class="modal-card modal-sm">
            <div class="modal-header">
                <span class="panel-label" style="margin:0;">${L('ESPORTA FOGLIO ORE MENSILE (.PDF)', 'EXPORT MONTHLY TIMESHEET (.PDF)', 'EXPORTAR PARTE DE HORAS MENSUAL (.PDF)')}</span>
                <button type="button" class="btn-icon" id="rpdf-close-x">✕</button>
            </div>
            <div class="modal-body">
                <div class="form-grid-2">
                    <div class="field-group">
                        <label class="field-label" for="rpdf-month">${L('MESE', 'MONTH', 'MES')}</label>
                        <select id="rpdf-month" class="field-select">
                            ${months.map((m, idx) => `<option value="${idx + 1}" ${idx + 1 === state.month ? 'selected' : ''}>${m}</option>`).join('')}
                        </select>
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="rpdf-year">${L('ANNO', 'YEAR', 'AÑO')}</label>
                        <input type="number" id="rpdf-year" class="field-input" min="2000" max="2100" value="${state.year}">
                    </div>
                </div>

                <label class="check-row" style="margin-top:12px;">
                    <input type="checkbox" id="rpdf-all-days" checked>
                    <span>${L('Includi tutti i giorni del mese (calendario 1–31 completo)', 'Include all days of the month (full 1–31 calendar)', 'Incluir todos los días del mes (calendario completo 1–31)')}</span>
                </label>

                <label class="check-row" style="margin-top:8px;">
                    <input type="checkbox" id="rpdf-pay" ${hasRates ? 'checked' : ''}>
                    <span>${L('Includi colonna importi e totale stimato (€)', 'Include earnings column and estimated total (€)', 'Incluir columna de importes y total estimado (€)')}</span>
                </label>

                <div class="disclaimer-note" style="margin-top:10px;">
                    ${L(
                        'Foglio ore A4 verticale con ore base, straordinari (OT), dettaglio per tipo turno, riepilogo settimanale e spazio firma. Disattiva gli importi se devi consegnarlo in azienda/HR.',
                        'A4 Portrait timesheet with base hours, overtime (OT), shift breakdown, weekly summary & signature line. Uncheck earnings when submitting hours to HR/employer.',
                        'Parte de horas A4 vertical con horas base, horas extra (OT), desglose por tipo de turno, resumen semanal y espacio para firma. Desmarca los importes si debes entregarlo a la empresa o RR. HH.'
                    )}
                </div>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn-ghost" id="rpdf-cancel">${L('ANNULLA', 'CANCEL', 'CANCELAR')}</button>
                <button type="button" class="btn-ghost" id="rpdf-preview">${L('ANTEPRIMA', 'PREVIEW', 'VISTA PREVIA')}</button>
                <button type="button" class="btn-primary" id="rpdf-download">↓ ${L('SCARICA PDF', 'DOWNLOAD PDF', 'DESCARGAR PDF')}</button>
            </div>
        </div>
    `);

    const buildURL = (disposition) => {
        const p = new URLSearchParams({
            year: document.getElementById('rpdf-year').value || String(state.year),
            month: document.getElementById('rpdf-month').value || String(state.month),
            lang: getLang(),
            all_days: document.getElementById('rpdf-all-days').checked ? '1' : '0',
            include_pay: document.getElementById('rpdf-pay').checked ? '1' : '0',
            disposition,
        });
        return `/api/roster/export/pdf?${p.toString()}`;
    };

    document.getElementById('rpdf-close-x')?.addEventListener('click', closeModal);
    document.getElementById('rpdf-cancel')?.addEventListener('click', closeModal);
    document.getElementById('rpdf-preview')?.addEventListener('click', () => {
        const yr = document.getElementById('rpdf-year')?.value || String(state.year);
        const mo = pad2(Number(document.getElementById('rpdf-month')?.value || state.month));
        openPdfViewer({
            url: buildURL('inline'),
            downloadUrl: buildURL('attachment'),
            name: `AVLedger_Roster_${yr}-${mo}.pdf`,
        });
    });
    document.getElementById('rpdf-download')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const yr = document.getElementById('rpdf-year')?.value || String(state.year);
        const mo = pad2(Number(document.getElementById('rpdf-month')?.value || state.month));
        if (btn) btn.disabled = true;
        try {
            await downloadFile(buildURL('attachment'), `AVLedger_Roster_${yr}-${mo}.pdf`);
            toast(L('Foglio ore PDF scaricato', 'Monthly PDF timesheet downloaded', 'Parte de horas PDF descargado'), 'ok');
            closeModal();
        } catch (err) {
            toast(err.message || L('Errore download PDF', 'PDF download failed', 'Error al descargar el PDF'), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });
}

function openExportICSModal() {
    const bounds = monthBounds(state.year, state.month);
    const nextYear = `${state.year + 1}-${pad2(state.month)}-${pad2(bounds.lastDay)}`;
    openModal(`
        <div class="modal-card modal-sm">
            <div class="modal-header">
                <span class="panel-label" style="margin:0;">${L('ESPORTA CALENDARIO (.ICS)', 'EXPORT CALENDAR (.ICS)', 'EXPORTAR CALENDARIO (.ICS)')}</span>
                <button type="button" class="btn-icon" id="ics-close-x">✕</button>
            </div>
            <div class="modal-body">
                <div class="form-grid-2">
                    <div class="field-group">
                        <label class="field-label" for="ics-from">${L('DAL', 'FROM', 'DESDE')}</label>
                        <input type="date" id="ics-from" class="field-input" value="${bounds.from}">
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="ics-to">${L('AL', 'TO', 'HASTA')}</label>
                        <input type="date" id="ics-to" class="field-input" value="${nextYear}">
                    </div>
                </div>
                <label class="check-row" style="margin-top:12px;">
                    <input type="checkbox" id="ics-off">
                    <span>${L('Includi anche i giorni OFF nel file calendario', 'Also include OFF days in the calendar file', 'Incluir también los días OFF en el archivo de calendario')}</span>
                </label>
                <div class="disclaimer-note" style="margin-top:10px;">
                    ${L(
                        'Compatibile con Apple Calendar (iPhone/iPad), Google Calendar e Outlook. I turni notturni (es. 22:00–06:00) terminano automaticamente il giorno successivo.',
                        'Compatible with Apple Calendar (iPhone/iPad), Google Calendar & Outlook. Overnight shifts (e.g. 22:00–06:00) automatically end the next day.',
                        'Compatible con Apple Calendar (iPhone/iPad), Google Calendar y Outlook. Los turnos nocturnos (ej. 22:00–06:00) finalizan automáticamente al día siguiente.'
                    )}
                </div>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn-ghost" id="ics-cancel">${L('ANNULLA', 'CANCEL', 'CANCELAR')}</button>
                <button type="button" class="btn-amber" id="ics-go">↓ ${L('SCARICA .ICS', 'DOWNLOAD .ICS', 'DESCARGAR .ICS')}</button>
            </div>
        </div>
    `);
    document.getElementById('ics-close-x')?.addEventListener('click', closeModal);
    document.getElementById('ics-cancel')?.addEventListener('click', closeModal);
    document.getElementById('ics-go')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const p = new URLSearchParams({
            from: document.getElementById('ics-from').value,
            to: document.getElementById('ics-to').value,
            include_off: document.getElementById('ics-off').checked ? '1' : '0',
        });
        if (btn) btn.disabled = true;
        try {
            await downloadFile(`/api/roster/export/ics?${p.toString()}`, 'AVLedger_Roster.ics');
            toast(L('File calendario .ics scaricato', '.ics calendar downloaded', 'Archivo de calendario .ics descargado'), 'ok');
            closeModal();
        } catch (err) {
            toast(err.message || L('Errore download .ics', '.ics download failed', 'Error al descargar el .ics'), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });
}

function fmtFeedTimestamp(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

async function copyTextSafe(txt) {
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
}

async function openSyncCalendarModal() {
    openModal(`
        <div class="modal-card" style="max-width:580px;">
            <div class="modal-header">
                <span class="panel-label" style="margin:0;">↻ ${L('CALENDARIO DINAMICO (WEBCAL / .ICS LIVE)', 'LIVE CALENDAR SYNC (WEBCAL / .ICS)', 'CALENDARIO DINÁMICO (WEBCAL / .ICS)')}</span>
                <button type="button" class="btn-icon" id="calfeed-close-x">✕</button>
            </div>
            <div class="modal-body" id="calfeed-body">
                <div class="dim-small mono">${L('CARICAMENTO CONFIGURAZIONE...', 'LOADING CONFIGURATION...', 'CARGANDO CONFIGURACIÓN...')}</div>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn-ghost" id="calfeed-close-btn">${L('CHIUDI', 'CLOSE', 'CERRAR')}</button>
            </div>
        </div>
    `);

    document.getElementById('calfeed-close-x')?.addEventListener('click', closeModal);
    document.getElementById('calfeed-close-btn')?.addEventListener('click', closeModal);

    const bodyEl = document.getElementById('calfeed-body');
    const isDemo = String(currentCtx?.user?.username || '').toLowerCase() === 'demo';

    const renderBody = (cfg, demoLocked = false) => {
        if (!bodyEl) return;
        if (demoLocked || isDemo) {
            bodyEl.innerHTML = `
                <div class="nt-att-demo-lock">
                    🔒 ${L(
                        'Il feed calendario live (WebCal) è disabilitato sull\'account demo pubblico. Puoi comunque scaricare un file statico con <strong>EXPORT .ICS</strong>.',
                        'Live calendar subscription feeds (WebCal) are disabled on the public demo account. You can still download a static file with <strong>EXPORT .ICS</strong>.',
                        'La suscripción dinámica (WebCal) está deshabilitada en la cuenta demo pública. Aún puedes descargar un archivo estático con <strong>EXPORTAR .ICS</strong>.'
                    )}
                </div>
            `;
            return;
        }

        const enabled = Boolean(cfg?.enabled && cfg?.token);
        const httpsUrl = enabled ? `${window.location.origin}/api/roster/feed/${cfg.token}.ics` : '';
        const webcalUrl = enabled ? httpsUrl.replace(/^https?:\/\//i, 'webcal://') : '';
        const lastSync = cfg?.last_accessed_at ? fmtFeedTimestamp(cfg.last_accessed_at) : '';

        bodyEl.innerHTML = `
            <div class="ros-feed-status-row">
                <span class="badge ${enabled ? 'badge-ok' : 'badge-dim'}">
                    ${enabled ? `● ${L('FEED LIVE ATTIVO', 'LIVE FEED ACTIVE', 'FEED EN VIVO ACTIVO')}` : `○ ${L('NON ATTIVO', 'DISABLED', 'DESACTIVADO')}`}
                </span>
                ${enabled ? `<span class="dim-small mono">${lastSync
                    ? `${L('Ultimo sync', 'Last synced', 'Última sync')}: ${esc(lastSync)}`
                    : L('In attesa della prima connessione calendario', 'Waiting for first calendar poll', 'Esperando la primera conexión del calendario')}</span>` : ''}
            </div>

            <div class="dim-small" style="line-height:1.5; margin-bottom:12px;">
                ${L(
                    'Iscriviti <strong>una sola volta</strong> dal tuo telefono o PC: ogni modifica ai turni, rotazioni, AOG o straordinari su AVLedger si aggiornerà automaticamente nel calendario (sola lettura · finestra -3 / +24 mesi).',
                    'Subscribe <strong>once</strong> from your phone or computer: every shift edit, rotation, AOG, or overtime change in AVLedger updates automatically in your calendar (read-only · rolling -3 / +24 months window).',
                    'Suscríbete <strong>una sola vez</strong> desde tu teléfono o PC: cada cambio de turno, rotación, AOG u horas extra en AVLedger se actualizará automáticamente (solo lectura · ventana -3 / +24 meses).'
                )}
            </div>

            ${enabled ? `
                <div class="ros-feed-url-box">
                    <label class="field-label" for="calfeed-url-in">${L('LINK PRIVATO DI SOTTOSCRIZIONE (SOLA LETTURA)', 'PRIVATE SUBSCRIPTION URL (READ-ONLY)', 'ENLACE PRIVADO DE SUSCRIPCIÓN (SOLO LECTURA)')}</label>
                    <div class="ros-feed-url-row">
                        <input type="text" id="calfeed-url-in" class="field-input mono" readonly value="${esc(httpsUrl)}" style="font-size:11px;">
                        <button type="button" class="btn-primary btn-sm" id="calfeed-copy-btn">📋 ${L('COPIA', 'COPY', 'COPIAR')}</button>
                    </div>
                    <div class="ros-feed-quick-actions">
                        <a href="${esc(webcalUrl)}" class="btn-amber btn-sm" style="text-decoration:none;">📅 ${L('APRI IN APPLE / WEBCAL', 'OPEN IN APPLE / WEBCAL', 'ABRIR EN APPLE / WEBCAL')}</a>
                        <button type="button" class="btn-ghost btn-sm" id="calfeed-regen-btn">↻ ${L('RIGENERA LINK', 'ROTATE LINK', 'REGENERAR ENLACE')}</button>
                        <button type="button" class="btn-danger btn-sm" id="calfeed-revoke-btn">✕ ${L('DISATTIVA', 'REVOKE', 'DESACTIVAR')}</button>
                    </div>
                </div>
            ` : ''}

            <form id="calfeed-form" class="ros-feed-opts-box">
                <div class="field-group">
                    <label class="field-label" for="calfeed-name">${L('NOME CALENDARIO', 'CALENDAR NAME', 'NOMBRE DEL CALENDARIO')}</label>
                    <input type="text" id="calfeed-name" class="field-input" maxlength="64" value="${esc(cfg?.cal_name || 'AVLedger Roster')}" placeholder="AVLedger Roster">
                </div>
                <label class="check-row" style="margin-top:10px;">
                    <input type="checkbox" id="calfeed-off" ${cfg?.include_off ? 'checked' : ''}>
                    <span>${L('Includi anche i giorni OFF nel feed', 'Also include OFF days in the feed', 'Incluir también los días OFF en el feed')}</span>
                </label>
                <label class="check-row" style="margin-top:8px;">
                    <input type="checkbox" id="calfeed-notes" ${cfg?.include_notes !== false ? 'checked' : ''}>
                    <span>${L('Includi note personali dei turni (togli la spunta se condividi il link con la famiglia)', 'Include personal shift notes (uncheck if sharing link with family)', 'Incluir notas personales de los turnos (desmarca si compartes el enlace con familia)')}</span>
                </label>
                <div style="display:flex; justify-content:flex-end; margin-top:12px;">
                    <button type="submit" class="btn-primary btn-sm" id="calfeed-save-btn">
                        ${enabled
                            ? `✓ ${L('SALVA OPZIONI FEED', 'SAVE FEED OPTIONS', 'GUARDAR OPCIONES')}`
                            : `✓ ${L('ATTIVA FEED CALENDARIO', 'ENABLE CALENDAR FEED', 'ACTIVAR FEED CALENDARIO')}`}
                    </button>
                </div>
            </form>

            <div class="disclaimer-note" style="margin-top:12px; line-height:1.5;">
                <strong>${L('Come collegarlo:', 'How to subscribe:', 'Cómo conectarlo:')}</strong><br>
                • <strong>iPhone / iPad / Mac (Apple Calendar):</strong> ${L('tocca <em>APRI IN APPLE / WEBCAL</em> oppure Impostazioni → Calendario → Account → Aggiungi calendario di iscrizione (refresh regolabile ogni 15m/1h).', 'tap <em>OPEN IN APPLE / WEBCAL</em> or Calendar → Add Subscription Calendar (refresh configurable every 15m/1h).', 'pulsa <em>ABRIR EN APPLE / WEBCAL</em> o Calendario → Añadir suscripción (actualización cada 15m/1h).')}<br>
                • <strong>Google Calendar / Android:</strong> ${L('da web, <em>Altri calendari → + → Da URL</em> e incolla il link HTTPS (Google aggiorna i feed esterni ogni ~12–24h; su Android <em>ICSx⁵</em> consente sync ogni ora).', 'on web, <em>Other calendars → + → From URL</em> and paste the HTTPS link (Google polls external feeds every ~12–24h; on Android <em>ICSx⁵</em> supports hourly sync).', 'en web, <em>Otros calendarios → + → Desde URL</em> y pega el enlace HTTPS (Google actualiza cada ~12–24h; en Android <em>ICSx⁵</em> sincroniza cada hora).')}<br>
                • <strong>Outlook / Thunderbird:</strong> ${L('<em>Sottoscrivi da web / Nuovo calendario di rete</em> con il link HTTPS.', '<em>Subscribe from web / Network calendar</em> using the HTTPS link.', '<em>Suscribirse desde la web / Calendario de red</em> con el enlace HTTPS.')}
            </div>
        `;

        const urlInput = document.getElementById('calfeed-url-in');
        urlInput?.addEventListener('click', () => urlInput.select());

        document.getElementById('calfeed-copy-btn')?.addEventListener('click', async () => {
            if (await copyTextSafe(httpsUrl)) {
                toast(L('Link calendario copiato negli appunti', 'Calendar feed URL copied', 'Enlace del calendario copiado'), 'ok');
            }
        });

        document.getElementById('calfeed-form')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const btn = document.getElementById('calfeed-save-btn');
            if (btn) btn.disabled = true;
            try {
                const res = await apiFetch('/api/roster/feed-config', {
                    method: 'PUT',
                    body: JSON.stringify({
                        cal_name: document.getElementById('calfeed-name')?.value?.trim() || 'AVLedger Roster',
                        include_off: Boolean(document.getElementById('calfeed-off')?.checked),
                        include_notes: Boolean(document.getElementById('calfeed-notes')?.checked),
                    }),
                });
                toast(enabled
                    ? L('Opzioni feed aggiornate (il link resta invariato)', 'Feed options saved (your URL stays the same)', 'Opciones guardadas (tu enlace no cambia)')
                    : L('Feed calendario live attivato!', 'Live calendar feed enabled!', '¡Feed calendario activado!'), 'ok');
                renderBody(res.feed);
            } catch (err) {
                toast(err.message, 'error');
            } finally {
                if (btn) btn.disabled = false;
            }
        });

        document.getElementById('calfeed-regen-btn')?.addEventListener('click', async (ev) => {
            const ok = confirm(L(
                'Rigenerare il link segreto? Il vecchio URL smetterà immediatamente di funzionare sui dispositivi già collegati.',
                'Rotate your secret calendar URL? The previous link will immediately stop working on already subscribed devices.',
                '¿Regenerar el enlace secreto? La URL anterior dejará de funcionar inmediatamente en los dispositivos conectados.'
            ));
            if (!ok) return;
            const btn = ev.currentTarget;
            if (btn) btn.disabled = true;
            try {
                const res = await apiFetch('/api/roster/feed-config', {
                    method: 'PUT',
                    body: JSON.stringify({
                        cal_name: document.getElementById('calfeed-name')?.value?.trim() || cfg.cal_name,
                        include_off: Boolean(document.getElementById('calfeed-off')?.checked),
                        include_notes: Boolean(document.getElementById('calfeed-notes')?.checked),
                        regenerate: true,
                    }),
                });
                toast(L('Nuovo link generato · vecchio link revocato', 'New link generated · previous link revoked', 'Nuevo enlace generado · anterior revocado'), 'warn');
                renderBody(res.feed);
            } catch (err) {
                toast(err.message, 'error');
            } finally {
                if (btn) btn.disabled = false;
            }
        });

        document.getElementById('calfeed-revoke-btn')?.addEventListener('click', async (ev) => {
            const ok = confirm(L(
                'Disattivare e revocare il feed calendario live? Potrai riattivarlo in qualsiasi momento generando un nuovo link.',
                'Disable and revoke your live calendar feed? You can re-enable it anytime with a fresh link.',
                '¿Desactivar y revocar el feed calendario en vivo? Podrás reactivarlo en cualquier momento con un enlace nuevo.'
            ));
            if (!ok) return;
            const btn = ev.currentTarget;
            if (btn) btn.disabled = true;
            try {
                const res = await apiFetch('/api/roster/feed-config', { method: 'DELETE' });
                toast(L('Feed calendario disattivato e revocato', 'Calendar feed disabled and revoked', 'Feed calendario desactivado y revocado'), 'warn');
                renderBody(res.feed);
            } catch (err) {
                toast(err.message, 'error');
            } finally {
                if (btn) btn.disabled = false;
            }
        });
    };

    try {
        const res = await apiFetch('/api/roster/feed-config');
        renderBody(res.feed, Boolean(res.demo_locked));
    } catch (err) {
        if (bodyEl) bodyEl.innerHTML = `<div class="error-msg">${esc(err.message)}</div>`;
    }
}
