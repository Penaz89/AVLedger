import { esc, toast } from '../api.js';
import { L } from '../i18n.js';

const state = {
    activeTab: 'mel', // 'mel' | 'dd'
    clockTimer: null,
    melCat: 'B',
    ddMode: 'STD', // 'STD' (60 days) | 'CUSTOM'
};

const MEL_DEFAULTS = { A: 1, B: 3, C: 10, D: 120 };
const DD_DEFAULT_DAYS = 60;

function pad2(n) {
    return String(n).padStart(2, '0');
}

function todayUTCISO() {
    const d = new Date();
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function nowUTCHM() {
    const d = new Date();
    return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

export function destroyMel() {
    if (state.clockTimer) {
        clearInterval(state.clockTimer);
        state.clockTimer = null;
    }
}

export function renderMel(root, _ctx, params = {}) {
    destroyMel();

    if (params && ['mel', 'dd'].includes(params.tab)) {
        state.activeTab = params.tab;
    }

    root.innerHTML = `
        <div class="header-bar">
            <div>
                <div class="header-title">MEL &amp; DD</div>
                <div class="header-sub">${L(
                    'CALCOLATORE SCADENZE MEL (CAT A/B/C/D) · DEFERRED DEFECTS (60G / CUSTOM) · UTC',
                    'MEL RECTIFICATION CALCULATOR (CAT A/B/C/D) · DEFERRED DEFECTS (60D / CUSTOM) · UTC',
                    'CALCULADORA DE VENCIMIENTOS MEL (CAT A/B/C/D) · DEFERRED DEFECTS (60D / CUSTOM) · UTC'
                )}</div>
            </div>
        </div>

        <div class="clock-strip">
            <div class="clock-card">
                <div>
                    <div class="readout-label">UTC / ZULU TIME</div>
                    <div class="clock-time text-label" id="clk-utc-time">--:--:-- Z</div>
                    <div class="clock-date" id="clk-utc-date">—</div>
                </div>
                <span class="badge">ZULU</span>
            </div>
            <div class="clock-card">
                <div>
                    <div class="readout-label">LOCAL TIME</div>
                    <div class="clock-time" id="clk-loc-time">--:--:--</div>
                    <div class="clock-date" id="clk-loc-date">—</div>
                </div>
                <span class="badge badge-dim">LOC</span>
            </div>
        </div>

        <div class="subtabs-bar" role="tablist">
            <button type="button" class="subtab-btn" data-mel-tab="mel">
                <span>◷ MEL (CAT A / B / C / D)</span>
            </button>
            <button type="button" class="subtab-btn" data-mel-tab="dd">
                <span>⚠ DD (${L('60 GIORNI / CUSTOM', '60 DAYS / CUSTOM', '60 DÍAS / CUSTOM')})</span>
            </button>
        </div>

        <!-- TAB 1: MEL CALCULATOR -->
        <div id="mel-pane-mel">
            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label">EASA MEL RECTIFICATION INTERVAL (ORO.MLR.105)</span>
                    <span class="dim-small">${L('ESCLUSO GIORNO DI SCOPERTA → 23:59 UTC', 'EXCL. DAY OF DISCOVERY → 23:59 UTC', 'EXCL. DÍA DE DESCUBRIMIENTO → 23:59 UTC')}</span>
                </div>

                <div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:12px;">
                    <button type="button" class="toggle-btn ${state.melCat === 'A' ? 'active' : ''}" data-color="warn" data-mel-cat="A">CAT A (CUSTOM)</button>
                    <button type="button" class="toggle-btn ${state.melCat === 'B' ? 'active' : ''}" data-color="warn" data-mel-cat="B">CAT B · 3 ${L('GIORNI', 'DAYS', 'DÍAS')}</button>
                    <button type="button" class="toggle-btn ${state.melCat === 'C' ? 'active' : ''}" data-color="warn" data-mel-cat="C">CAT C · 10 ${L('GIORNI', 'DAYS', 'DÍAS')}</button>
                    <button type="button" class="toggle-btn ${state.melCat === 'D' ? 'active' : ''}" data-color="warn" data-mel-cat="D">CAT D · 120 ${L('GIORNI', 'DAYS', 'DÍAS')}</button>
                </div>

                <div class="form-grid-3">
                    <div class="field-group">
                        <label class="field-label" for="mel-date">${L('DATA SCOPERTA (UTC)', 'DISCOVERY DATE (UTC)', 'FECHA DE DESCUBRIMIENTO (UTC)')}</label>
                        <input type="date" id="mel-date" class="field-input" value="${todayUTCISO()}">
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="mel-time">${L('ORA SCOPERTA (UTC)', 'DISCOVERY TIME (UTC)', 'HORA DE DESCUBRIMIENTO (UTC)')}</label>
                        <input type="time" id="mel-time" class="field-input" value="${nowUTCHM()}">
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="mel-days">${L('GIORNI CALENDARIO', 'CALENDAR DAYS', 'DÍAS NATURALES')}</label>
                        <input type="number" id="mel-days" class="field-input" min="1" step="1" value="${MEL_DEFAULTS[state.melCat] || 3}" ${state.melCat !== 'A' ? 'disabled' : ''}>
                    </div>
                </div>

                <div class="readout-box" id="mel-result-box">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                        <span class="readout-label">${L('SCADENZA RETTIFICA MEL (UTC)', 'MEL RECTIFICATION EXPIRY (UTC)', 'VENCIMIENTO RECTIFICACIÓN MEL (UTC)')}</span>
                        <button type="button" class="btn-ghost btn-sm" id="mel-copy-btn">${L('COPIA', 'COPY', 'COPIAR')}</button>
                    </div>
                    <div class="readout-big" id="mel-exp-utc">—</div>
                    <div class="readout-sub" id="mel-exp-sub">—</div>
                </div>

                <div class="disclaimer-note">
                    ${L(
                        "NOTA: Calcolo secondo regola standard (giorni solari consecutivi a partire dalle 00:00 UTC del giorno successivo alla scoperta, fino alle 23:59 UTC). Verificare sempre la MEL approvata dell'operatore per eventuali restrizioni specifiche (FH / FC / Cat A).",
                        "NOTE: Calculated per standard rules (consecutive calendar days starting at 00:00 UTC on the day following discovery until 23:59 UTC). Always verify against the operator's approved MEL for specific limits (FH / FC / Cat A).",
                        "NOTA: Calculado según la regla estándar (días naturales consecutivos desde las 00:00 UTC del día siguiente al descubrimiento hasta las 23:59 UTC). Verifica siempre la MEL aprobada del operador para límites específicos (FH / FC / Cat A)."
                    )}
                </div>
            </div>
        </div>

        <!-- TAB 2: DD (DEFERRED DEFECTS — 60 DAYS / CUSTOM) -->
        <div id="mel-pane-dd" class="hidden">
            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label">${L('SCADENZA DEFERRED DEFECT (DD)', 'DEFERRED DEFECT (DD) EXPIRY', 'VENCIMIENTO DEFERRED DEFECT (DD)')}</span>
                    <span class="dim-small">${L('STANDARD 60 GIORNI · O CUSTOM', 'STANDARD 60 DAYS · OR CUSTOM', 'ESTÁNDAR 60 DÍAS · O CUSTOM')}</span>
                </div>

                <div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:12px;">
                    <button type="button" class="toggle-btn ${state.ddMode === 'STD' ? 'active' : ''}" data-color="warn" data-dd-mode="STD">
                        DD STANDARD · 60 ${L('GIORNI', 'DAYS', 'DÍAS')}
                    </button>
                    <button type="button" class="toggle-btn ${state.ddMode === 'CUSTOM' ? 'active' : ''}" data-color="warn" data-dd-mode="CUSTOM">
                        DD CUSTOM (${L('GIORNI', 'DAYS', 'DÍAS')})
                    </button>
                </div>

                <div class="form-grid-2">
                    <div class="field-group">
                        <label class="field-label" for="dd-date">${L('DATA RIFERIMENTO / APERTURA (UTC)', 'REFERENCE / OPENING DATE (UTC)', 'FECHA DE REFERENCIA / APERTURA (UTC)')}</label>
                        <input type="date" id="dd-date" class="field-input" value="${todayUTCISO()}">
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="dd-days">${L('GIORNI DI VALIDITÀ', 'VALIDITY (DAYS)', 'VALIDEZ (DÍAS)')}</label>
                        <input type="number" id="dd-days" class="field-input" min="1" step="1" value="${DD_DEFAULT_DAYS}" ${state.ddMode !== 'CUSTOM' ? 'disabled' : ''}>
                    </div>
                </div>

                <div class="readout-box" id="dd-result-box">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                        <span class="readout-label">${L('DATA DI SCADENZA DD (UTC)', 'DD EXPIRY DATE (UTC)', 'FECHA DE VENCIMIENTO DD (UTC)')}</span>
                        <button type="button" class="btn-ghost btn-sm" id="dd-copy-btn">${L('COPIA', 'COPY', 'COPIAR')}</button>
                    </div>
                    <div class="readout-big" id="dd-exp-utc">—</div>
                    <div class="readout-sub" id="dd-exp-sub">—</div>
                </div>

                <div class="disclaimer-note">
                    ${L(
                        'NOTA: La scadenza standard è calcolata a 60 giorni solari dalla data odierna/di apertura (fino alle 23:59 UTC). Seleziona "DD CUSTOM" per inserire un intervallo personalizzato in giorni.',
                        'NOTE: Standard expiry is calculated at 60 calendar days from today/opening date (until 23:59 UTC). Select "DD CUSTOM" to enter a custom interval in days.',
                        'NOTA: El vencimiento estándar se calcula a 60 días naturales desde hoy/fecha de apertura (hasta las 23:59 UTC). Selecciona "DD CUSTOM" para introducir un intervalo personalizado en días.'
                    )}
                </div>
            </div>
        </div>
    `;

    bindTabEvents();
    bindMelEvents();
    bindDDEvents();
    applyActiveTab();
    startClock();
}

function applyActiveTab() {
    document.querySelectorAll('[data-mel-tab]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.melTab === state.activeTab);
    });
    document.getElementById('mel-pane-mel')?.classList.toggle('hidden', state.activeTab !== 'mel');
    document.getElementById('mel-pane-dd')?.classList.toggle('hidden', state.activeTab !== 'dd');
}

function bindTabEvents() {
    document.querySelectorAll('[data-mel-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.activeTab = btn.dataset.melTab;
            applyActiveTab();
        });
    });
}

function computeReadout(rawDate, days, labelPrefix, boxEl, bigEl, subEl) {
    if (!rawDate) {
        bigEl.textContent = '—';
        subEl.innerHTML = '—';
        return '';
    }
    const [y, m, d] = rawDate.split('-').map(Number);
    const expiryMs = Date.UTC(y, m - 1, d + days, 23, 59, 59);
    const exp = new Date(expiryMs);

    const expUtcStr = `${pad2(exp.getUTCDate())}/${pad2(exp.getUTCMonth() + 1)}/${exp.getUTCFullYear()} · 23:59 UTC`;
    const expLocStr = `${pad2(exp.getDate())}/${pad2(exp.getMonth() + 1)}/${exp.getFullYear()} · ${pad2(exp.getHours())}:${pad2(exp.getMinutes())} LOC`;

    const diffMs = expiryMs - Date.now();
    let remText;
    if (diffMs <= 0) {
        boxEl.className = 'readout-box crit';
        bigEl.style.color = 'var(--crit)';
        const overH = Math.floor(Math.abs(diffMs) / 3600000);
        remText = `<strong class="text-crit">${L(`SCADUTA DA ${overH} ORE`, `EXPIRED ${overH} HOURS AGO`, `VENCIDO HACE ${overH} HORAS`)}</strong>`;
    } else {
        const totalMin = Math.floor(diffMs / 60000);
        const remD = Math.floor(totalMin / 1440);
        const remH = Math.floor((totalMin % 1440) / 60);
        const remM = totalMin % 60;
        const isUrgent = remD < 1;
        boxEl.className = isUrgent ? 'readout-box' : 'readout-box ok';
        bigEl.style.color = isUrgent ? 'var(--warn)' : 'var(--ok)';
        remText = `${L('Tempo rimanente', 'Time remaining', 'Tiempo restante')}: <strong class="${isUrgent ? 'text-warn' : 'text-ok'}">${remD}${L('g', 'd', 'd')} ${remH}h ${remM}m</strong>`;
    }

    const dayLbl = L(days === 1 ? 'giorno solare' : 'giorni solari', days === 1 ? 'calendar day' : 'calendar days', days === 1 ? 'día natural' : 'días naturales');
    bigEl.textContent = expUtcStr;
    subEl.innerHTML = `
        <div>${esc(labelPrefix)} (${days} ${dayLbl}) · ${L('Locale', 'Local', 'Local')}: <strong>${expLocStr}</strong></div>
        <div>${remText}</div>
    `;
    return `${labelPrefix} (${days}d) DUE: ${expUtcStr}`;
}

function bindMelEvents() {
    const daysInput = document.getElementById('mel-days');
    let lastCopy = '';

    const calcMel = () => {
        const rawDate = document.getElementById('mel-date').value;
        const days = Math.max(1, parseInt(daysInput.value, 10) || 1);
        lastCopy = computeReadout(
            rawDate,
            days,
            `MEL CAT ${state.melCat}`,
            document.getElementById('mel-result-box'),
            document.getElementById('mel-exp-utc'),
            document.getElementById('mel-exp-sub'),
        );
    };

    document.querySelectorAll('[data-mel-cat]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.melCat = btn.dataset.melCat;
            document.querySelectorAll('[data-mel-cat]').forEach(b => b.classList.toggle('active', b === btn));
            daysInput.value = MEL_DEFAULTS[state.melCat] || 1;
            daysInput.disabled = state.melCat !== 'A';
            if (state.melCat === 'A') daysInput.focus();
            calcMel();
        });
    });

    ['mel-date', 'mel-time', 'mel-days'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', calcMel);
    });

    document.getElementById('mel-copy-btn')?.addEventListener('click', async () => {
        if (!lastCopy) return;
        try {
            await navigator.clipboard.writeText(lastCopy);
            toast(L('Scadenza MEL copiata', 'MEL expiry copied', 'Vencimiento MEL copiado'), 'ok');
        } catch {
            toast(lastCopy, 'ok');
        }
    });

    calcMel();
}

function bindDDEvents() {
    const daysInput = document.getElementById('dd-days');
    let lastCopy = '';

    const calcDD = () => {
        const rawDate = document.getElementById('dd-date').value;
        const days = Math.max(1, parseInt(daysInput.value, 10) || 1);
        const prefix = state.ddMode === 'STD' ? 'DD STD' : 'DD CUSTOM';
        lastCopy = computeReadout(
            rawDate,
            days,
            prefix,
            document.getElementById('dd-result-box'),
            document.getElementById('dd-exp-utc'),
            document.getElementById('dd-exp-sub'),
        );
    };

    document.querySelectorAll('[data-dd-mode]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.ddMode = btn.dataset.ddMode;
            document.querySelectorAll('[data-dd-mode]').forEach(b => b.classList.toggle('active', b === btn));
            if (state.ddMode === 'STD') {
                daysInput.value = DD_DEFAULT_DAYS;
                daysInput.disabled = true;
            } else {
                daysInput.disabled = false;
                daysInput.focus();
                daysInput.select();
            }
            calcDD();
        });
    });

    ['dd-date', 'dd-days'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', calcDD);
    });

    document.getElementById('dd-copy-btn')?.addEventListener('click', async () => {
        if (!lastCopy) return;
        try {
            await navigator.clipboard.writeText(lastCopy);
            toast(L('Scadenza DD copiata', 'DD expiry copied', 'Vencimiento DD copiado'), 'ok');
        } catch {
            toast(lastCopy, 'ok');
        }
    });

    calcDD();
}

function startClock() {
    const tick = () => {
        const now = new Date();
        const utcTime = `${pad2(now.getUTCHours())}:${pad2(now.getUTCMinutes())}:${pad2(now.getUTCSeconds())} Z`;
        const utcDate = `${pad2(now.getUTCDate())}/${pad2(now.getUTCMonth() + 1)}/${now.getUTCFullYear()} UTC`;
        const locTime = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
        const locDate = `${pad2(now.getDate())}/${pad2(now.getMonth() + 1)}/${now.getFullYear()} LOC`;

        const uT = document.getElementById('clk-utc-time');
        if (uT) uT.textContent = utcTime;
        const uD = document.getElementById('clk-utc-date');
        if (uD) uD.textContent = utcDate;
        const lT = document.getElementById('clk-loc-time');
        if (lT) lT.textContent = locTime;
        const lD = document.getElementById('clk-loc-date');
        if (lD) lD.textContent = locDate;
    };
    tick();
    state.clockTimer = setInterval(tick, 1000);
}
