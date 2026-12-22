import { apiFetch, downloadFile, esc, formatDateIT, formatHours, todayISO, toast, openModal, closeModal } from '../api.js';
import { ATA_CHAPTERS, COMMON_AIRCRAFT, EASA_CATEGORIES, JOB_TYPES, TASK_TYPES, PRIVILEGES, lookupATA } from '../ata.js';
import { t, L, getLang } from '../i18n.js';
import { openPdfViewer } from '../pdf_viewer.js?v=__APP_VERSION__';

const LB_PAGE_SIZE_KEY = 'avledger_lb_page_size';

function loadSavedPageSize() {
    try {
        const raw = localStorage.getItem(LB_PAGE_SIZE_KEY);
        if (raw === 'all' || raw === '25' || raw === '50' || raw === '100') return raw;
    } catch {
        // ignore storage errors
    }
    return '25';
}

function savePageSize(val) {
    try {
        localStorage.setItem(LB_PAGE_SIZE_KEY, val);
    } catch {
        // ignore storage errors
    }
}

const state = {
    activeTab: 'entries', // 'entries' | 'summary' | 'ata' | 'aircraft' | 'assessors'
    ataQuery: '',
    ataOnlyCovered: false,
    aircraft: [],
    editingAircraftId: null,
    assessors: [],
    editingAssessorId: null,
    rawEntries: [],
    entries: [],
    page: 1,
    pageSize: loadSavedPageSize(), // '25' | '50' | '100' | 'all'
    lastFilterQS: '',
    stats: null,
    summary: null,
    summaryFilters: {
        aircraft: 'ALL',
        category: 'ALL',
        from: '',
        to: '',
        preset: 'all',
        purpose: 'General Maintenance Experience Summary',
        lang: 'en',
    },
    selected: new Set(),
    filters: {
        q: '',
        category: 'ALL',
        job_type: 'ALL',
        ata: 'ALL',
        from: '',
        to: '',
        sort: 'date_desc',
        missing: 'NONE', // 'NONE' | 'ANY' | 'verified' | 'wo' | 'ata' | 'duration'
    },
    searchTimer: null,
};

let currentRoot = null;
let currentCtx = null;

export async function renderLogbook(root, ctx, params = {}) {
    currentRoot = root;
    currentCtx = ctx;

    if (['summary', 'ata', 'entries', 'aircraft', 'assessors'].includes(params.tab)) {
        state.activeTab = params.tab;
    } else if (params.ata || params.action || params.editId) {
        state.activeTab = 'entries';
    }

    if (params.ata) {
        state.filters.ata = params.ata;
    }
    if (params.q !== undefined) {
        state.filters.q = String(params.q);
    }

    renderShell(root);
    applyActiveTab();
    await refreshAll();

    if (params.action === 'new') {
        openEntryModal(null, 'new');
    } else if (params.prefill) {
        openEntryModal(params.prefill, 'prefill');
    } else if (params.action === 'pdf') {
        openExportPDFModal();
    } else if (params.editId) {
        const found = state.entries.find(e => e.id === params.editId);
        if (found) openEntryModal(found, 'edit');
    }
}

export async function triggerQuickNewTask(ctx) {
    currentCtx = ctx;
    const tasks = [];
    if (state.aircraft.length === 0) tasks.push(fetchAircraft());
    if (state.assessors.length === 0) tasks.push(fetchAssessors());
    if (tasks.length) await Promise.all(tasks);
    openEntryModal(null, 'new');
}

function buildFilterQueryString(extra = {}) {
    const p = new URLSearchParams();
    if (state.filters.q) p.set('q', state.filters.q);
    if (state.filters.category && state.filters.category !== 'ALL') p.set('category', state.filters.category);
    if (state.filters.job_type && state.filters.job_type !== 'ALL') p.set('job_type', state.filters.job_type);
    if (state.filters.ata && state.filters.ata !== 'ALL') p.set('ata', state.filters.ata);
    if (state.filters.from) p.set('from', state.filters.from);
    if (state.filters.to) p.set('to', state.filters.to);
    if (state.filters.sort) p.set('sort', state.filters.sort);
    for (const [k, v] of Object.entries(extra)) {
        if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
    }
    return p.toString();
}

function renderShell(root) {
    root.innerHTML = `
        <div class="header-bar">
            <div>
                <div class="header-title">${esc(t('lb_title'))}</div>
                <div class="header-sub">${esc(t('lb_sub'))}</div>
            </div>
            <div class="header-actions">
                <button type="button" class="btn-primary" id="lb-btn-new">${esc(t('lb_new_task'))}</button>
                <button type="button" class="btn-amber" id="lb-btn-pdf">${esc(t('lb_export_pdf'))}</button>
                <button type="button" class="btn-ghost" id="lb-btn-csv" title="${L('Esporta CSV', 'Export CSV', 'Exportar CSV')}">${esc(t('lb_export_csv'))}</button>
                <button type="button" class="btn-ghost" id="lb-btn-import-csv" title="${L('Importa da AMOS / CSV', 'Import from AMOS / CSV', 'Importar desde AMOS / CSV')}">${esc(t('lb_import_csv'))}</button>
            </div>
        </div>

        <!-- Integrated Sub-Navigation Tabs -->
        <div class="subtabs-bar" role="tablist">
            <button type="button" class="subtab-btn" data-lb-tab="entries" role="tab">
                <span>▤ ${esc(t('lb_tab_entries'))}</span>
                <span class="subtab-count" id="lb-tab-entries-count">0</span>
            </button>
            <button type="button" class="subtab-btn" data-lb-tab="summary" role="tab">
                <span>◫ ${L('RIEPILOGO PART-66', 'PART-66 SUMMARY', 'RESUMEN PART-66')}</span>
            </button>
            <button type="button" class="subtab-btn" data-lb-tab="ata" role="tab">
                <span>⊞ ${esc(t('lb_tab_ata'))}</span>
                <span class="subtab-count" id="lb-tab-ata-count">0/${ATA_CHAPTERS.length}</span>
            </button>
            <button type="button" class="subtab-btn" data-lb-tab="aircraft" role="tab">
                <span>✈ ${esc(t('lb_tab_aircraft'))}</span>
                <span class="subtab-count" id="lb-tab-aircraft-count">0</span>
            </button>
            <button type="button" class="subtab-btn" data-lb-tab="assessors" role="tab">
                <span>✓ ${esc(t('lb_tab_assessors'))}</span>
                <span class="subtab-count" id="lb-tab-assessors-count">0</span>
            </button>
        </div>

        <!-- Tab 1: Task Register -->
        <div id="lb-pane-entries">
            <div id="lb-kpis" class="kpi-grid"></div>
            <div id="lb-telemetry" class="telemetry-grid"></div>

            <!-- Filters -->
            <div class="panel filters-panel">
                <div class="filters-row">
                    <div class="filter-search-wrap">
                        <label class="field-label" for="lb-search">${L('CERCA', 'SEARCH', 'BUSCAR')}</label>
                        <input type="text" id="lb-search" class="field-input" value="${esc(state.filters.q)}" placeholder="${esc(t('lb_search_ph'))}">
                    </div>
                    <div class="filter-date-wrap">
                        <label class="field-label" for="lb-from">${esc(t('lb_from'))}</label>
                        <input type="date" id="lb-from" class="field-input" value="${esc(state.filters.from)}">
                    </div>
                    <div class="filter-date-wrap">
                        <label class="field-label" for="lb-to">${esc(t('lb_to'))}</label>
                        <input type="date" id="lb-to" class="field-input" value="${esc(state.filters.to)}">
                    </div>
                    <div class="filter-sort-wrap">
                        <label class="field-label" for="lb-sort">${esc(t('lb_sort'))}</label>
                        <select id="lb-sort" class="field-select">
                            <option value="date_desc" ${state.filters.sort === 'date_desc' ? 'selected' : ''}>${esc(t('lb_sort_newest'))}</option>
                            <option value="date_asc" ${state.filters.sort === 'date_asc' ? 'selected' : ''}>${esc(t('lb_sort_oldest'))}</option>
                            <option value="ata_asc" ${state.filters.sort === 'ata_asc' ? 'selected' : ''}>${esc(t('lb_sort_ata'))}</option>
                            <option value="duration_desc" ${state.filters.sort === 'duration_desc' ? 'selected' : ''}>${esc(t('lb_sort_dur'))}</option>
                        </select>
                    </div>
                </div>
                <div class="filter-pills-row" id="lb-pills"></div>
            </div>

            <div id="lb-selection-bar"></div>
            <div class="filter-status-bar" id="lb-status-bar"></div>
            <div id="lb-list-container"></div>
        </div>

        <!-- Tab 1B: Personal Part-66 Experience Summary & PDF Cover Sheet -->
        <div id="lb-pane-summary" class="hidden">
            <div class="panel filters-panel">
                <div class="panel-header" style="margin-bottom:10px;">
                    <span class="panel-label text-label">${L('RIEPILOGO ESPERIENZA PART-66', 'PART-66 EXPERIENCE SUMMARY', 'RESUMEN DE EXPERIENCIA PART-66')}</span>
                    <span class="dim-small">${L('FILTRA PER AEROMOBILE & PERIODO · COPERTINA PERSONALE PDF', 'FILTER BY AIRCRAFT & PERIOD · PERSONAL PDF COVER SHEET', 'FILTRA POR AERONAVE Y PERIODO · PORTADA PERSONAL PDF')}</span>
                </div>

                <div class="sum-filters-grid">
                    <div class="field-group">
                        <label class="field-label" for="sum-aircraft">${L('AEROMOBILE / MOTORE', 'AIRCRAFT / ENGINE', 'AERONAVE / MOTOR')}</label>
                        <select id="sum-aircraft" class="field-select">
                            <option value="ALL">${L('Tutti gli aeromobili', 'All Aircraft Types', 'Todas las aeronaves')}</option>
                        </select>
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="sum-category">${L('CATEGORIA', 'CATEGORY', 'CATEGORÍA')}</label>
                        <select id="sum-category" class="field-select">
                            <option value="ALL">${L('Tutte', 'All', 'Todas')}</option>
                        </select>
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="sum-from">${esc(t('lb_from'))}</label>
                        <input type="date" id="sum-from" class="field-input" value="${esc(state.summaryFilters.from)}">
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="sum-to">${esc(t('lb_to'))}</label>
                        <input type="date" id="sum-to" class="field-input" value="${esc(state.summaryFilters.to)}">
                    </div>
                </div>

                <div class="filter-pills-row" style="margin-top:9px;" id="sum-presets">
                    <span class="dim-small" style="align-self:center; margin-right:4px;">${L('PERIODO:', 'PERIOD:', 'PERIODO:')}</span>
                    <button type="button" class="toggle-btn ${state.summaryFilters.preset === 'all' ? 'active' : ''}" data-sum-preset="all">${L('TUTTO LO STORICO', 'ALL TIME', 'TODO EL HISTORIAL')}</button>
                    <button type="button" class="toggle-btn ${state.summaryFilters.preset === '24m' ? 'active' : ''}" data-color="ok" data-sum-preset="24m">${L('ULTIMI 24 MESI (6/24M)', 'LAST 24 MONTHS (6/24M)', 'ÚLTIMOS 24 MESES (6/24M)')}</button>
                    <button type="button" class="toggle-btn ${state.summaryFilters.preset === '12m' ? 'active' : ''}" data-sum-preset="12m">${L('ULTIMI 12 MESI', 'LAST 12 MONTHS', 'ÚLTIMOS 12 MESES')}</button>
                    <button type="button" class="toggle-btn ${state.summaryFilters.preset === 'ytd' ? 'active' : ''}" data-sum-preset="ytd">${L('ANNO CORRENTE', 'THIS YEAR', 'ESTE AÑO')}</button>
                </div>

                <div class="sum-export-bar">
                    <div class="sum-export-opts">
                        <div class="field-group" style="min-width:190px; flex:1 1 210px;">
                            <label class="field-label" for="sum-purpose">${L('STILE COPERTINA PERSONALE PDF', 'PERSONAL COVER SHEET LAYOUT', 'DISEÑO PORTADA PERSONAL PDF')}</label>
                            <select id="sum-purpose" class="field-select">
                                <option value="General Maintenance Experience Summary" ${state.summaryFilters.purpose === 'General Maintenance Experience Summary' ? 'selected' : ''}>${L('Riepilogo Generale Esperienza', 'General Experience Summary', 'Resumen General de Experiencia')}</option>
                                <option value="24-Month Experience Continuity (6-in-24M)" ${state.summaryFilters.purpose === '24-Month Experience Continuity (6-in-24M)' ? 'selected' : ''}>${L('Riepilogo Continuità 24 Mesi (6-in-24M)', '24-Month Continuity Summary (6-in-24M)', 'Resumen de Continuidad 24 Meses (6-en-24M)')}</option>
                                <option value="Aircraft Type & ATA Breakdown" ${state.summaryFilters.purpose === 'Aircraft Type & ATA Breakdown' ? 'selected' : ''}>${L('Riepilogo Tecnico Aeromobile & ATA', 'Aircraft Type & ATA Breakdown', 'Resumen Técnico Aeronave y ATA')}</option>
                            </select>
                        </div>
                        <div class="field-group" style="width:140px; flex-shrink:0;">
                            <label class="field-label" for="sum-pdf-lang">${L('LINGUA PDF', 'PDF LANGUAGE', 'IDIOMA PDF')}</label>
                            <select id="sum-pdf-lang" class="field-select">
                                <option value="en" ${state.summaryFilters.lang === 'en' ? 'selected' : ''}>English</option>
                                <option value="it" ${state.summaryFilters.lang === 'it' ? 'selected' : ''}>Italiano</option>
                                <option value="es" ${state.summaryFilters.lang === 'es' ? 'selected' : ''}>Español</option>
                            </select>
                        </div>
                    </div>
                    <div class="sum-export-btns">
                        <button type="button" class="btn-ghost" id="sum-btn-preview">👁 ${L('ANTEPRIMA COPERTINA', 'PREVIEW COVER', 'VISTA PREVIA')}</button>
                        <button type="button" class="btn-primary" id="sum-btn-pdf">↓ ${L('COPERTINA PDF', 'COVER SHEET PDF', 'PORTADA PDF')}</button>
                        <button type="button" class="btn-amber" id="sum-btn-package">↓ ${L('COPERTINA + LOGBOOK PDF', 'COVER + LOGBOOK PDF', 'PORTADA + LOGBOOK PDF')}</button>
                    </div>
                </div>
                <label class="check-row" style="margin-top:8px;">
                    <input type="checkbox" id="sum-hide-stamp" ${loadHideStampPref() ? 'checked' : ''}>
                    <span>${L('Escludi colonna STAMP / SIGNATURE dal Logbook PDF (uso personale)', 'Exclude STAMP / SIGNATURE column from Logbook PDF (personal log)', 'Excluir columna STAMP / SIGNATURE del Logbook PDF (uso personal)')}</span>
                </label>
                <div id="sum-template-hint" class="sum-template-hint"></div>
                <div id="sum-precheck" style="margin-top:10px;"></div>
            </div>

            <div id="sum-kpis" class="sum-kpi-grid"></div>
            <div id="sum-charts" class="sum-charts-grid"></div>
            <div id="sum-ata-matrix" class="panel" style="margin-top:12px;"></div>
        </div>

        <!-- Tab 2: Integrated ATA 100 Quick Ref -->
        <div id="lb-pane-ata" class="hidden">
            <div class="panel">
                <div class="filters-row">
                    <div class="filter-search-wrap">
                        <label class="field-label" for="lb-ata-search">${L('CERCA CAPITOLO ATA', 'SEARCH ATA CHAPTER', 'BUSCAR CAPÍTULO ATA')}</label>
                        <input type="text" id="lb-ata-search" class="field-input" value="${esc(state.ataQuery)}" placeholder="${esc(t('ata_search_ph'))}">
                    </div>
                    <div>
                        <button type="button" class="toggle-btn ${state.ataOnlyCovered ? 'active' : ''}" data-color="ok" id="lb-ata-toggle-cov">${esc(t('ata_only_covered'))}</button>
                    </div>
                </div>
            </div>
            <div id="lb-ata-grid" class="ata-ref-grid"></div>
        </div>

        <!-- Tab 3: Saved Aircraft & Engines Fleet -->
        <div id="lb-pane-aircraft" class="hidden">
            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label" id="fleet-form-title">${L('AGGIUNGI AEROMOBILE & MOTORIZZAZIONE', 'ADD AIRCRAFT & ENGINE TYPE', 'AÑADIR AERONAVE Y TIPO DE MOTOR')}</span>
                    <span class="dim-small">${L('DISPONIBILI NEL MENU A TENDINA LOGBOOK', 'AVAILABLE IN LOGBOOK DROPDOWN', 'DISPONIBLES EN EL DESPLEGABLE DEL LOGBOOK')}</span>
                </div>
                <form id="fleet-form">
                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="fl-model">${L('AEROMOBILE *', 'AIRCRAFT *', 'AERONAVE *')}</label>
                            <input type="text" id="fl-model" class="field-input" required placeholder="${L('es.', 'e.g.', 'ej.')} Airbus A320-200">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="fl-engine">${L('MOTORIZZAZIONE', 'ENGINE TYPE', 'TIPO DE MOTOR')}</label>
                            <input type="text" id="fl-engine" class="field-input" placeholder="${L('es.', 'e.g.', 'ej.')} CFM56-5B">
                        </div>
                    </div>
                    <div class="fleet-preview">
                        <div>
                            <span class="dim">${L('FORMATO LOGBOOK / PDF:', 'LOGBOOK / PDF FORMAT:', 'FORMATO LOGBOOK / PDF:')} </span>
                            <strong class="text-label" id="fl-preview-text">Airbus A320-200 (CFM56-5B)</strong>
                        </div>
                        <div style="display:flex; gap:6px;">
                            <button type="button" class="btn-ghost btn-sm hidden" id="fl-cancel-edit">${esc(t('btn_cancel'))}</button>
                            <button type="submit" class="btn-primary btn-sm" id="fl-submit-btn">${L('+ SALVA AEROMOBILE', '+ SAVE AIRCRAFT', '+ GUARDAR AERONAVE')}</button>
                        </div>
                    </div>
                    <div id="fl-error" class="error-msg"></div>
                </form>
            </div>
            <div id="lb-fleet-grid" class="fleet-grid"></div>
        </div>

        <!-- Tab 4: Saved Assessors / Certifying Staff -->
        <div id="lb-pane-assessors" class="hidden">
            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label" id="assessor-form-title">${L('AGGIUNGI ASSESSOR (VERIFIED BY)', 'ADD ASSESSOR (VERIFIED BY)', 'AÑADIR ASSESSOR (VERIFIED BY)')}</span>
                    <span class="dim-small">${L('DISPONIBILI NEL MENU A TENDINA LOGBOOK', 'AVAILABLE IN LOGBOOK DROPDOWN', 'DISPONIBLES EN EL DESPLEGABLE DEL LOGBOOK')}</span>
                </div>
                <form id="assessor-form">
                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="as-name">${L('NOME E COGNOME *', 'FULL NAME *', 'NOMBRE Y APELLIDOS *')}</label>
                            <input type="text" id="as-name" class="field-input" required placeholder="${L('es.', 'e.g.', 'ej.')} Mario Rossi">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="as-auth">AUTH / AML NUMBER</label>
                            <input type="text" id="as-auth" class="field-input" placeholder="${L('es.', 'e.g.', 'ej.')} IT.145.XXX.XX">
                        </div>
                    </div>
                    <div class="fleet-preview">
                        <div>
                            <span class="dim">${L('FORMATO LOGBOOK / PDF:', 'LOGBOOK / PDF FORMAT:', 'FORMATO LOGBOOK / PDF:')} </span>
                            <strong class="dim" id="as-preview-text">Mario Rossi - IT.145.XXX.XX</strong>
                        </div>
                        <div style="display:flex; gap:6px;">
                            <button type="button" class="btn-ghost btn-sm hidden" id="as-cancel-edit">${esc(t('btn_cancel'))}</button>
                            <button type="submit" class="btn-primary btn-sm" id="as-submit-btn">${L('+ SALVA ASSESSOR', '+ SAVE ASSESSOR', '+ GUARDAR ASSESSOR')}</button>
                        </div>
                    </div>
                    <div id="as-error" class="error-msg"></div>
                </form>
            </div>
            <div id="lb-assessors-grid" class="fleet-grid"></div>
        </div>
    `;

    root.querySelectorAll('[data-lb-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.activeTab = btn.dataset.lbTab;
            applyActiveTab();
            if (state.activeTab === 'summary') fetchSummary();
            if (state.activeTab === 'ata') renderATARefGrid();
            if (state.activeTab === 'aircraft') renderFleetGrid();
            if (state.activeTab === 'assessors') renderAssessorsGrid();
        });
    });

    bindSummaryControls();

    document.getElementById('lb-btn-new').addEventListener('click', () => openEntryModal(null, 'new'));
    document.getElementById('lb-btn-pdf').addEventListener('click', () => openExportPDFModal());
    document.getElementById('lb-btn-csv').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const qs = buildFilterQueryString();
        if (btn) btn.disabled = true;
        try {
            await downloadFile(`/api/logbook/export/csv?${qs}`, 'AVLedger_Logbook.csv');
            toast(L('CSV esportato', 'CSV exported', 'CSV exportado'), 'ok');
        } catch (err) {
            toast(err.message || L('Errore export CSV', 'CSV export failed', 'Error al exportar CSV'), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });
    document.getElementById('lb-btn-import-csv').addEventListener('click', () => openImportCSVModal());

    const searchInput = document.getElementById('lb-search');
    searchInput.addEventListener('input', () => {
        clearTimeout(state.searchTimer);
        state.searchTimer = setTimeout(() => {
            state.filters.q = searchInput.value.trim();
            fetchEntries();
        }, 200);
    });

    document.getElementById('lb-from').addEventListener('change', (e) => {
        state.filters.from = e.target.value;
        fetchEntries();
    });
    document.getElementById('lb-to').addEventListener('change', (e) => {
        state.filters.to = e.target.value;
        fetchEntries();
    });
    document.getElementById('lb-sort').addEventListener('change', (e) => {
        state.filters.sort = e.target.value;
        fetchEntries();
    });

    document.getElementById('lb-ata-search').addEventListener('input', (e) => {
        state.ataQuery = e.target.value.trim();
        renderATARefGrid();
    });
    document.getElementById('lb-ata-toggle-cov').addEventListener('click', (e) => {
        state.ataOnlyCovered = !state.ataOnlyCovered;
        e.currentTarget.classList.toggle('active', state.ataOnlyCovered);
        renderATARefGrid();
    });

    // Fleet form preview & submit
    const updateFleetPreview = () => {
        const m = document.getElementById('fl-model').value.trim();
        const eng = document.getElementById('fl-engine').value.trim();
        const previewEl = document.getElementById('fl-preview-text');
        if (!m) {
            previewEl.textContent = 'Airbus A320-200 (CFM56-5B)';
            previewEl.classList.add('dim');
            previewEl.classList.remove('text-label');
        } else {
            previewEl.textContent = eng ? `${m} (${eng})` : m;
            previewEl.classList.remove('dim');
            previewEl.classList.add('text-label');
        }
    };
    document.getElementById('fl-model').addEventListener('input', updateFleetPreview);
    document.getElementById('fl-engine').addEventListener('input', updateFleetPreview);

    document.getElementById('fl-cancel-edit').addEventListener('click', () => {
        resetFleetForm();
    });

    document.getElementById('fleet-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const errEl = document.getElementById('fl-error');
        errEl.textContent = '';

        const payload = {
            aircraft_model: document.getElementById('fl-model').value.trim(),
            engine_type: document.getElementById('fl-engine').value.trim(),
        };

        try {
            if (state.editingAircraftId) {
                await apiFetch(`/api/logbook/aircraft/${state.editingAircraftId}`, {
                    method: 'PUT',
                    body: JSON.stringify(payload),
                });
                toast(L('Aeromobile aggiornato', 'Aircraft updated', 'Aeronave actualizada'), 'ok');
            } else {
                await apiFetch('/api/logbook/aircraft', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                });
                toast(L('Aeromobile salvato nella flotta', 'Aircraft saved to fleet', 'Aeronave guardada en la flota'), 'ok');
            }
            resetFleetForm();
            await fetchAircraft();
            await fetchEntries();
            await fetchStats();
        } catch (err) {
            errEl.textContent = err.message;
        }
    });

    // Assessors form preview & submit
    const updateAssessorPreview = () => {
        const name = document.getElementById('as-name').value.trim();
        const authNum = document.getElementById('as-auth').value.trim();
        const previewEl = document.getElementById('as-preview-text');
        if (!name) {
            previewEl.textContent = 'Mario Rossi - IT.145.XXX.XX';
            previewEl.classList.add('dim');
            previewEl.classList.remove('text-label');
        } else {
            previewEl.textContent = authNum ? `${name} - ${authNum}` : name;
            previewEl.classList.remove('dim');
            previewEl.classList.add('text-label');
        }
    };
    document.getElementById('as-name').addEventListener('input', updateAssessorPreview);
    document.getElementById('as-auth').addEventListener('input', updateAssessorPreview);

    document.getElementById('as-cancel-edit').addEventListener('click', () => {
        resetAssessorForm();
    });

    document.getElementById('assessor-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const errEl = document.getElementById('as-error');
        errEl.textContent = '';

        const payload = {
            full_name: document.getElementById('as-name').value.trim(),
            auth_number: document.getElementById('as-auth').value.trim(),
        };

        try {
            if (state.editingAssessorId) {
                await apiFetch(`/api/logbook/assessors/${state.editingAssessorId}`, {
                    method: 'PUT',
                    body: JSON.stringify(payload),
                });
                toast(L('Assessor aggiornato', 'Assessor updated', 'Assessor actualizado'), 'ok');
            } else {
                await apiFetch('/api/logbook/assessors', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                });
                toast(L('Assessor salvato', 'Assessor saved', 'Assessor guardado'), 'ok');
            }
            resetAssessorForm();
            await fetchAssessors();
        } catch (err) {
            errEl.textContent = err.message;
        }
    });
}

function resetAssessorForm() {
    state.editingAssessorId = null;
    const form = document.getElementById('assessor-form');
    if (form) form.reset();
    const title = document.getElementById('assessor-form-title');
    if (title) title.textContent = L('AGGIUNGI ASSESSOR (VERIFIED BY)', 'ADD ASSESSOR (VERIFIED BY)', 'AÑADIR ASSESSOR (VERIFIED BY)');
    const btn = document.getElementById('as-submit-btn');
    if (btn) btn.textContent = L('+ SALVA ASSESSOR', '+ SAVE ASSESSOR', '+ GUARDAR ASSESSOR');
    document.getElementById('as-cancel-edit')?.classList.add('hidden');
    const previewEl = document.getElementById('as-preview-text');
    if (previewEl) {
        previewEl.textContent = 'Mario Rossi - IT.145.XXX.XX';
        previewEl.classList.add('dim');
        previewEl.classList.remove('text-label');
    }
    const errEl = document.getElementById('as-error');
    if (errEl) errEl.textContent = '';
}

function resetFleetForm() {
    state.editingAircraftId = null;
    const form = document.getElementById('fleet-form');
    if (form) form.reset();
    const title = document.getElementById('fleet-form-title');
    if (title) title.textContent = L('AGGIUNGI AEROMOBILE & MOTORIZZAZIONE', 'ADD AIRCRAFT & ENGINE TYPE', 'AÑADIR AERONAVE Y TIPO DE MOTOR');
    const btn = document.getElementById('fl-submit-btn');
    if (btn) btn.textContent = L('+ SALVA AEROMOBILE', '+ SAVE AIRCRAFT', '+ GUARDAR AERONAVE');
    document.getElementById('fl-cancel-edit')?.classList.add('hidden');
    const previewEl = document.getElementById('fl-preview-text');
    if (previewEl) {
        previewEl.textContent = 'Airbus A320-200 (CFM56-5B)';
        previewEl.classList.add('dim');
        previewEl.classList.remove('text-label');
    }
    const errEl = document.getElementById('fl-error');
    if (errEl) errEl.textContent = '';
}

function applyActiveTab() {
    document.querySelectorAll('[data-lb-tab]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.lbTab === state.activeTab);
    });
    document.getElementById('lb-pane-entries')?.classList.toggle('hidden', state.activeTab !== 'entries');
    document.getElementById('lb-pane-summary')?.classList.toggle('hidden', state.activeTab !== 'summary');
    document.getElementById('lb-pane-ata')?.classList.toggle('hidden', state.activeTab !== 'ata');
    document.getElementById('lb-pane-aircraft')?.classList.toggle('hidden', state.activeTab !== 'aircraft');
    document.getElementById('lb-pane-assessors')?.classList.toggle('hidden', state.activeTab !== 'assessors');
}

function renderAssessorsGrid() {
    const grid = document.getElementById('lb-assessors-grid');
    if (!grid) return;

    if (state.assessors.length === 0) {
        grid.innerHTML = `
            <div class="empty-state" style="grid-column:1/-1;">
                ${L(
                    'Nessun assessor salvato.<br>Aggiungi qui i colleghi/certifying staff (es. <strong>Mario Rossi</strong> + <strong>IT.145.XXX.XX</strong>) per selezionarli rapidamente dal menu a tendina in <strong>VERIFIED BY</strong>.',
                    'No assessors saved yet.<br>Add certifying staff/supervisors here (e.g. <strong>Mario Rossi</strong> + <strong>IT.145.XXX.XX</strong>) to pick them quickly from the <strong>VERIFIED BY</strong> dropdown.',
                    'No hay ningún assessor guardado.<br>Añade aquí al personal certificador/supervisores (ej. <strong>Mario Rossi</strong> + <strong>IT.145.XXX.XX</strong>) para seleccionarlos rápidamente desde el desplegable de <strong>VERIFIED BY</strong>.'
                )}
            </div>`;
        return;
    }

    grid.innerHTML = state.assessors.map(a => `
        <div class="fleet-card">
            <div class="fleet-card-title">${esc(a.label)}</div>
            <div class="fleet-card-sub">
                <span class="badge">${esc(a.full_name || a.label)}</span>
                ${a.auth_number ? `<span class="badge badge-warn">${esc(a.auth_number)}</span>` : ''}
            </div>
            <div class="fleet-card-foot">
                <span class="mono dim tabular" style="font-size:10.5px;">
                    <strong class="${a.task_count > 0 ? 'text-ok' : 'dim'}">${a.task_count}</strong> ${L('TASK', 'TASKS', 'TAREAS')} · ${formatHours(a.total_hours)} h
                </span>
                <div class="fleet-card-actions">
                    <button type="button" class="btn-ghost btn-sm" data-as-filter="${esc(a.label)}" title="${L('Filtra nel Logbook', 'Filter in Logbook', 'Filtrar en el Logbook')}">${L('FILTRA', 'FILTER', 'FILTRAR')}</button>
                    <button type="button" class="btn-icon" data-as-edit="${a.id}" title="${L('Modifica', 'Edit', 'Editar')}">✎</button>
                    <button type="button" class="btn-icon danger" data-as-del="${a.id}" title="${L('Elimina', 'Delete', 'Eliminar')}">✕</button>
                </div>
            </div>
        </div>
    `).join('');

    grid.querySelectorAll('[data-as-filter]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.filters.q = btn.dataset.asFilter;
            const searchInput = document.getElementById('lb-search');
            if (searchInput) searchInput.value = state.filters.q;
            state.activeTab = 'entries';
            applyActiveTab();
            renderFilterPills();
            fetchEntries();
        });
    });

    grid.querySelectorAll('[data-as-edit]').forEach(btn => {
        btn.addEventListener('click', () => {
            const item = state.assessors.find(a => a.id === Number(btn.dataset.asEdit));
            if (!item) return;
            state.editingAssessorId = item.id;
            document.getElementById('as-name').value = item.full_name || item.label;
            document.getElementById('as-auth').value = item.auth_number || '';
            document.getElementById('assessor-form-title').textContent = L('MODIFICA ASSESSOR', 'EDIT ASSESSOR', 'EDITAR ASSESSOR');
            document.getElementById('as-submit-btn').textContent = L('AGGIORNA', 'UPDATE', 'ACTUALIZAR');
            document.getElementById('as-cancel-edit').classList.remove('hidden');
            const previewEl = document.getElementById('as-preview-text');
            previewEl.textContent = item.label;
            previewEl.classList.remove('dim');
            previewEl.classList.add('text-label');
            document.getElementById('as-name').focus();
        });
    });

    grid.querySelectorAll('[data-as-del]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const item = state.assessors.find(a => a.id === Number(btn.dataset.asDel));
            if (!item) return;
            if (!confirm(L(
                `Rimuovere "${item.label}" dalla lista Assessors? (Le task già registrate nel Logbook resteranno intatte)`,
                `Remove "${item.label}" from Assessors list? (Existing Logbook entries will remain intact)`,
                `¿Eliminar "${item.label}" de la lista de Assessors? (Las tareas ya registradas en el Logbook permanecerán intactas)`
            ))) return;
            try {
                await apiFetch(`/api/logbook/assessors/${item.id}`, { method: 'DELETE' });
                if (state.editingAssessorId === item.id) resetAssessorForm();
                toast(L('Assessor rimosso', 'Assessor removed', 'Assessor eliminado'), 'warn');
                await fetchAssessors();
            } catch (err) {
                toast(err.message, 'error');
            }
        });
    });
}

function renderFleetGrid() {
    const grid = document.getElementById('lb-fleet-grid');
    if (!grid) return;

    if (state.aircraft.length === 0) {
        grid.innerHTML = `
            <div class="empty-state" style="grid-column:1/-1;">
                ${L(
                    'Nessun aeromobile salvato.<br>Aggiungi qui i velivoli su cui lavori (es. <strong>Airbus A320-200</strong> + <strong>CFM56-5B</strong>) per selezionarli rapidamente dal menu a tendina nel Logbook.',
                    'No aircraft saved yet.<br>Add the aircraft types you work on here (e.g. <strong>Airbus A320-200</strong> + <strong>CFM56-5B</strong>) to pick them quickly from the Logbook dropdown.',
                    'No hay ninguna aeronave guardada.<br>Añade aquí las aeronaves en las que trabajas (ej. <strong>Airbus A320-200</strong> + <strong>CFM56-5B</strong>) para seleccionarlas rápidamente desde el desplegable del Logbook.'
                )}
            </div>`;
        return;
    }

    grid.innerHTML = state.aircraft.map(a => `
        <div class="fleet-card">
            <div class="fleet-card-title">${esc(a.label)}</div>
            <div class="fleet-card-sub">
                <span class="badge">${esc(a.aircraft_model || a.label)}</span>
                ${a.engine_type ? `<span class="badge badge-warn">${esc(a.engine_type)}</span>` : ''}
            </div>
            <div class="fleet-card-foot">
                <span class="mono dim tabular" style="font-size:10.5px;">
                    <strong class="${a.task_count > 0 ? 'text-ok' : 'dim'}">${a.task_count}</strong> ${L('TASK', 'TASKS', 'TAREAS')} · ${formatHours(a.total_hours)} h
                </span>
                <div class="fleet-card-actions">
                    <button type="button" class="btn-ghost btn-sm" data-fl-filter="${esc(a.label)}" title="${L('Filtra nel Logbook', 'Filter in Logbook', 'Filtrar en el Logbook')}">${L('FILTRA', 'FILTER', 'FILTRAR')}</button>
                    <button type="button" class="btn-icon" data-fl-edit="${a.id}" title="${L('Modifica', 'Edit', 'Editar')}">✎</button>
                    <button type="button" class="btn-icon danger" data-fl-del="${a.id}" title="${L('Elimina', 'Delete', 'Eliminar')}">✕</button>
                </div>
            </div>
        </div>
    `).join('');

    grid.querySelectorAll('[data-fl-filter]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.filters.q = btn.dataset.flFilter;
            const searchInput = document.getElementById('lb-search');
            if (searchInput) searchInput.value = state.filters.q;
            state.activeTab = 'entries';
            applyActiveTab();
            renderFilterPills();
            fetchEntries();
        });
    });

    grid.querySelectorAll('[data-fl-edit]').forEach(btn => {
        btn.addEventListener('click', () => {
            const item = state.aircraft.find(a => a.id === Number(btn.dataset.flEdit));
            if (!item) return;
            state.editingAircraftId = item.id;
            document.getElementById('fl-model').value = item.aircraft_model || item.label;
            document.getElementById('fl-engine').value = item.engine_type || '';
            document.getElementById('fleet-form-title').textContent = L('MODIFICA AEROMOBILE', 'EDIT AIRCRAFT', 'EDITAR AERONAVE');
            document.getElementById('fl-submit-btn').textContent = L('AGGIORNA', 'UPDATE', 'ACTUALIZAR');
            document.getElementById('fl-cancel-edit').classList.remove('hidden');
            const previewEl = document.getElementById('fl-preview-text');
            previewEl.textContent = item.label;
            previewEl.classList.remove('dim');
            previewEl.classList.add('text-label');
            document.getElementById('fl-model').focus();
        });
    });

    grid.querySelectorAll('[data-fl-del]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const item = state.aircraft.find(a => a.id === Number(btn.dataset.flDel));
            if (!item) return;
            if (!confirm(L(
                `Rimuovere "${item.label}" dalla lista aeromobili? (Le task già registrate nel Logbook resteranno intatte)`,
                `Remove "${item.label}" from Aircraft list? (Existing Logbook entries will remain intact)`,
                `¿Eliminar "${item.label}" de la lista de Aeronaves? (Las tareas ya registradas en el Logbook permanecerán intactas)`
            ))) return;
            try {
                await apiFetch(`/api/logbook/aircraft/${item.id}`, { method: 'DELETE' });
                if (state.editingAircraftId === item.id) resetFleetForm();
                toast(L('Aeromobile rimosso', 'Aircraft removed', 'Aeronave eliminada'), 'warn');
                await fetchAircraft();
            } catch (err) {
                toast(err.message, 'error');
            }
        });
    });
}

function renderATARefGrid() {
    const listEl = document.getElementById('lb-ata-grid');
    if (!listEl) return;

    const ataMap = new Map();
    for (const item of (state.stats?.by_ata || [])) {
        ataMap.set(item.key, item);
    }

    const q = state.ataQuery.toLowerCase();
    const filtered = ATA_CHAPTERS.filter(a => {
        if (state.ataOnlyCovered && !ataMap.has(a.code)) return false;
        if (!q) return true;
        return a.code.includes(q) || a.title.toLowerCase().includes(q) || a.group.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
        listEl.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">${L('Nessun capitolo ATA corrisponde al filtro.', 'No ATA chapter matches this filter.', 'Ningún capítulo ATA coincide con este filtro.')}</div>`;
        return;
    }

    listEl.innerHTML = filtered.map(a => {
        const cov = ataMap.get(a.code);
        return `
            <div class="ata-ref-card ${cov ? 'covered' : ''}" data-ata-jump="${a.code}">
                <div class="ata-ref-code">${a.code}</div>
                <div class="ata-ref-info">
                    <div class="ata-ref-title" title="${esc(a.title)}">${esc(a.title)}</div>
                    <div class="ata-ref-group">${esc(a.group)}</div>
                </div>
                <div class="ata-ref-count">
                    ${cov ? `${cov.count} · ${formatHours(cov.hours)}h` : '<span class="dim">0</span>'}
                </div>
            </div>
        `;
    }).join('');

    listEl.querySelectorAll('[data-ata-jump]').forEach(el => {
        el.addEventListener('click', () => {
            state.filters.ata = el.dataset.ataJump;
            state.activeTab = 'entries';
            applyActiveTab();
            renderTelemetry();
            renderFilterPills();
            fetchEntries();
        });
    });
}

async function refreshAll() {
    const tasks = [fetchStats(), fetchEntries(), fetchAircraft(), fetchAssessors()];
    if (state.activeTab === 'summary') tasks.push(fetchSummary());
    await Promise.all(tasks);
}

async function fetchAircraft() {
    try {
        const res = await apiFetch('/api/logbook/aircraft');
        state.aircraft = res.aircraft || [];
        const acCountEl = document.getElementById('lb-tab-aircraft-count');
        if (acCountEl) acCountEl.textContent = String(state.aircraft.length);
        renderFleetGrid();
    } catch (err) {
        toast(err.message, 'error');
    }
}

async function fetchAssessors() {
    try {
        const res = await apiFetch('/api/logbook/assessors');
        state.assessors = res.assessors || [];
        const asCountEl = document.getElementById('lb-tab-assessors-count');
        if (asCountEl) asCountEl.textContent = String(state.assessors.length);
        renderAssessorsGrid();
    } catch (err) {
        toast(err.message, 'error');
    }
}

async function fetchStats() {
    try {
        state.stats = await apiFetch('/api/logbook/stats');
        currentCtx?.updateLogbookBadge(state.stats.total_entries || 0);
        const entriesCountEl = document.getElementById('lb-tab-entries-count');
        const ataCountEl = document.getElementById('lb-tab-ata-count');
        if (entriesCountEl) entriesCountEl.textContent = String(state.stats.total_entries || 0);
        if (ataCountEl) ataCountEl.textContent = `${state.stats.distinct_atas || 0}/${ATA_CHAPTERS.length}`;
        renderTelemetry();
        renderFilterPills();
        renderATARefGrid();
    } catch (err) {
        toast(err.message, 'error');
    }
}

function getEntryMissingFields(entry, { ignoreVerified = false } = {}) {
    const miss = [];
    if (!ignoreVerified && !String(entry?.verified_by || '').trim()) miss.push('verified');
    if (!String(entry?.work_order || '').trim()) miss.push('wo');
    if (!String(entry?.ata || '').trim()) miss.push('ata');
    if (!(Number(entry?.duration) > 0)) miss.push('duration');
    return miss;
}

function auditLogbookEntries(entries, { ignoreVerified = false } = {}) {
    const list = Array.isArray(entries) ? entries : [];
    const incomplete = [];
    let missingVerified = 0;
    let missingWO = 0;
    let missingATA = 0;
    let zeroDuration = 0;

    for (const e of list) {
        const missVer = !String(e?.verified_by || '').trim();
        const missWO = !String(e?.work_order || '').trim();
        const missATA = !String(e?.ata || '').trim();
        const zeroDur = !(Number(e?.duration) > 0);
        if (missVer) missingVerified++;
        if (missWO) missingWO++;
        if (missATA) missingATA++;
        if (zeroDur) zeroDuration++;

        const missing = [];
        if (!ignoreVerified && missVer) missing.push('verified');
        if (missWO) missing.push('wo');
        if (missATA) missing.push('ata');
        if (zeroDur) missing.push('duration');
        if (missing.length > 0) {
            incomplete.push({ entry: e, missing });
        }
    }

    return {
        total: list.length,
        incomplete,
        incompleteCount: incomplete.length,
        missingVerified,
        missingWO,
        missingATA,
        zeroDuration,
    };
}

function missingFieldShortLabel(field) {
    switch (field) {
        case 'verified':
            return 'VERIFIED BY';
        case 'wo':
            return 'WORK ORDER';
        case 'ata':
            return 'ATA';
        case 'duration':
            return L('DURATA 0h', 'DURATION 0h', 'DURACIÓN 0h');
        default:
            return field;
    }
}

function applyMissingFilter(resetPage = false) {
    if (resetPage) state.page = 1;
    const mode = state.filters.missing || 'NONE';
    if (mode === 'NONE') {
        state.entries = state.rawEntries.slice();
    } else if (mode === 'ANY') {
        state.entries = state.rawEntries.filter(e => getEntryMissingFields(e).length > 0);
    } else {
        state.entries = state.rawEntries.filter(e => getEntryMissingFields(e).includes(mode));
    }
    const validIds = new Set(state.entries.map(e => e.id));
    for (const id of Array.from(state.selected)) {
        if (!validIds.has(id)) state.selected.delete(id);
    }
    renderFilterPills();
    renderList();
}

async function fetchEntries() {
    try {
        const qs = buildFilterQueryString();
        if (qs !== state.lastFilterQS) {
            state.page = 1;
            state.lastFilterQS = qs;
        }
        const data = await apiFetch(`/api/logbook/entries?${qs}`);
        state.rawEntries = data.entries || [];
        applyMissingFilter(false);
    } catch (err) {
        toast(err.message, 'error');
    }
}

function renderTelemetry() {
    const st = state.stats;
    if (!st) return;

    const kpisEl = document.getElementById('lb-kpis');
    if (kpisEl) {
        kpisEl.innerHTML = `
            <div class="kpi-card">
                <div class="kpi-label">${esc(t('kpi_tasks'))}</div>
                <div class="kpi-value warn">${st.total_entries}</div>
                <div class="kpi-sub">${st.last_entry_date ? `${L('ULTIMA', 'LAST', 'ÚLTIMA')}: ${formatDateIT(st.last_entry_date)}` : L('LOGBOOK VUOTO', 'EMPTY LOGBOOK', 'LOGBOOK VACÍO')}</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">${esc(t('kpi_hours'))}</div>
                <div class="kpi-value">${formatHours(st.total_hours)}<span class="dim" style="font-size:13px;"> h</span></div>
                <div class="kpi-sub">${L('ESPERIENZA CUMULATIVA', 'CUMULATIVE EXPERIENCE', 'EXPERIENCIA ACUMULADA')}</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">${esc(t('kpi_atas'))}</div>
                <div class="kpi-value ok">${st.distinct_atas}<span class="dim" style="font-size:13px;">/48</span></div>
                <div class="kpi-sub">${L('SISTEMI COPERTI', 'COVERED SYSTEMS', 'SISTEMAS CUBIERTOS')}</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">${esc(t('kpi_fleet'))}</div>
                <div class="kpi-value">${st.distinct_aircraft}<span class="dim" style="font-size:13px;"> / ${st.distinct_regs}</span></div>
                <div class="kpi-sub">${L('TIPI / MARCHE REG.', 'TYPES / REGISTRATIONS', 'TIPOS / MATRÍCULAS')}</div>
            </div>
        `;
    }

    const telEl = document.getElementById('lb-telemetry');
    if (!telEl) return;

    // Build ECAM vertical gauges for Job Types & Categories
    const total = Math.max(st.total_entries, 1);
    const jobGauges = (st.by_job_type.length ? st.by_job_type : [{ key: 'Line', count: 0, hours: 0 }, { key: 'Base', count: 0, hours: 0 }, { key: 'Workshop', count: 0, hours: 0 }])
        .slice(0, 4)
        .map(b => renderGauge(b.key.toUpperCase(), b.count, Math.round((b.count / total) * 100), `${formatHours(b.hours)}h`, 'var(--warn)'))
        .join('');

    const catGauges = (st.by_category.length ? st.by_category : [{ key: 'B1.1', count: 0, hours: 0 }, { key: 'B2', count: 0, hours: 0 }, { key: 'C', count: 0, hours: 0 }])
        .slice(0, 4)
        .map(b => renderGauge(b.key.toUpperCase(), b.count, Math.round((b.count / total) * 100), `${formatHours(b.hours)}h`, 'var(--label)'))
        .join('');

    const ataChips = st.by_ata.length
        ? st.by_ata.map(a => `
            <button type="button" class="ata-chip ${state.filters.ata === a.key ? 'active' : ''}" data-ata-chip="${esc(a.key)}">
                ${esc(a.key)}<small>×${a.count}</small>
            </button>
          `).join('')
        : `<span class="dim-small">${L('Nessun capitolo ATA ancora registrato.', 'No ATA chapter logged yet.', 'Aún no hay capítulos ATA registrados.')}</span>`;

    const pagesEstimate = Math.max(1, Math.ceil((st.total_entries || 0) / 10));

    telEl.innerHTML = `
        <div class="panel">
            <div class="panel-header">
                <span class="panel-label">${esc(t('lb_telemetry'))}</span>
                <span class="dim-small">JOB TYPE · CATEGORY</span>
            </div>
            <div class="gauges-row">
                ${jobGauges}
                <div class="gauge-separator"></div>
                ${catGauges}
            </div>
            <div class="memos-list">
                <div class="memo ${st.total_entries > 0 ? 'ok' : 'warn'}">
                    <span>•</span>
                    <span>LOGBOOK PDF READY — ${st.total_entries} ${L('task', 'tasks', 'tareas')} (~${pagesEstimate} ${L(pagesEstimate === 1 ? 'pagina' : 'pagine', pagesEstimate === 1 ? 'page' : 'pages', pagesEstimate === 1 ? 'página' : 'páginas')} ${L('A4 landscape', 'A4 landscape', 'A4 horizontal')}, ${L('10 righe/pag', '10 rows/page', '10 filas/pág')})</span>
                </div>
            </div>
        </div>

        <div class="panel">
            <div class="panel-header">
                <span class="panel-label">${esc(t('lb_ata_cov'))}</span>
                <span class="dim-small">${st.distinct_atas} ${L('CAPITOLI', 'CHAPTERS', 'CAPÍTULOS')}</span>
            </div>
            <div class="ata-chips">${ataChips}</div>
        </div>
    `;

    telEl.querySelectorAll('[data-ata-chip]').forEach(btn => {
        btn.addEventListener('click', () => {
            const code = btn.dataset.ataChip;
            state.filters.ata = state.filters.ata === code ? 'ALL' : code;
            renderTelemetry();
            renderFilterPills();
            fetchEntries();
        });
    });
}

function renderGauge(code, count, pct, subText, color) {
    const h = Math.min(100, Math.max(pct, count > 0 ? 6 : 0));
    return `
        <div class="gauge">
            <div class="gauge-bar-container">
                <div class="gauge-fill" style="height:${h}%; background:${color};"></div>
            </div>
            <div class="gauge-pct" style="color:${count > 0 ? color : 'var(--dim)'};">${pct}%</div>
            <div class="gauge-code" title="${esc(code)}">${esc(code)}</div>
            <div class="gauge-count">${count} · ${esc(subText)}</div>
        </div>
    `;
}

let summarySeq = 0;

function shiftMonthsISO(monthsDelta) {
    const d = new Date();
    d.setMonth(d.getMonth() + monthsDelta);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function syncSummaryPresetButtons() {
    document.querySelectorAll('#sum-presets [data-sum-preset]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.sumPreset === state.summaryFilters.preset);
    });
}

function applySummaryPreset(preset) {
    const today = todayISO();
    state.summaryFilters.preset = preset;
    if (preset === 'all') {
        state.summaryFilters.from = '';
        state.summaryFilters.to = '';
    } else if (preset === '24m') {
        state.summaryFilters.from = shiftMonthsISO(-24);
        state.summaryFilters.to = today;
    } else if (preset === '12m') {
        state.summaryFilters.from = shiftMonthsISO(-12);
        state.summaryFilters.to = today;
    } else if (preset === 'ytd') {
        state.summaryFilters.from = `${new Date().getFullYear()}-01-01`;
        state.summaryFilters.to = today;
    }
    const fromEl = document.getElementById('sum-from');
    const toEl = document.getElementById('sum-to');
    if (fromEl) fromEl.value = state.summaryFilters.from;
    if (toEl) toEl.value = state.summaryFilters.to;
    syncSummaryPresetButtons();
    fetchSummary();
}

function buildSummaryPdfUrl({ inline = false, includeLogbook = false } = {}) {
    const f = state.summaryFilters;
    const p = new URLSearchParams();
    if (f.aircraft && f.aircraft !== 'ALL') p.set('aircraft', f.aircraft);
    if (f.category && f.category !== 'ALL') p.set('category', f.category);
    if (f.from) p.set('from', f.from);
    if (f.to) p.set('to', f.to);
    if (f.purpose) p.set('purpose', f.purpose);
    if (f.lang) p.set('lang', f.lang);
    p.set('export_date', todayISO());
    if (includeLogbook) {
        p.set('include_logbook', '1');
        p.set('pad', 'true');
        if (loadHideStampPref()) p.set('hide_stamp', '1');
    }
    if (inline) p.set('inline', '1');
    return `/api/logbook/export/summary-pdf?${p.toString()}`;
}

function bindSummaryControls() {
    document.getElementById('sum-aircraft')?.addEventListener('change', (e) => {
        state.summaryFilters.aircraft = e.target.value;
        fetchSummary();
    });
    document.getElementById('sum-category')?.addEventListener('change', (e) => {
        state.summaryFilters.category = e.target.value;
        fetchSummary();
    });
    document.getElementById('sum-from')?.addEventListener('change', (e) => {
        state.summaryFilters.from = e.target.value;
        state.summaryFilters.preset = (!state.summaryFilters.from && !state.summaryFilters.to) ? 'all' : 'custom';
        syncSummaryPresetButtons();
        fetchSummary();
    });
    document.getElementById('sum-to')?.addEventListener('change', (e) => {
        state.summaryFilters.to = e.target.value;
        state.summaryFilters.preset = (!state.summaryFilters.from && !state.summaryFilters.to) ? 'all' : 'custom';
        syncSummaryPresetButtons();
        fetchSummary();
    });
    document.querySelectorAll('#sum-presets [data-sum-preset]').forEach(btn => {
        btn.addEventListener('click', () => applySummaryPreset(btn.dataset.sumPreset));
    });
    document.getElementById('sum-purpose')?.addEventListener('change', (e) => {
        state.summaryFilters.purpose = e.target.value;
        renderSummaryTemplateHint();
    });
    document.getElementById('sum-pdf-lang')?.addEventListener('change', (e) => {
        state.summaryFilters.lang = e.target.value;
    });
    document.getElementById('sum-hide-stamp')?.addEventListener('change', (e) => {
        saveHideStampPref(e.target.checked);
        renderSummaryPreCheck();
    });
    renderSummaryTemplateHint();

    document.getElementById('sum-btn-preview')?.addEventListener('click', () => {
        openPdfViewer({
            url: buildSummaryPdfUrl({ inline: true, includeLogbook: false }),
            downloadUrl: buildSummaryPdfUrl({ inline: false, includeLogbook: false }),
            name: `AVLedger_Part66_Summary_${todayISO()}.pdf`,
        });
    });

    document.getElementById('sum-btn-pdf')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (btn) btn.disabled = true;
        try {
            await downloadFile(buildSummaryPdfUrl({ inline: false, includeLogbook: false }), `AVLedger_Part66_Summary_${todayISO()}.pdf`);
            toast(L('Copertina Part-66 PDF scaricata', 'Part-66 Cover Sheet PDF downloaded', 'Portada Part-66 PDF descargada'), 'ok');
        } catch (err) {
            toast(err.message || L('Errore download PDF', 'PDF download failed', 'Error al descargar el PDF'), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    document.getElementById('sum-btn-package')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (btn) btn.disabled = true;
        try {
            await downloadFile(buildSummaryPdfUrl({ inline: false, includeLogbook: true }), `AVLedger_Part66_Package_${todayISO()}.pdf`);
            toast(L('Pacchetto Copertina + Logbook PDF scaricato', 'Cover Sheet + Logbook PDF downloaded', 'Paquete Portada + Logbook PDF descargado'), 'ok');
        } catch (err) {
            toast(err.message || L('Errore download PDF', 'PDF download failed', 'Error al descargar el PDF'), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });
}

function getCoverTemplateMeta(purpose) {
    const p = String(purpose || '').toLowerCase();
    if (p.includes('continuity') || p.includes('6-in-24') || p.includes('24-month')) {
        return {
            key: 'continuity',
            badge: L('PERSONALE · 6-IN-24M', 'PERSONAL · 6-IN-24M', 'PERSONAL · 6-EN-24M'),
            desc: L(
                'Riepilogo personale autocertificato (verde): grafico mensile di continuità 24M, contatore 6/24M, matrice 48 ATA e firma del tecnico. Allegato al Logbook personale.',
                'Self-declared personal summary (emerald): 24M monthly continuity bar chart, 6-in-24M counter, 48-chapter ATA matrix, and engineer signature. Personal Logbook attachment.',
                'Resumen personal autodeclarado (verde): gráfico mensual de continuidad 24M, contador 6-en-24M, matriz de 48 capítulos ATA y firma del técnico. Anexo al Logbook personal.'
            ),
        };
    }
    if (p.includes('aircraft type') || p.includes('breakdown') || p.includes('type & ata')) {
        return {
            key: 'typeata',
            badge: L('PERSONALE · TIPO & ATA', 'PERSONAL · TYPE & ATA', 'PERSONAL · TIPO Y ATA'),
            desc: L(
                'Riepilogo tecnico personale autocertificato (ambra): tutti gli 8 Task Types su 2 colonne, ambiente & privilegi, dettaglio flotta, matrice 48 ATA e firma del tecnico.',
                'Self-declared technical breakdown (amber): all 8 Task Types across 2 columns, environment & privileges, fleet summary, 48-chapter ATA matrix, and engineer signature.',
                'Resumen técnico personal autodeclarado (ámbar): los 8 Task Types en 2 columnas, entorno y privilegios, detalle de flota, matriz de 48 capítulos ATA y firma del técnico.'
            ),
        };
    }
    return {
        key: 'general',
        badge: L('PERSONALE · RIEPILOGO', 'PERSONAL · SUMMARY', 'PERSONAL · RESUMEN'),
        desc: L(
            'Riepilogo generale autocertificato (teal): vista completa di Line/Base, Categorie, Task Types, Privilegi, Flotta, Verified By, matrice 48 ATA e firma del tecnico. Non sostituisce moduli ufficiali MRO/Autorità.',
            'Self-declared general summary (teal): balanced overview of Line/Base, Categories, Task Types, Privileges, Fleet, Verified By, 48-chapter ATA matrix, and engineer signature. Does not replace official MRO/Authority forms.',
            'Resumen general autodeclarado (teal): vista equilibrada de Line/Base, Categorías, Task Types, Privilegios, Flota, Verified By, matriz de 48 capítulos ATA y firma del técnico. No sustituye formularios oficiales MRO/Autoridad.'
        ),
    };
}

function renderSummaryTemplateHint() {
    const el = document.getElementById('sum-template-hint');
    if (!el) return;
    const meta = getCoverTemplateMeta(state.summaryFilters.purpose);
    el.innerHTML = `
        <span class="sum-tpl-badge tpl-${meta.key}">${esc(meta.badge)}</span>
        <span class="sum-tpl-desc">${esc(meta.desc)}</span>
    `;
}

async function fetchSummary() {
    const seq = ++summarySeq;
    const f = state.summaryFilters;
    const p = new URLSearchParams();
    if (f.aircraft && f.aircraft !== 'ALL') p.set('aircraft', f.aircraft);
    if (f.category && f.category !== 'ALL') p.set('category', f.category);
    if (f.from) p.set('from', f.from);
    if (f.to) p.set('to', f.to);

    try {
        const data = await apiFetch(`/api/logbook/summary?${p.toString()}`);
        if (seq !== summarySeq) return;
        state.summary = data;
        renderSummary();
    } catch (err) {
        if (seq !== summarySeq) return;
        toast(err.message || L('Errore caricamento riepilogo Part-66', 'Failed to load Part-66 summary', 'Error al cargar el resumen Part-66'), 'error');
    }
}

function renderSummaryBarList(items, colorVar, emptyText) {
    if (!items || items.length === 0) {
        return `<div class="dim-small" style="padding:8px 0;">${esc(emptyText)}</div>`;
    }
    const maxCount = Math.max(...items.map(i => i.count || 0), 1);
    return `
        <div class="sum-bar-list">
            ${items.map(item => {
                const pctBar = Math.max(4, Math.round(((item.count || 0) / maxCount) * 100));
                const pctShare = item.pct !== undefined ? `${item.pct}%` : '';
                return `
                    <div class="sum-bar-row">
                        <div class="sum-bar-head">
                            <span class="sum-bar-key" title="${esc(item.key)}">${esc(item.key)}</span>
                            <span class="sum-bar-meta tabular">
                                <strong>${item.count}</strong>
                                <span class="dim">· ${formatHours(item.hours)} h</span>
                                ${pctShare ? `<span class="sum-bar-pct">(${pctShare})</span>` : ''}
                            </span>
                        </div>
                        <div class="sum-bar-track">
                            <div class="sum-bar-fill" style="width:${pctBar}%; background:${colorVar};"></div>
                        </div>
                    </div>
                `;
            }).join('')}
        </div>
    `;
}

function renderSummaryMonthChart(months) {
    if (!months || months.length === 0) {
        return `<div class="dim-small" style="padding:18px 0; text-align:center;">${L('Nessuna attività mensile nel periodo selezionato.', 'No monthly activity in the selected period.', 'Sin actividad mensual en el periodo seleccionado.')}</div>`;
    }
    const visible = months.slice(-18);
    const useHours = visible.some(m => (m.hours || 0) > 0);
    const maxVal = Math.max(...visible.map(m => useHours ? (m.hours || 0) : (m.count || 0)), 1);

    const cols = visible.map(m => {
        const val = useHours ? (m.hours || 0) : (m.count || 0);
        const hPct = Math.max(8, Math.round((val / maxVal) * 100));
        const parts = String(m.month || '').split('-');
        const shortLbl = parts.length === 2 ? `${parts[1]}/${parts[0].slice(2)}` : m.month;
        const topVal = useHours ? `${formatHours(m.hours)}h` : `${m.count}`;
        const tip = `${m.month} · ${m.count} ${L('task', 'tasks', 'tareas')} · ${formatHours(m.hours)} h`;
        return `
            <div class="sum-month-col" title="${esc(tip)}">
                <div class="sum-month-val tabular">${esc(topVal)}</div>
                <div class="sum-month-track">
                    <div class="sum-month-bar" style="height:${hPct}%;"></div>
                </div>
                <div class="sum-month-lbl tabular">${esc(shortLbl)}</div>
            </div>
        `;
    }).join('');

    const truncNote = months.length > visible.length
        ? `<div class="dim-small" style="margin-top:6px;">${L(`Mostrati gli ultimi ${visible.length} mesi attivi su ${months.length}.`, `Showing latest ${visible.length} active months of ${months.length}.`, `Mostrando los últimos ${visible.length} meses activos de ${months.length}.`)}</div>`
        : '';

    return `<div class="sum-month-chart">${cols}</div>${truncNote}`;
}

function localizedATAGroup(group) {
    switch (group) {
        case 'AIRCRAFT GENERAL':
            return L('AEROMOBILE GENERALE', 'AIRCRAFT GENERAL', 'AERONAVE GENERAL');
        case 'AIRFRAME SYSTEMS':
            return L('SISTEMI CELLULA', 'AIRFRAME SYSTEMS', 'SISTEMAS DE CÉLULA');
        case 'STRUCTURES':
            return L('STRUTTURE', 'STRUCTURES', 'ESTRUCTURAS');
        case 'POWERPLANT':
            return L('IMPIANTO PROPULSIVO', 'POWERPLANT', 'PLANTA DE POTENCIA');
        default:
            return group;
    }
}

function renderSummary() {
    const rep = state.summary;
    if (!rep) return;

    // Populate Aircraft & Category dropdowns while preserving current selection
    const acSelect = document.getElementById('sum-aircraft');
    if (acSelect) {
        const curAc = state.summaryFilters.aircraft || 'ALL';
        const availAc = Array.isArray(rep.available_aircraft) ? [...rep.available_aircraft] : [];
        if (curAc !== 'ALL' && !availAc.includes(curAc)) availAc.unshift(curAc);
        acSelect.innerHTML = `<option value="ALL">${L('Tutti gli aeromobili', 'All Aircraft Types', 'Todas las aeronaves')}</option>` +
            availAc.map(ac => `<option value="${esc(ac)}" ${curAc === ac ? 'selected' : ''}>${esc(ac)}</option>`).join('');
    }

    const catSelect = document.getElementById('sum-category');
    if (catSelect) {
        const curCat = state.summaryFilters.category || 'ALL';
        const availCat = Array.isArray(rep.available_categories) ? [...rep.available_categories] : [];
        if (curCat !== 'ALL' && !availCat.includes(curCat)) availCat.unshift(curCat);
        catSelect.innerHTML = `<option value="ALL">${L('Tutte', 'All', 'Todas')}</option>` +
            availCat.map(c => `<option value="${esc(c)}" ${curCat === c ? 'selected' : ''}>${esc(c)}</option>`).join('');
    }

    syncSummaryPresetButtons();
    renderSummaryPreCheck();

    const kpisEl = document.getElementById('sum-kpis');
    const chartsEl = document.getElementById('sum-charts');
    const matrixEl = document.getElementById('sum-ata-matrix');
    if (!kpisEl || !chartsEl || !matrixEl) return;

    const totalTasks = rep.total_tasks || 0;
    const totalHours = rep.total_hours || 0;
    const avgHours = totalTasks > 0 ? totalHours / totalTasks : 0;
    const totalATACh = rep.total_ata_chapters || ATA_CHAPTERS.length;
    const rec = rep.recency_24m || { active_months: 0, target_months: 6, compliant: false };
    const dateSpan = rep.date_first && rep.date_last
        ? `${formatDateIT(rep.date_first)} → ${formatDateIT(rep.date_last)}`
        : L('NESSUNA TASK NEL PERIODO', 'NO TASKS IN PERIOD', 'SIN TAREAS EN EL PERIODO');

    kpisEl.innerHTML = `
        <div class="kpi-card">
            <div class="kpi-label">${L('TASK NEL PERIODO', 'TASKS IN SCOPE', 'TAREAS EN PERIODO')}</div>
            <div class="kpi-value warn tabular">${totalTasks}</div>
            <div class="kpi-sub">${esc(dateSpan)}</div>
        </div>
        <div class="kpi-card">
            <div class="kpi-label">${L('ORE TOTALI', 'TOTAL HOURS', 'HORAS TOTALES')}</div>
            <div class="kpi-value tabular">${formatHours(totalHours)}<span class="dim" style="font-size:13px;"> h</span></div>
            <div class="kpi-sub">${totalTasks > 0 ? `${L('MEDIA', 'AVG', 'MEDIA')}: ${formatHours(avgHours)} h/${L('task', 'task', 'tarea')}` : L('CUMULATIVO FILTRATO', 'FILTERED TOTAL', 'TOTAL FILTRADO')}</div>
        </div>
        <div class="kpi-card">
            <div class="kpi-label">${L('COPERTURA ATA 100', 'ATA 100 COVERAGE', 'COBERTURA ATA 100')}</div>
            <div class="kpi-value ok tabular">${rep.distinct_atas || 0}<span class="dim" style="font-size:13px;">/${totalATACh}</span></div>
            <div class="kpi-sub">${rep.ata_coverage_pct || 0}% ${L('CAPITOLI COPERTI', 'CHAPTERS COVERED', 'CAPÍTULOS CUBIERTOS')}</div>
        </div>
        <div class="kpi-card">
            <div class="kpi-label">${L('AEROMOBILI / MARCHE', 'AIRCRAFT / REGS', 'AERONAVES / MATR.')}</div>
            <div class="kpi-value tabular">${rep.distinct_aircraft || 0}<span class="dim" style="font-size:13px;"> / ${rep.distinct_regs || 0}</span></div>
            <div class="kpi-sub">${rep.active_months || 0} ${L('MESI ATTIVI NEL PERIODO', 'ACTIVE MONTHS IN SCOPE', 'MESES ACTIVOS EN PERIODO')}</div>
        </div>
        <div class="kpi-card">
            <div class="kpi-label">EASA RECENCY 6/24M</div>
            <div class="kpi-value tabular ${rec.compliant ? 'ok' : 'warn'}">${rec.active_months}/${rec.target_months || 6}</div>
            <div class="kpi-sub">
                <span class="sum-recency-pill ${rec.compliant ? 'ok' : 'warn'}">
                    ${rec.compliant ? L('CONFORME (≥6 MESI)', 'COMPLIANT (≥6 MO)', 'CONFORME (≥6 MESES)') : L('INCOMPLETA (<6 MESI)', 'BELOW TARGET (<6 MO)', 'INCOMPLETA (<6 MESES)')}
                </span>
            </div>
        </div>
    `;

    const hasSummaryFilter = (state.summaryFilters.aircraft !== 'ALL') ||
        (state.summaryFilters.category !== 'ALL') ||
        Boolean(state.summaryFilters.from) ||
        Boolean(state.summaryFilters.to);

    if (totalTasks === 0) {
        chartsEl.innerHTML = `
            <div class="panel" style="grid-column:1/-1;">
                <div class="empty-state" style="padding:26px 14px;">
                    <div style="margin-bottom:8px;">${L('Nessuna task trovata con i filtri selezionati.', 'No maintenance tasks match the selected summary filters.', 'No se encontraron tareas con los filtros seleccionados.')}</div>
                    ${hasSummaryFilter ? `<button type="button" class="btn-ghost btn-sm" id="sum-reset-filters">${L('RIPRISTINA FILTRI RIEPILOGO', 'RESET SUMMARY FILTERS', 'RESTABLECER FILTROS')}</button>` : ''}
                </div>
            </div>
        `;
        document.getElementById('sum-reset-filters')?.addEventListener('click', () => {
            state.summaryFilters.aircraft = 'ALL';
            state.summaryFilters.category = 'ALL';
            state.summaryFilters.from = '';
            state.summaryFilters.to = '';
            state.summaryFilters.preset = 'all';
            const fromEl = document.getElementById('sum-from');
            const toEl = document.getElementById('sum-to');
            if (fromEl) fromEl.value = '';
            if (toEl) toEl.value = '';
            fetchSummary();
        });
    } else {
        const acRowsHtml = (rep.by_aircraft || []).slice(0, 8).map(ac => {
            const isSelected = state.summaryFilters.aircraft === ac.key;
            return `
                <tr class="${isSelected ? 'selected' : ''}" data-sum-ac="${esc(ac.key)}" style="cursor:pointer;" title="${L('Clicca per filtrare per questo aeromobile', 'Click to filter summary by this aircraft', 'Haz clic para filtrar por esta aeronave')}">
                    <td class="mono">${esc(ac.key)}</td>
                    <td class="mono tabular" style="text-align:right;">${ac.regs_count || 0}</td>
                    <td class="mono tabular" style="text-align:right;">${ac.ata_count || 0}</td>
                    <td class="mono tabular" style="text-align:right;"><strong>${ac.count}</strong></td>
                    <td class="mono tabular text-warn" style="text-align:right;">${formatHours(ac.hours)} h</td>
                </tr>
            `;
        }).join('');

        const assessorRowsHtml = (rep.by_assessor || []).slice(0, 6).map(a => `
            <tr>
                <td class="mono">${esc(a.key)}</td>
                <td class="mono tabular" style="text-align:right;"><strong>${a.count}</strong></td>
                <td class="mono tabular text-label" style="text-align:right;">${formatHours(a.hours)} h</td>
            </tr>
        `).join('');

        const topRegsHtml = (rep.top_regs || []).slice(0, 10).map(r => `
            <span class="badge">${esc(r.key)} <small class="dim">×${r.count}</small></span>
        `).join('');

        chartsEl.innerHTML = `
            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label">${L('AMBIENTE & CATEGORIA', 'ENVIRONMENT & CATEGORY', 'ENTORNO Y CATEGORÍA')}</span>
                    <span class="dim-small">LINE / BASE · PART-66 CAT</span>
                </div>
                <div class="sum-subsplit">
                    <div>
                        <div class="sum-sub-title">${L('TIPO LAVORO (LINE / BASE)', 'JOB TYPE (LINE / BASE)', 'TIPO DE TRABAJO (LINE / BASE)')}</div>
                        ${renderSummaryBarList(rep.by_job_type, 'var(--warn)', L('Nessun dato', 'No data', 'Sin datos'))}
                    </div>
                    <div>
                        <div class="sum-sub-title">${L('CATEGORIA LICENZA', 'LICENCE CATEGORY', 'CATEGORÍA DE LICENCIA')}</div>
                        ${renderSummaryBarList(rep.by_category, 'var(--label)', L('Nessun dato', 'No data', 'Sin datos'))}
                    </div>
                </div>
            </div>

            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label">${L('TASK TYPES & PRIVILEGI', 'TASK TYPES & PRIVILEGES', 'TIPOS DE TAREA Y PRIVILEGIOS')}</span>
                    <span class="dim-small">INS / FOT / R/I / TS · CRS</span>
                </div>
                <div class="sum-subsplit">
                    <div>
                        <div class="sum-sub-title">${L('TIPOLOGIA TASK', 'TASK TYPES', 'TIPOS DE TAREA')}</div>
                        ${renderSummaryBarList(rep.by_task_type, 'var(--ok)', L('Nessun dato', 'No data', 'Sin datos'))}
                    </div>
                    <div>
                        <div class="sum-sub-title">${L('PRIVILEGIO / RUOLO', 'PRIVILEGE / ROLE', 'PRIVILEGIO / ROL')}</div>
                        ${renderSummaryBarList(rep.by_privilege, 'var(--cx)', L('Nessun dato', 'No data', 'Sin datos'))}
                    </div>
                </div>
            </div>

            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label">${L('ANDAMENTO MENSILE ATTIVITÀ', 'MONTHLY ACTIVITY TIMELINE', 'ACTIVIDAD MENSUAL')}</span>
                    <span class="dim-small">${rep.active_months || 0} ${L('MESI', 'MONTHS', 'MESES')}</span>
                </div>
                ${renderSummaryMonthChart(rep.by_month)}
            </div>

            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label">${L('FLOTTA & CERTIFYING STAFF', 'AIRCRAFT FLEET & ASSESSORS', 'FLOTA Y PERSONAL CERTIFICADOR')}</span>
                    <span class="dim-small">${L('CLICCA AEROMOBILE PER FILTRARE', 'CLICK AIRCRAFT TO FILTER', 'CLIC EN AERONAVE PARA FILTRAR')}</span>
                </div>
                <div class="sum-table-wrap">
                    <table class="sum-mini-table">
                        <thead>
                            <tr>
                                <th>${L('AEROMOBILE / MOTORE', 'AIRCRAFT / ENGINE', 'AERONAVE / MOTOR')}</th>
                                <th style="text-align:right;">REG</th>
                                <th style="text-align:right;">ATA</th>
                                <th style="text-align:right;">TASK</th>
                                <th style="text-align:right;">${L('ORE', 'HRS', 'HRS')}</th>
                            </tr>
                        </thead>
                        <tbody>${acRowsHtml}</tbody>
                    </table>
                </div>
                ${topRegsHtml ? `
                    <div class="sum-regs-row">
                        <span class="dim-small">${L('MARCHE TOP:', 'TOP REGS:', 'MATRÍCULAS TOP:')}</span>
                        ${topRegsHtml}
                    </div>
                ` : ''}
                ${assessorRowsHtml ? `
                    <div class="sum-sub-title" style="margin-top:12px;">${L('VERIFICATO DA / ASSESSORS', 'VERIFIED BY / ASSESSORS', 'VERIFICADO POR / ASSESSORS')}</div>
                    <div class="sum-table-wrap">
                        <table class="sum-mini-table">
                            <thead>
                                <tr>
                                    <th>ASSESSOR</th>
                                    <th style="text-align:right;">TASK</th>
                                    <th style="text-align:right;">${L('ORE', 'HRS', 'HRS')}</th>
                                </tr>
                            </thead>
                            <tbody>${assessorRowsHtml}</tbody>
                        </table>
                    </div>
                ` : ''}
            </div>
        `;

        chartsEl.querySelectorAll('[data-sum-ac]').forEach(tr => {
            tr.addEventListener('click', () => {
                const ac = tr.dataset.sumAc;
                if (!ac || ac === 'Unspecified') return;
                state.summaryFilters.aircraft = (state.summaryFilters.aircraft === ac) ? 'ALL' : ac;
                fetchSummary();
            });
        });
    }

    // Visual 48-chapter ATA 100 Coverage Matrix
    const ataMap = new Map();
    for (const item of (rep.by_ata || [])) {
        ataMap.set(item.code, item);
    }

    const groupsOrder = ['AIRCRAFT GENERAL', 'AIRFRAME SYSTEMS', 'STRUCTURES', 'POWERPLANT'];
    const groupsHtml = groupsOrder.map(grp => {
        const chapters = ATA_CHAPTERS.filter(a => a.group === grp);
        const coveredInGrp = chapters.filter(a => ataMap.has(a.code)).length;
        const cells = chapters.map(a => {
            const cov = ataMap.get(a.code);
            const cnt = cov ? cov.count : 0;
            const hrs = cov ? cov.hours : 0;
            const lv = cnt === 0 ? 'lv0' : cnt <= 2 ? 'lv1' : cnt <= 5 ? 'lv2' : 'lv3';
            const titleTip = cnt > 0
                ? `ATA ${a.code} — ${a.title}\n${cnt} ${L('task', 'tasks', 'tareas')} · ${formatHours(hrs)} h (${L('clicca per aprire nel Logbook', 'click to open in Logbook', 'haz clic para abrir en el Logbook')})`
                : `ATA ${a.code} — ${a.title} (${L('nessuna task', 'no tasks logged', 'sin tareas')})`;
            return `
                <button type="button" class="sum-ata-cell ${lv}" data-sum-ata="${a.code}" ${cnt === 0 ? 'data-empty="1"' : ''} title="${esc(titleTip)}">
                    <div class="sum-ata-top">
                        <span class="sum-ata-code">${a.code}</span>
                        <span class="sum-ata-cnt tabular">${cnt > 0 ? `×${cnt}` : '—'}</span>
                    </div>
                    <div class="sum-ata-name">${esc(a.title)}</div>
                    <div class="sum-ata-hrs tabular">${cnt > 0 ? `${formatHours(hrs)} h` : ''}</div>
                </button>
            `;
        }).join('');

        return `
            <div class="sum-ata-group">
                <div class="sum-ata-group-head">
                    <span class="mono">${esc(localizedATAGroup(grp))}</span>
                    <span class="badge ${coveredInGrp > 0 ? 'badge-ok' : 'badge-dim'} tabular">${coveredInGrp}/${chapters.length}</span>
                </div>
                <div class="sum-ata-grid">${cells}</div>
            </div>
        `;
    }).join('');

    matrixEl.innerHTML = `
        <div class="panel-header" style="flex-wrap:wrap; gap:8px;">
            <div>
                <span class="panel-label">${L('GRIGLIA VISUALE COPERTURA CAPITOLI ATA 100', 'VISUAL ATA 100 CHAPTER COVERAGE GRID', 'CUADRÍCULA VISUAL DE COBERTURA ATA 100')}</span>
                <span class="dim-small" style="margin-left:8px;">${rep.distinct_atas || 0}/${totalATACh} (${rep.ata_coverage_pct || 0}%)</span>
            </div>
            <div class="sum-ata-legend">
                <span class="dim-small">${L('INTENSITÀ:', 'INTENSITY:', 'INTENSIDAD:')}</span>
                <span class="sum-ata-leg-chip lv0">0</span>
                <span class="sum-ata-leg-chip lv1">1–2</span>
                <span class="sum-ata-leg-chip lv2">3–5</span>
                <span class="sum-ata-leg-chip lv3">6+</span>
            </div>
        </div>
        <div class="dim-small" style="margin-bottom:10px;">
            ${L('Clicca un capitolo ATA coperto per filtrare direttamente le relative task nel registro Logbook.', 'Click any covered ATA chapter to jump straight to those filtered tasks in the Logbook register.', 'Haz clic en cualquier capítulo ATA cubierto para abrir directamente esas tareas filtradas en el registro del Logbook.')}
        </div>
        ${groupsHtml}
    `;

    matrixEl.querySelectorAll('[data-sum-ata]').forEach(btn => {
        if (btn.dataset.empty === '1') return;
        btn.addEventListener('click', () => {
            const code = btn.dataset.sumAta;
            state.filters.ata = code;
            state.filters.missing = 'NONE';
            state.filters.category = state.summaryFilters.category || 'ALL';
            state.filters.from = state.summaryFilters.from || '';
            state.filters.to = state.summaryFilters.to || '';
            state.filters.q = (state.summaryFilters.aircraft && state.summaryFilters.aircraft !== 'ALL')
                ? state.summaryFilters.aircraft.replace(/\s*\([^)]*\)\s*$/, '').trim()
                : '';

            const searchEl = document.getElementById('lb-search');
            const fromEl = document.getElementById('lb-from');
            const toEl = document.getElementById('lb-to');
            if (searchEl) searchEl.value = state.filters.q;
            if (fromEl) fromEl.value = state.filters.from;
            if (toEl) toEl.value = state.filters.to;

            state.activeTab = 'entries';
            applyActiveTab();
            renderTelemetry();
            renderFilterPills();
            fetchEntries();
        });
    });
}

function jumpToRegisterFromSummary(missingField = 'ANY') {
    state.filters.ata = 'ALL';
    state.filters.job_type = 'ALL';
    state.filters.category = state.summaryFilters.category || 'ALL';
    state.filters.from = state.summaryFilters.from || '';
    state.filters.to = state.summaryFilters.to || '';
    state.filters.q = (state.summaryFilters.aircraft && state.summaryFilters.aircraft !== 'ALL')
        ? state.summaryFilters.aircraft.replace(/\s*\([^)]*\)\s*$/, '').trim()
        : '';
    state.filters.missing = missingField || 'ANY';

    const searchEl = document.getElementById('lb-search');
    const fromEl = document.getElementById('lb-from');
    const toEl = document.getElementById('lb-to');
    if (searchEl) searchEl.value = state.filters.q;
    if (fromEl) fromEl.value = state.filters.from;
    if (toEl) toEl.value = state.filters.to;

    state.activeTab = 'entries';
    applyActiveTab();
    renderTelemetry();
    renderFilterPills();
    fetchEntries();
}

function renderSummaryPreCheck() {
    const el = document.getElementById('sum-precheck');
    if (!el) return;
    const qc = state.summary?.quality_check;
    if (!qc || !qc.total_checked) {
        el.innerHTML = '';
        return;
    }

    const personalMode = loadHideStampPref();
    const incCount = personalMode ? (qc.incomplete_without_verified || 0) : (qc.incomplete_tasks || 0);

    if (incCount === 0) {
        const optNote = (personalMode && qc.missing_verified > 0)
            ? L(
                `Modalità personale · ${qc.missing_verified} senza Verified By (opzionale)`,
                `Personal mode · ${qc.missing_verified} without Verified By (optional)`,
                `Modo personal · ${qc.missing_verified} sin Verified By (opcional)`
            )
            : L(
                'Verified By, Work Order, ATA e durata completi.',
                'Verified By, Work Order, ATA and duration complete.',
                'Verified By, Work Order, ATA y duración completos.'
            );
        el.innerHTML = `
            <div class="lb-precheck is-ok">
                <div class="lb-precheck-head">
                    <span class="lb-precheck-title text-ok">✓ PRE-EXPORT CHECK · ${qc.total_checked} ${L('TASK PRONTE PER PDF', 'TASKS READY FOR PDF', 'TAREAS LISTAS PARA PDF')}</span>
                    <span class="dim-small">${esc(optNote)}</span>
                </div>
            </div>
        `;
        return;
    }

    const chips = [
        qc.missing_verified > 0 ? `<button type="button" class="lb-pc-chip ${personalMode ? 'is-opt' : ''}" data-sum-pc-field="verified">Verified By: <strong>${qc.missing_verified}</strong>${personalMode ? ` <small>(${L('opz.', 'opt.', 'opc.')})</small>` : ''}</button>` : '',
        qc.missing_work_order > 0 ? `<button type="button" class="lb-pc-chip" data-sum-pc-field="wo">Work Order: <strong>${qc.missing_work_order}</strong></button>` : '',
        qc.missing_ata > 0 ? `<button type="button" class="lb-pc-chip" data-sum-pc-field="ata">ATA: <strong>${qc.missing_ata}</strong></button>` : '',
        qc.zero_duration > 0 ? `<button type="button" class="lb-pc-chip" data-sum-pc-field="duration">${L('Durata 0h', 'Duration 0h', 'Duración 0h')}: <strong>${qc.zero_duration}</strong></button>` : '',
    ].filter(Boolean).join('');

    el.innerHTML = `
        <div class="lb-precheck is-warn">
            <div class="lb-precheck-head">
                <span class="lb-precheck-title text-warn">⚠ PRE-EXPORT CHECK · ${incCount}/${qc.total_checked} ${L('TASK CON CAMPI MANCANTI', 'TASKS WITH MISSING FIELDS', 'TAREAS CON CAMPOS FALTANTES')}</span>
                <button type="button" class="btn-ghost btn-sm" id="sum-pc-jump">🔎 ${L('VERIFICA NEL REGISTRO', 'REVIEW IN REGISTER', 'REVISAR EN REGISTRO')} →</button>
            </div>
            ${chips ? `<div class="lb-precheck-chips">${chips}</div>` : ''}
        </div>
    `;

    el.querySelector('#sum-pc-jump')?.addEventListener('click', () => jumpToRegisterFromSummary('ANY'));
    el.querySelectorAll('[data-sum-pc-field]').forEach(btn => {
        btn.addEventListener('click', () => jumpToRegisterFromSummary(btn.dataset.sumPcField));
    });
}

function renderFilterPills() {
    const el = document.getElementById('lb-pills');
    if (!el) return;

    const dynCats = (state.stats?.suggestions?.categories || []);
    const cats = Array.from(new Set(['Mech', 'B1.1', 'B2', 'A', 'C', ...dynCats]));
    const dynJobs = (state.stats?.suggestions?.job_types || []);
    const jobs = Array.from(new Set(['Line', 'Base', 'Workshop', ...dynJobs]));
    const audit = auditLogbookEntries(state.rawEntries);
    const missMode = state.filters.missing || 'NONE';

    const hasActive = state.filters.q || state.filters.category !== 'ALL' ||
        state.filters.job_type !== 'ALL' || state.filters.ata !== 'ALL' ||
        state.filters.from || state.filters.to || missMode !== 'NONE';

    el.innerHTML = `
        <button type="button" class="toggle-btn ${state.filters.category === 'ALL' ? 'active' : ''}" data-f-cat="ALL">${esc(t('lb_all'))}</button>
        ${cats.map(c => `<button type="button" class="toggle-btn ${state.filters.category === c ? 'active' : ''}" data-f-cat="${esc(c)}">${esc(c)}</button>`).join('')}
        <span class="filter-divider"></span>
        ${jobs.map(j => `<button type="button" class="toggle-btn ${state.filters.job_type === j ? 'active' : ''}" data-color="warn" data-f-job="${esc(j)}">${esc(j)}</button>`).join('')}
        ${(audit.incompleteCount > 0 || missMode !== 'NONE') ? `
            <span class="filter-divider"></span>
            <button type="button" class="toggle-btn ${missMode !== 'NONE' ? 'active' : ''}" data-color="warn" id="lb-toggle-missing" title="${L('Filtra task con campi mancanti prima di esportare il PDF ENAC/EASA', 'Filter tasks with missing fields before ENAC/EASA PDF export', 'Filtrar tareas con campos faltantes antes de exportar el PDF ENAC/EASA')}">
                ⚠ ${L('INCOMPLETI', 'INCOMPLETE', 'INCOMPLETAS')} (${audit.incompleteCount})
            </button>
        ` : ''}
        ${state.filters.ata !== 'ALL' ? `
            <span class="filter-divider"></span>
            <button type="button" class="toggle-btn active" data-color="ok" id="lb-clear-ata">ATA ${esc(state.filters.ata)} ✕</button>
        ` : ''}
        ${hasActive ? `<button type="button" class="btn-ghost btn-sm" id="lb-reset-filters" style="margin-left:auto;">${esc(t('lb_reset_filters'))}</button>` : ''}
        ${missMode !== 'NONE' ? `
            <div class="lb-audit-subbar">
                <span class="dim-small" style="margin-right:2px;">PRE-EXPORT CHECK:</span>
                <button type="button" class="toggle-btn ${missMode === 'ANY' ? 'active' : ''}" data-color="warn" data-f-miss="ANY">${L('TUTTI', 'ALL', 'TODOS')} (${audit.incompleteCount})</button>
                <button type="button" class="toggle-btn ${missMode === 'verified' ? 'active' : ''}" data-color="warn" data-f-miss="verified">VERIFIED BY (${audit.missingVerified})</button>
                <button type="button" class="toggle-btn ${missMode === 'wo' ? 'active' : ''}" data-color="warn" data-f-miss="wo">WORK ORDER (${audit.missingWO})</button>
                <button type="button" class="toggle-btn ${missMode === 'ata' ? 'active' : ''}" data-color="warn" data-f-miss="ata">ATA (${audit.missingATA})</button>
                <button type="button" class="toggle-btn ${missMode === 'duration' ? 'active' : ''}" data-color="warn" data-f-miss="duration">0h (${audit.zeroDuration})</button>
                <button type="button" class="btn-ghost btn-sm" id="lb-clear-missing" style="margin-left:auto;">✕ ${L('CHIUDI CHECK', 'CLEAR CHECK', 'CERRAR CHECK')}</button>
            </div>
        ` : ''}
    `;

    el.querySelectorAll('[data-f-cat]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.filters.category = btn.dataset.fCat;
            renderFilterPills();
            fetchEntries();
        });
    });
    el.querySelectorAll('[data-f-job]').forEach(btn => {
        btn.addEventListener('click', () => {
            const j = btn.dataset.fJob;
            state.filters.job_type = state.filters.job_type === j ? 'ALL' : j;
            renderFilterPills();
            fetchEntries();
        });
    });
    el.querySelector('#lb-toggle-missing')?.addEventListener('click', () => {
        state.filters.missing = state.filters.missing === 'NONE' ? 'ANY' : 'NONE';
        applyMissingFilter(true);
    });
    el.querySelectorAll('[data-f-miss]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.filters.missing = btn.dataset.fMiss;
            applyMissingFilter(true);
        });
    });
    el.querySelector('#lb-clear-missing')?.addEventListener('click', () => {
        state.filters.missing = 'NONE';
        applyMissingFilter(true);
    });
    el.querySelector('#lb-clear-ata')?.addEventListener('click', () => {
        state.filters.ata = 'ALL';
        renderTelemetry();
        renderFilterPills();
        fetchEntries();
    });
    el.querySelector('#lb-reset-filters')?.addEventListener('click', () => {
        state.filters = { q: '', category: 'ALL', job_type: 'ALL', ata: 'ALL', from: '', to: '', sort: 'date_desc', missing: 'NONE' };
        document.getElementById('lb-search').value = '';
        document.getElementById('lb-from').value = '';
        document.getElementById('lb-to').value = '';
        document.getElementById('lb-sort').value = 'date_desc';
        renderTelemetry();
        renderFilterPills();
        fetchEntries();
    });
}

function renderSelectionBar() {
    const bar = document.getElementById('lb-selection-bar');
    if (!bar) return;
    if (state.selected.size === 0) {
        bar.innerHTML = '';
        return;
    }
    const allSelected = state.entries.length > 0 && state.entries.every(e => state.selected.has(e.id));
    bar.innerHTML = `
        <div class="selection-bar">
            <span class="text-label"><strong>${state.selected.size}</strong> ${esc(t('lb_selected_msg'))}</span>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
                ${!allSelected && state.entries.length > state.selected.size ? `<button type="button" class="btn-ghost btn-sm" id="lb-sel-all">${L('SELEZIONA TUTTE', 'SELECT ALL', 'SELECCIONAR TODAS')} (${state.entries.length})</button>` : ''}
                <button type="button" class="btn-amber btn-sm" id="lb-sel-pdf">${esc(t('lb_export_selected'))}</button>
                <button type="button" class="btn-danger btn-sm" id="lb-sel-delete">✕ ${L('ELIMINA SELEZIONATE', 'DELETE SELECTED', 'ELIMINAR SELECCIONADAS')} (${state.selected.size})</button>
                <button type="button" class="btn-ghost btn-sm" id="lb-sel-clear">${esc(t('lb_clear_sel'))}</button>
            </div>
        </div>
    `;
    document.getElementById('lb-sel-all')?.addEventListener('click', () => {
        state.entries.forEach(e => state.selected.add(e.id));
        renderList();
    });
    document.getElementById('lb-sel-pdf')?.addEventListener('click', () => openExportPDFModal('selected'));
    document.getElementById('lb-sel-delete')?.addEventListener('click', () => {
        const ids = Array.from(state.selected);
        if (ids.length > 0) confirmBulkDeleteEntries(ids);
    });
    document.getElementById('lb-sel-clear')?.addEventListener('click', () => {
        state.selected.clear();
        renderList();
    });
}

function renderList(scrollToTop = false) {
    renderSelectionBar();

    const statusEl = document.getElementById('lb-status-bar');
    const container = document.getElementById('lb-list-container');
    if (!container) return;

    const totalCount = state.entries.length;
    const perPage = state.pageSize === 'all' ? Math.max(1, totalCount) : (parseInt(state.pageSize, 10) || 25);
    const totalPages = Math.max(1, Math.ceil(totalCount / perPage));
    if (state.page > totalPages) state.page = totalPages;
    if (state.page < 1) state.page = 1;

    const startIdx = state.pageSize === 'all' ? 0 : (state.page - 1) * perPage;
    const endIdx = state.pageSize === 'all' ? totalCount : Math.min(totalCount, startIdx + perPage);
    const pageEntries = state.entries.slice(startIdx, endIdx);

    const totalHoursVisible = state.entries.reduce((acc, e) => acc + Number(e.duration || 0), 0);
    const allChecked = totalCount > 0 && state.entries.every(e => state.selected.has(e.id));
    const pageChecked = pageEntries.length > 0 && pageEntries.every(e => state.selected.has(e.id));
    const pageSomeChecked = !pageChecked && pageEntries.some(e => state.selected.has(e.id));
    const showSizePicker = totalCount > 25 || state.pageSize !== '25';

    const pageSizeOptionsHTML = `
        <option value="25" ${state.pageSize === '25' ? 'selected' : ''}>25 / ${L('pag', 'pg', 'pág')}</option>
        <option value="50" ${state.pageSize === '50' ? 'selected' : ''}>50 / ${L('pag', 'pg', 'pág')}</option>
        <option value="100" ${state.pageSize === '100' ? 'selected' : ''}>100 / ${L('pag', 'pg', 'pág')}</option>
        <option value="all" ${state.pageSize === 'all' ? 'selected' : ''}>${L('Tutte', 'All', 'Todas')}</option>
    `;

    if (statusEl) {
        const rangeInfo = totalPages > 1
            ? ` · <span class="dim">${startIdx + 1}–${endIdx} (${L('pag.', 'pg.', 'pág.')} ${state.page}/${totalPages})</span>`
            : '';
        statusEl.innerHTML = `
            <span><strong class="text-label">${totalCount}</strong> ${esc(t('lb_visible'))} · <strong class="text-warn">${formatHours(totalHoursVisible)} h</strong>${rangeInfo}</span>
            <span style="display:inline-flex; align-items:center; gap:8px; flex-wrap:wrap;">
                ${showSizePicker ? `<select id="lb-status-pagesize" class="lb-pager-select" aria-label="${L('Task per pagina', 'Tasks per page', 'Tareas por página')}">${pageSizeOptionsHTML}</select>` : ''}
                ${totalCount > 0 ? `<button type="button" class="btn-ghost btn-sm" id="lb-status-sel-toggle" style="padding:2px 8px; font-size:9.5px;">${allChecked ? L('☐ DESELEZIONA TUTTE', '☐ UNSELECT ALL', '☐ DESELECCIONAR TODAS') : `${L('☑ SELEZIONA TUTTE', '☑ SELECT ALL', '☑ SELECCIONAR TODAS')}${totalPages > 1 ? ` (${totalCount})` : ''}`}</button>` : ''}
                <span>${state.stats ? `${L('TOTALE ARCHIVIO', 'ARCHIVE TOTAL', 'TOTAL ARCHIVO')}: ${state.stats.total_entries}` : ''}</span>
            </span>
        `;
        document.getElementById('lb-status-pagesize')?.addEventListener('change', (ev) => {
            state.pageSize = ev.target.value;
            state.page = 1;
            savePageSize(state.pageSize);
            renderList();
        });
        document.getElementById('lb-status-sel-toggle')?.addEventListener('click', () => {
            if (allChecked) {
                state.selected.clear();
            } else {
                state.entries.forEach(e => state.selected.add(e.id));
            }
            renderList();
        });
    }

    if (totalCount === 0) {
        if (state.filters.missing && state.filters.missing !== 'NONE' && state.rawEntries.length > 0) {
            container.innerHTML = `
                <div class="empty-state" style="border-color:var(--ok);">
                    <div class="mono text-ok" style="font-size:12px; font-weight:700; margin-bottom:6px;">
                        ✓ ${L('NESSUNA TASK INCOMPLETA IN QUESTO CONTROLLO', 'NO INCOMPLETE TASKS IN THIS CHECK', 'NO HAY TAREAS INCOMPLETAS EN ESTA COMPROBACIÓN')}
                    </div>
                    <div class="dim-small" style="margin-bottom:10px;">
                        ${L('Tutti i campi verificati sono completi per le task nel filtro corrente.', 'All checked fields are complete for the tasks in the current filter.', 'Todos los campos comprobados están completos para las tareas del filtro actual.')}
                    </div>
                    <button type="button" class="btn-ghost btn-sm" id="lb-empty-clear-missing">${L('MOSTRA TUTTE LE TASK', 'SHOW ALL TASKS', 'MOSTRAR TODAS LAS TAREAS')} (${state.rawEntries.length})</button>
                </div>
            `;
            document.getElementById('lb-empty-clear-missing')?.addEventListener('click', () => {
                state.filters.missing = 'NONE';
                applyMissingFilter(true);
            });
            return;
        }
        container.innerHTML = `<div class="empty-state">${esc(t('lb_empty'))}</div>`;
        return;
    }

    const tableRows = pageEntries.map(e => {
        const isSel = state.selected.has(e.id);
        const subMeta = [
            e.task_type ? `<span class="badge">${esc(e.task_type)}</span>` : '',
            e.privilege ? `<span class="badge badge-dim">${esc(e.privilege)}</span>` : '',
            e.station ? `<span class="badge badge-dim">${esc(e.station)}</span>` : '',
            e.notes ? `<span title="${esc(e.notes)}">📝 ${esc(e.notes.slice(0, 48))}${e.notes.length > 48 ? '…' : ''}</span>` : '',
        ].filter(Boolean).join('');

        return `
            <tr class="${isSel ? 'selected' : ''}" data-row-id="${e.id}">
                <td style="width:30px;">
                    <input type="checkbox" class="row-checkbox" data-sel-id="${e.id}" ${isSel ? 'checked' : ''} aria-label="${L('Seleziona task', 'Select task', 'Seleccionar tarea')}">
                </td>
                <td class="td-mono">${formatDateIT(e.date)}</td>
                <td>
                    <div class="td-mono">${esc(e.aircraft_type || '—')}</div>
                    <div class="td-mono text-label" style="font-size:10.5px; margin-top:2px;">${esc(e.reg_marks || '—')}</div>
                </td>
                <td class="td-ata">${esc(e.ata || '—')}</td>
                <td class="td-task">
                    <div>${esc(e.task_detail)}</div>
                    ${subMeta ? `<div class="td-task-sub">${subMeta}</div>` : ''}
                </td>
                <td class="td-mono">
                    ${e.category ? `<span class="badge">${esc(e.category)}</span>` : '—'}
                    <div class="dim" style="font-size:10px; margin-top:3px;">${esc(e.job_type || '—')}</div>
                </td>
                <td class="td-mono">${esc(e.work_order || '—')}</td>
                <td class="td-mono text-warn tabular">${e.duration ? `${formatHours(e.duration)} h` : '—'}</td>
                <td class="td-verified">${esc(e.verified_by || '—')}</td>
                <td class="td-actions">
                    <div class="td-actions-inner">
                        <button type="button" class="btn-icon" data-edit="${e.id}" title="${L('Modifica', 'Edit', 'Editar')}">✎</button>
                        <button type="button" class="btn-icon" data-clone="${e.id}" title="${L('Duplica', 'Duplicate', 'Duplicar')}">⧉</button>
                        <button type="button" class="btn-icon danger" data-del="${e.id}" title="${L('Elimina', 'Delete', 'Eliminar')}">✕</button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');

    const cardsHtml = pageEntries.map(e => {
        const isSel = state.selected.has(e.id);
        return `
            <article class="lb-card ${isSel ? 'selected' : ''}">
                <div class="lb-card-top">
                    <div class="lb-card-top-left">
                        <input type="checkbox" class="row-checkbox" data-sel-id="${e.id}" ${isSel ? 'checked' : ''} aria-label="${L('Seleziona task', 'Select task', 'Seleccionar tarea')}">
                        <span class="lb-card-ata">ATA ${esc(e.ata || '--')}</span>
                        <span class="lb-card-date">${formatDateIT(e.date)}</span>
                        ${e.reg_marks ? `<span class="lb-card-reg">${esc(e.reg_marks)}</span>` : ''}
                    </div>
                    <div style="display:flex; gap:5px; align-items:center;">
                        ${e.category ? `<span class="badge">${esc(e.category)}</span>` : ''}
                        ${e.job_type ? `<span class="badge badge-warn">${esc(e.job_type)}</span>` : ''}
                    </div>
                </div>
                <div class="lb-card-detail">${esc(e.task_detail)}</div>
                <div class="lb-card-meta">
                    <div class="lb-card-meta-item"><span>AIRCRAFT / ENGINE</span>${esc(e.aircraft_type || '—')}</div>
                    <div class="lb-card-meta-item"><span>WORK ORDER</span>${esc(e.work_order || '—')}</div>
                    <div class="lb-card-meta-item"><span>DURATION</span>${e.duration ? `${formatHours(e.duration)} h` : '—'}</div>
                    <div class="lb-card-meta-item"><span>VERIFIED BY</span>${esc(e.verified_by || '—')}</div>
                </div>
                <div class="lb-card-actions">
                    <button type="button" class="btn-ghost btn-sm" data-edit="${e.id}">✎ ${L('MODIFICA', 'EDIT', 'EDITAR')}</button>
                    <button type="button" class="btn-ghost btn-sm" data-clone="${e.id}">⧉ ${L('CLONA', 'CLONE', 'CLONAR')}</button>
                    <button type="button" class="btn-danger btn-sm" data-del="${e.id}">✕</button>
                </div>
            </article>
        `;
    }).join('');

    const pageJumpOptions = totalPages > 1
        ? Array.from({ length: totalPages }, (_, idx) => {
            const p = idx + 1;
            return `<option value="${p}" ${p === state.page ? 'selected' : ''}>${L('Pag.', 'Pg.', 'Pág.')} ${p} / ${totalPages}</option>`;
        }).join('')
        : '';

    const pagerHtml = (totalPages > 1 || showSizePicker) ? `
        <nav class="lb-pager" aria-label="${L('Paginazione Logbook', 'Logbook pagination', 'Paginación del Logbook')}">
            <div class="lb-pager-info mono tabular">
                ${L('MOSTRATE', 'SHOWING', 'MOSTRANDO')} <strong>${startIdx + 1}–${endIdx}</strong> ${L('DI', 'OF', 'DE')} <strong>${totalCount}</strong>
            </div>
            ${totalPages > 1 ? `
                <div class="lb-pager-controls">
                    <button type="button" class="btn-ghost btn-sm" id="lb-pg-first" ${state.page <= 1 ? 'disabled' : ''} aria-label="${L('Prima pagina', 'First page', 'Primera página')}">«</button>
                    <button type="button" class="btn-ghost btn-sm" id="lb-pg-prev" ${state.page <= 1 ? 'disabled' : ''}>‹ ${L('PREC', 'PREV', 'ANT')}</button>
                    <select id="lb-pg-jump" class="lb-pager-select tabular" aria-label="${L('Vai alla pagina', 'Jump to page', 'Ir a la página')}">${pageJumpOptions}</select>
                    <button type="button" class="btn-ghost btn-sm" id="lb-pg-next" ${state.page >= totalPages ? 'disabled' : ''}>${L('SUCC', 'NEXT', 'SIG')} ›</button>
                    <button type="button" class="btn-ghost btn-sm" id="lb-pg-last" ${state.page >= totalPages ? 'disabled' : ''} aria-label="${L('Ultima pagina', 'Last page', 'Última página')}">»</button>
                </div>
            ` : ''}
            <div class="lb-pager-size">
                <select id="lb-pg-size" class="lb-pager-select" aria-label="${L('Task per pagina', 'Tasks per page', 'Tareas por página')}">${pageSizeOptionsHTML}</select>
            </div>
        </nav>
    ` : '';

    container.innerHTML = `
        <div class="lb-table-wrap">
            <table class="lb-table">
                <thead>
                    <tr>
                        <th><input type="checkbox" class="row-checkbox" id="lb-check-all" ${pageChecked ? 'checked' : ''} aria-label="${L('Seleziona pagina corrente', 'Select current page', 'Seleccionar página actual')}"></th>
                        <th>DATE</th>
                        <th>AIRCRAFT / REG</th>
                        <th>ATA</th>
                        <th>TASK DETAIL</th>
                        <th>CAT / JOB</th>
                        <th>WORK ORDER</th>
                        <th>DUR.</th>
                        <th>VERIFIED BY</th>
                        <th style="text-align:right;">${L('AZIONI', 'ACTIONS', 'ACCIONES')}</th>
                    </tr>
                </thead>
                <tbody>${tableRows}</tbody>
            </table>
        </div>
        <div class="lb-cards">${cardsHtml}</div>
        ${pagerHtml}
    `;

    const checkAllEl = document.getElementById('lb-check-all');
    if (checkAllEl) {
        checkAllEl.indeterminate = pageSomeChecked;
        checkAllEl.addEventListener('change', (ev) => {
            if (ev.target.checked) {
                pageEntries.forEach(e => state.selected.add(e.id));
            } else {
                pageEntries.forEach(e => state.selected.delete(e.id));
            }
            renderList();
        });
    }

    const goPage = (p) => {
        const clamped = Math.max(1, Math.min(totalPages, p));
        if (clamped === state.page) return;
        state.page = clamped;
        renderList(true);
    };
    document.getElementById('lb-pg-first')?.addEventListener('click', () => goPage(1));
    document.getElementById('lb-pg-prev')?.addEventListener('click', () => goPage(state.page - 1));
    document.getElementById('lb-pg-next')?.addEventListener('click', () => goPage(state.page + 1));
    document.getElementById('lb-pg-last')?.addEventListener('click', () => goPage(totalPages));
    document.getElementById('lb-pg-jump')?.addEventListener('change', (ev) => goPage(Number(ev.target.value)));
    document.getElementById('lb-pg-size')?.addEventListener('change', (ev) => {
        state.pageSize = ev.target.value;
        state.page = 1;
        savePageSize(state.pageSize);
        renderList(true);
    });

    if (scrollToTop) {
        const anchor = document.getElementById('lb-status-bar') || container;
        anchor?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    container.querySelectorAll('[data-sel-id]').forEach(cb => {
        cb.addEventListener('change', () => {
            const id = Number(cb.dataset.selId);
            if (cb.checked) state.selected.add(id);
            else state.selected.delete(id);
            renderList();
        });
    });

    container.querySelectorAll('[data-edit]').forEach(btn => {
        btn.addEventListener('click', () => {
            const entry = state.entries.find(e => e.id === Number(btn.dataset.edit));
            if (entry) openEntryModal(entry, 'edit');
        });
    });
    container.querySelectorAll('[data-clone]').forEach(btn => {
        btn.addEventListener('click', () => {
            const entry = state.entries.find(e => e.id === Number(btn.dataset.clone));
            if (entry) openEntryModal(entry, 'clone');
        });
    });
    container.querySelectorAll('[data-del]').forEach(btn => {
        btn.addEventListener('click', () => {
            const entry = state.entries.find(e => e.id === Number(btn.dataset.del));
            if (entry) openDeleteModal(entry);
        });
    });
}

function openEntryModal(entry, mode = 'new', opts = {}) {
    const user = currentCtx?.user || {};
    const sug = state.stats?.suggestions || {};
    const isEdit = mode === 'edit' && entry;
    const isClone = mode === 'clone' && entry;
    const isPrefill = mode === 'prefill' && entry;

    const defaults = isEdit ? { ...entry } : isClone ? {
        ...entry,
        id: null,
        date: todayISO(),
        work_order: '',
    } : {
        date: todayISO(),
        aircraft_type: (isPrefill && entry.aircraft_type) || user.default_aircraft || (state.aircraft[0]?.label) || (sug.aircraft_types && sug.aircraft_types[0]) || '',
        reg_marks: (isPrefill && entry.reg_marks) || '',
        task_detail: (isPrefill && entry.task_detail) || '',
        category: user.default_category || 'B1.1',
        job_type: user.default_job_type || 'Line',
        ata: (isPrefill && entry.ata) || (state.filters.ata !== 'ALL' ? state.filters.ata : ''),
        work_order: '',
        duration: '',
        verified_by: '',
        task_type: '',
        privilege: 'Performed',
        station: '',
        notes: '',
    };

    const title = isEdit ? t('modal_edit_title') : isClone ? t('modal_clone_title') : t('modal_new_title');
    const savedLabels = state.aircraft.map(a => a.label);
    const hasSaved = savedLabels.length > 0;
    let defaultVal = defaults.aircraft_type || '';
    if (defaultVal && !defaultVal.includes('(') && hasSaved) {
        const matches = state.aircraft.filter(a => a.engine_type && a.aircraft_model.toUpperCase() === defaultVal.toUpperCase());
        if (matches.length === 1) {
            defaultVal = matches[0].label;
        }
    }
    const isCustomInitial = (!hasSaved) || (defaultVal !== '' && !savedLabels.includes(defaultVal));
    const dropdownOptions = savedLabels.map(lbl =>
        `<option value="${esc(lbl)}" ${defaultVal === lbl ? 'selected' : ''}>${esc(lbl)}</option>`
    ).join('');
    const savedAssessorLabels = state.assessors.map(a => a.label);
    const hasSavedAssessors = savedAssessorLabels.length > 0;
    const defaultVerifiedVal = defaults.verified_by || '';
    const isCustomVerifiedInitial = (!hasSavedAssessors) || (defaultVerifiedVal !== '' && !savedAssessorLabels.includes(defaultVerifiedVal));
    const assessorDropdownOptions = savedAssessorLabels.map(lbl =>
        `<option value="${esc(lbl)}" ${defaultVerifiedVal === lbl ? 'selected' : ''}>${esc(lbl)}</option>`
    ).join('');
    const aircraftOptions = Array.from(new Set([...savedLabels, ...(sug.aircraft_types || []), ...COMMON_AIRCRAFT]));
    const regOptions = sug.reg_marks || [];
    const verifiedOptions = Array.from(new Set([...savedAssessorLabels, ...(sug.verified_bys || [])]));
    const stationOptions = sug.stations || [];
    const ataObj = lookupATA(defaults.ata);

    openModal(`
        <div class="modal-card">
            <div class="modal-header">
                <span class="panel-label" style="margin:0;">${esc(title)}</span>
                <button type="button" class="btn-icon" id="modal-close-x">✕</button>
            </div>
            <form id="entry-form" style="display:flex; flex-direction:column; flex:1; min-height:0;">
                <div class="modal-body">
                    <div class="form-grid-3">
                        <div class="field-group">
                            <label class="field-label" for="f-date">DATE *</label>
                            <input type="date" id="f-date" class="field-input" required value="${esc(defaults.date)}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="f-reg">REG MARKS</label>
                            <input type="text" id="f-reg" list="dl-regs" class="field-input" placeholder="EC-MTD" value="${esc(defaults.reg_marks)}" style="text-transform:uppercase;">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="f-ata">ATA <span class="field-hint" id="f-ata-hint">${esc(ataObj ? ataObj.title.slice(0, 18) : '')}</span></label>
                            <input type="text" id="f-ata" list="dl-atas" class="field-input" placeholder="23" value="${esc(defaults.ata)}">
                        </div>
                    </div>

                    <div class="form-grid-2" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="f-aircraft-select">AIRCRAFT / ENGINE TYPE <span class="field-hint">${hasSaved ? L(`${savedLabels.length} in flotta`, `${savedLabels.length} saved`, `${savedLabels.length} en flota`) : L('gestisci in tab Aeromobili', 'manage in Aircraft tab', 'gestionar en pestaña Aeronaves')}</span></label>
                            <select id="f-aircraft-select" class="field-select">
                                <option value="" ${!defaultVal && !isCustomInitial ? 'selected' : ''}>${L('— Seleziona aeromobile —', '— Select aircraft —', '— Seleccionar aeronave —')}</option>
                                ${dropdownOptions}
                                <option value="__custom__" ${isCustomInitial ? 'selected' : ''}>${L('✎ Altro / Inserimento manuale...', '✎ Other / Manual entry...', '✎ Otra / Entrada manual...')}</option>
                            </select>
                            <div id="f-aircraft-custom-wrap" class="${isCustomInitial ? '' : 'hidden'}" style="margin-top:6px;">
                                <input type="text" id="f-aircraft-custom" list="dl-aircraft" class="field-input" placeholder="${L('es.', 'e.g.', 'ej.')} Airbus A320-200 (CFM56-5B)" value="${isCustomInitial ? esc(defaultVal) : ''}">
                                <label class="check-row" style="margin-top:6px; font-size:10px; color:var(--dim);">
                                    <input type="checkbox" id="f-aircraft-save-fleet">
                                    <span>${L('Salva anche nella lista Aeromobili', 'Also save to Aircraft list', 'Guardar también en la lista de Aeronaves')}</span>
                                </label>
                            </div>
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="f-wo">WORK ORDER NUMBER</label>
                            <input type="text" id="f-wo" class="field-input" placeholder="381011201" value="${esc(defaults.work_order)}">
                        </div>
                    </div>

                    <div class="field-group" style="margin-top:10px;">
                        <label class="field-label" for="f-detail">TASK DETAIL * <span class="field-hint">AMM / SB / DOA / IPC ref.</span></label>
                        <textarea id="f-detail" class="field-textarea" required rows="3" placeholder="REMOVAL OF ... PERFORMED IAW AMM / DOA MOD ...">${esc(defaults.task_detail)}</textarea>
                    </div>

                    <div class="form-grid-3" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="f-cat">CATEGORY (A,B1,B2,C)</label>
                            <input type="text" id="f-cat" list="dl-cats" class="field-input" placeholder="B1.1" value="${esc(defaults.category)}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="f-job">JOB TYPE</label>
                            <input type="text" id="f-job" list="dl-jobs" class="field-input" placeholder="Line" value="${esc(defaults.job_type)}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="f-dur">DURATION (HOURS)</label>
                            <input type="number" id="f-dur" class="field-input" step="0.25" min="0" placeholder="2.5" value="${defaults.duration || ''}">
                        </div>
                    </div>

                    <div class="field-group" style="margin-top:10px;">
                        <label class="field-label" for="f-verified-select">VERIFIED BY (AUTH / AML) <span class="field-hint">${hasSavedAssessors ? L(`${savedAssessorLabels.length} salvati`, `${savedAssessorLabels.length} saved`, `${savedAssessorLabels.length} guardados`) : L('gestisci in tab Assessors', 'manage in Assessors tab', 'gestionar en pestaña Assessors')}</span></label>
                        <select id="f-verified-select" class="field-select">
                            <option value="" ${!defaultVerifiedVal && !isCustomVerifiedInitial ? 'selected' : ''}>${L('— Seleziona assessor —', '— Select assessor —', '— Seleccionar assessor —')}</option>
                            ${assessorDropdownOptions}
                            <option value="__custom__" ${isCustomVerifiedInitial ? 'selected' : ''}>${L('✎ Altro / Inserimento manuale...', '✎ Other / Manual entry...', '✎ Otro / Entrada manual...')}</option>
                        </select>
                        <div id="f-verified-custom-wrap" class="${isCustomVerifiedInitial ? '' : 'hidden'}" style="margin-top:6px;">
                            <input type="text" id="f-verified-custom" list="dl-verified" class="field-input" placeholder="${L('es.', 'e.g.', 'ej.')} Mario Rossi - IT.145.XXX.XX" value="${isCustomVerifiedInitial ? esc(defaultVerifiedVal) : ''}">
                            <label class="check-row" style="margin-top:6px; font-size:10px; color:var(--dim);">
                                <input type="checkbox" id="f-verified-save-list">
                                <span>${L('Salva anche nella lista Assessors', 'Also save to Assessors list', 'Guardar también en la lista de Assessors')}</span>
                            </label>
                        </div>
                    </div>

                    <details style="margin-top:12px; border-top:1px solid var(--line); padding-top:10px;" ${defaults.notes || defaults.station || defaults.task_type ? 'open' : ''}>
                        <summary class="mono dim" style="font-size:10px; letter-spacing:0.1em; cursor:pointer; margin-bottom:10px;">${L('CAMPI OPZIONALI INTERNI (NON STAMPATI SUL LOGBOOK PDF)', 'OPTIONAL INTERNAL FIELDS (NOT PRINTED ON LOGBOOK PDF)', 'CAMPOS OPCIONALES INTERNOS (NO SE IMPRIMEN EN EL LOGBOOK PDF)')}</summary>
                        <div class="form-grid-3">
                            <div class="field-group">
                                <label class="field-label" for="f-tasktype">TASK TYPE</label>
                                <select id="f-tasktype" class="field-select">
                                    <option value="">—</option>
                                    ${TASK_TYPES.map(tt => `<option value="${tt}" ${defaults.task_type === tt ? 'selected' : ''}>${tt}</option>`).join('')}
                                </select>
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="f-priv">PRIVILEGE</label>
                                <select id="f-priv" class="field-select">
                                    <option value="">—</option>
                                    ${PRIVILEGES.map(pr => `<option value="${pr}" ${defaults.privilege === pr ? 'selected' : ''}>${pr}</option>`).join('')}
                                </select>
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="f-station">STATION (IATA)</label>
                                <input type="text" id="f-station" list="dl-stations" class="field-input" placeholder="VRN" value="${esc(defaults.station)}" style="text-transform:uppercase;">
                            </div>
                        </div>
                        <div class="field-group" style="margin-top:10px;">
                            <label class="field-label" for="f-notes">INTERNAL NOTES</label>
                            <input type="text" id="f-notes" class="field-input" placeholder="${L('Appunti personali...', 'Personal notes...', 'Notas personales...')}" value="${esc(defaults.notes)}">
                        </div>
                    </details>

                    <div id="entry-form-error" class="error-msg"></div>

                    <datalist id="dl-aircraft">${aircraftOptions.map(v => `<option value="${esc(v)}">`).join('')}</datalist>
                    <datalist id="dl-regs">${regOptions.map(v => `<option value="${esc(v)}">`).join('')}</datalist>
                    <datalist id="dl-verified">${verifiedOptions.map(v => `<option value="${esc(v)}">`).join('')}</datalist>
                    <datalist id="dl-stations">${stationOptions.map(v => `<option value="${esc(v)}">`).join('')}</datalist>
                    <datalist id="dl-cats">${EASA_CATEGORIES.map(v => `<option value="${esc(v)}">`).join('')}</datalist>
                    <datalist id="dl-jobs">${JOB_TYPES.map(v => `<option value="${esc(v)}">`).join('')}</datalist>
                    <datalist id="dl-atas">${ATA_CHAPTERS.map(a => `<option value="${a.code}">${a.code} — ${esc(a.title)}</option>`).join('')}</datalist>
                </div>

                <div class="modal-footer">
                    <button type="button" class="btn-ghost" id="modal-cancel">${esc(t('btn_cancel'))}</button>
                    <button type="submit" class="btn-primary" id="modal-submit">${esc(t('btn_save'))}</button>
                </div>
            </form>
        </div>
    `);

    const closeEntryModal = () => {
        closeModal();
        if (opts?.returnToPdfExport) {
            openExportPDFModal(opts.pdfScope || null);
        }
    };
    document.getElementById('modal-close-x').addEventListener('click', closeEntryModal);
    document.getElementById('modal-cancel').addEventListener('click', closeEntryModal);

    document.getElementById('f-ata').addEventListener('input', (ev) => {
        const hit = lookupATA(ev.target.value);
        document.getElementById('f-ata-hint').textContent = hit ? hit.title.slice(0, 20) : '';
    });

    const acSelect = document.getElementById('f-aircraft-select');
    const acCustomWrap = document.getElementById('f-aircraft-custom-wrap');
    const acCustomInput = document.getElementById('f-aircraft-custom');
    acSelect.addEventListener('change', () => {
        const isCustom = acSelect.value === '__custom__';
        acCustomWrap.classList.toggle('hidden', !isCustom);
        if (isCustom) acCustomInput.focus();
    });

    const verSelect = document.getElementById('f-verified-select');
    const verCustomWrap = document.getElementById('f-verified-custom-wrap');
    const verCustomInput = document.getElementById('f-verified-custom');
    verSelect.addEventListener('change', () => {
        const isCustom = verSelect.value === '__custom__';
        verCustomWrap.classList.toggle('hidden', !isCustom);
        if (isCustom) verCustomInput.focus();
    });

    document.getElementById('entry-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const errEl = document.getElementById('entry-form-error');
        errEl.textContent = '';

        const isCustomAc = acSelect.value === '__custom__';
        const aircraftValue = isCustomAc ? acCustomInput.value.trim() : acSelect.value.trim();
        const shouldSaveFleet = isCustomAc && aircraftValue !== '' && document.getElementById('f-aircraft-save-fleet').checked;

        const isCustomVer = verSelect.value === '__custom__';
        const verifiedValue = isCustomVer ? verCustomInput.value.trim() : verSelect.value.trim();
        const shouldSaveAssessor = isCustomVer && verifiedValue !== '' && document.getElementById('f-verified-save-list').checked;

        const payload = {
            date: document.getElementById('f-date').value,
            aircraft_type: aircraftValue,
            reg_marks: document.getElementById('f-reg').value.trim().toUpperCase(),
            task_detail: document.getElementById('f-detail').value.trim(),
            category: document.getElementById('f-cat').value.trim(),
            job_type: document.getElementById('f-job').value.trim(),
            ata: document.getElementById('f-ata').value.trim(),
            work_order: document.getElementById('f-wo').value.trim(),
            duration: parseFloat(document.getElementById('f-dur').value) || 0,
            verified_by: verifiedValue,
            task_type: document.getElementById('f-tasktype').value,
            privilege: document.getElementById('f-priv').value,
            station: document.getElementById('f-station').value.trim().toUpperCase(),
            notes: document.getElementById('f-notes').value.trim(),
        };

        try {
            if (shouldSaveFleet) {
                try {
                    await apiFetch('/api/logbook/aircraft', {
                        method: 'POST',
                        body: JSON.stringify({ label: aircraftValue }),
                    });
                } catch {
                    // Ignore duplicate conflict if already saved
                }
            }
            if (shouldSaveAssessor) {
                try {
                    await apiFetch('/api/logbook/assessors', {
                        method: 'POST',
                        body: JSON.stringify({ label: verifiedValue }),
                    });
                } catch {
                    // Ignore duplicate conflict if already saved
                }
            }
            if (isEdit) {
                await apiFetch(`/api/logbook/entries/${entry.id}`, {
                    method: 'PUT',
                    body: JSON.stringify(payload),
                });
                toast(L('Task aggiornata', 'Task updated', 'Tarea actualizada'), 'ok');
            } else {
                await apiFetch('/api/logbook/entries', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                });
                toast(L('Task salvata nel Logbook', 'Task saved to Logbook', 'Tarea guardada en el Logbook'), 'ok');
            }
            closeModal();
            if (currentRoot && document.getElementById('lb-list-container')) {
                await refreshAll();
                if (opts?.returnToPdfExport) {
                    openExportPDFModal(opts.pdfScope || null);
                }
            } else {
                currentCtx?.navigate('logbook');
            }
        } catch (err) {
            errEl.textContent = err.message;
        }
    });
}

function openDeleteModal(entry) {
    openModal(`
        <div class="modal-card modal-sm">
            <div class="modal-header">
                <span class="panel-label text-crit" style="margin:0;">${esc(t('confirm_delete_title'))}</span>
                <button type="button" class="btn-icon" id="del-close">✕</button>
            </div>
            <div class="modal-body">
                <p style="font-size:13px; line-height:1.55; margin-bottom:12px;">${esc(t('confirm_delete_msg'))}</p>
                <div class="panel" style="background:var(--bg-input); padding:10px 12px;">
                    <div class="mono text-warn" style="font-size:11px;">${formatDateIT(entry.date)} · ${esc(entry.reg_marks || '—')} · ATA ${esc(entry.ata || '--')}</div>
                    <div style="font-size:12px; margin-top:4px; color:var(--dim);">${esc(entry.task_detail.slice(0, 140))}</div>
                </div>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn-ghost" id="del-cancel">${esc(t('btn_cancel'))}</button>
                <button type="button" class="btn-danger" id="del-confirm">${esc(t('btn_delete'))}</button>
            </div>
        </div>
    `);

    document.getElementById('del-close').addEventListener('click', closeModal);
    document.getElementById('del-cancel').addEventListener('click', closeModal);
    document.getElementById('del-confirm').addEventListener('click', async () => {
        try {
            await apiFetch(`/api/logbook/entries/${entry.id}`, { method: 'DELETE' });
            state.selected.delete(entry.id);
            closeModal();
            toast(L('Task eliminata', 'Task deleted', 'Tarea eliminada'), 'warn');
            await refreshAll();
        } catch (err) {
            toast(err.message, 'error');
        }
    });
}

function confirmBulkDeleteEntries(ids) {
    const selectedEntries = state.entries.filter(e => ids.includes(e.id));
    const totalHours = selectedEntries.reduce((acc, e) => acc + Number(e.duration || 0), 0);
    const previewItems = selectedEntries.slice(0, 5);
    const remaining = Math.max(0, ids.length - previewItems.length);

    openModal(`
        <div class="modal-card modal-sm">
            <div class="modal-header">
                <span class="panel-label text-crit" style="margin:0;">${L('ELIMINA TASK SELEZIONATE', 'DELETE SELECTED TASKS', 'ELIMINAR TAREAS SELECCIONADAS')}</span>
                <button type="button" class="btn-icon" id="bdel-close">✕</button>
            </div>
            <div class="modal-body">
                <p style="font-size:13px; line-height:1.55; margin-bottom:12px;">
                    ${L(
                        `Stai per eliminare definitivamente <strong class="text-crit">${ids.length}</strong> task selezionate (<strong class="text-warn">${formatHours(totalHours)} h</strong>). L'operazione non può essere annullata.`,
                        `You are about to permanently delete <strong class="text-crit">${ids.length}</strong> selected tasks (<strong class="text-warn">${formatHours(totalHours)} h</strong>). This action cannot be undone.`,
                        `Estás a punto de eliminar definitivamente <strong class="text-crit">${ids.length}</strong> tareas seleccionadas (<strong class="text-warn">${formatHours(totalHours)} h</strong>). Esta acción no se puede deshacer.`
                    )}
                </p>
                ${previewItems.length ? `
                    <div class="panel" style="background:var(--bg-input); padding:9px 11px; display:flex; flex-direction:column; gap:6px; max-height:190px; overflow-y:auto;">
                        ${previewItems.map(e => `
                            <div style="border-bottom:1px solid var(--line); padding-bottom:5px;">
                                <div class="mono text-warn" style="font-size:10.5px;">${formatDateIT(e.date)} · ${esc(e.reg_marks || '—')} · ATA ${esc(e.ata || '--')}${e.work_order ? ` · WO ${esc(e.work_order)}` : ''}</div>
                                <div style="font-size:11.5px; color:var(--dim); margin-top:2px;">${esc((e.task_detail || '').slice(0, 100))}${(e.task_detail || '').length > 100 ? '…' : ''}</div>
                            </div>
                        `).join('')}
                        ${remaining > 0 ? `<div class="mono dim-small">+ ${remaining} ${L('altre task selezionate...', 'more selected tasks...', 'tareas seleccionadas más...')}</div>` : ''}
                    </div>
                ` : ''}
            </div>
            <div class="modal-footer">
                <button type="button" class="btn-ghost" id="bdel-cancel">${esc(t('btn_cancel'))}</button>
                <button type="button" class="btn-danger" id="bdel-confirm">✕ ${L('ELIMINA', 'DELETE', 'ELIMINAR')} ${ids.length}</button>
            </div>
        </div>
    `);

    document.getElementById('bdel-close').addEventListener('click', closeModal);
    document.getElementById('bdel-cancel').addEventListener('click', closeModal);
    document.getElementById('bdel-confirm').addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        if (btn) btn.disabled = true;
        try {
            const data = await apiFetch('/api/logbook/entries/bulk-delete', {
                method: 'POST',
                body: JSON.stringify({ ids }),
            });
            ids.forEach(id => state.selected.delete(id));
            closeModal();
            const n = data.deleted ?? ids.length;
            toast(L(`Eliminate ${n} task dal Logbook`, `Deleted ${n} tasks from Logbook`, `Eliminadas ${n} tareas del Logbook`), 'warn');
            await refreshAll();
        } catch (err) {
            toast(err.message, 'error');
            if (btn) btn.disabled = false;
        }
    });
}

function openExportPDFModal(defaultScope = null) {
    const user = currentCtx?.user || {};
    const hasFilter = Boolean(state.filters.q || state.filters.category !== 'ALL' ||
        state.filters.job_type !== 'ALL' || state.filters.ata !== 'ALL' ||
        state.filters.from || state.filters.to);
    const hasSel = state.selected.size > 0;

    const initialScope = defaultScope || (hasSel ? 'selected' : hasFilter ? 'filtered' : 'all');

    openModal(`
        <div class="modal-card modal-sm" style="max-width:580px;">
            <div class="modal-header">
                <span class="panel-label text-warn" style="margin:0;">${esc(t('pdf_modal_title'))}</span>
                <button type="button" class="btn-icon" id="pdf-close">✕</button>
            </div>
            <div class="modal-body">
                <div class="field-group">
                    <label class="field-label" for="pdf-scope">${esc(t('pdf_scope'))}</label>
                    <select id="pdf-scope" class="field-select">
                        <option value="all" ${initialScope === 'all' ? 'selected' : ''}>${esc(t('pdf_scope_all'))} (${state.stats?.total_entries || 0})</option>
                        <option value="filtered" ${initialScope === 'filtered' ? 'selected' : ''}>${esc(t('pdf_scope_filtered'))} (${state.rawEntries.length})</option>
                        ${hasSel ? `<option value="selected" ${initialScope === 'selected' ? 'selected' : ''}>${esc(t('pdf_scope_selected'))} (${state.selected.size})</option>` : ''}
                    </select>
                </div>

                <div class="field-group">
                    <label class="field-label" for="pdf-order">${esc(t('pdf_order'))}</label>
                    <select id="pdf-order" class="field-select">
                        <option value="date_asc" selected>${esc(t('pdf_order_asc'))}</option>
                        <option value="date_desc">${esc(t('pdf_order_desc'))}</option>
                    </select>
                </div>

                <div class="form-grid-2">
                    <div class="field-group">
                        <label class="field-label" for="pdf-name">NAME (FOOTER)</label>
                        <input type="text" id="pdf-name" class="field-input" value="${esc(user.full_name || '')}" placeholder="${L('Nome Cognome', 'Full Name', 'Nombre y Apellidos')}">
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="pdf-licence">LICENCE (FOOTER)</label>
                        <input type="text" id="pdf-licence" class="field-input" value="${esc(user.licence_number || '')}" placeholder="IT.66.XXXXX">
                    </div>
                </div>

                <div class="field-group" style="margin-top:10px;">
                    <label class="field-label" for="pdf-date">DATE (FOOTER)</label>
                    <input type="date" id="pdf-date" class="field-input" value="${todayISO()}">
                </div>

                <label class="check-row" style="margin-top:12px;">
                    <input type="checkbox" id="pdf-include-cover">
                    <span>${L('Includi Copertina Riepilogativa Part-66 (Pagina 1)', 'Include Part-66 Summary Cover Sheet (Page 1)', 'Incluir Portada Resumen Part-66 (Página 1)')}</span>
                </label>

                <div id="pdf-cover-opts" class="form-grid-2 hidden" style="margin-top:8px; padding:8px 10px; border:1px solid var(--line); border-radius:var(--radius-sm); background:var(--surface-subtle);">
                    <div class="field-group">
                        <label class="field-label" for="pdf-cover-purpose">${L('STILE COPERTINA', 'COVER LAYOUT', 'DISEÑO PORTADA')}</label>
                        <select id="pdf-cover-purpose" class="field-select">
                            <option value="General Maintenance Experience Summary" ${state.summaryFilters.purpose === 'General Maintenance Experience Summary' ? 'selected' : ''}>${L('Riepilogo Generale', 'General Summary', 'Resumen General')}</option>
                            <option value="24-Month Experience Continuity (6-in-24M)" ${state.summaryFilters.purpose === '24-Month Experience Continuity (6-in-24M)' ? 'selected' : ''}>${L('Continuità 24 Mesi (6/24M)', '24M Continuity (6/24M)', 'Continuidad 24M (6/24M)')}</option>
                            <option value="Aircraft Type & ATA Breakdown" ${state.summaryFilters.purpose === 'Aircraft Type & ATA Breakdown' ? 'selected' : ''}>${L('Tecnico Aeromobile & ATA', 'Aircraft Type & ATA', 'Técnico Aeronave y ATA')}</option>
                        </select>
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="pdf-cover-lang">${L('LINGUA COPERTINA', 'COVER LANGUAGE', 'IDIOMA PORTADA')}</label>
                        <select id="pdf-cover-lang" class="field-select">
                            <option value="en" ${(state.summaryFilters.lang || 'en') === 'en' ? 'selected' : ''}>English</option>
                            <option value="it" ${state.summaryFilters.lang === 'it' ? 'selected' : ''}>Italiano</option>
                            <option value="es" ${state.summaryFilters.lang === 'es' ? 'selected' : ''}>Español</option>
                        </select>
                    </div>
                </div>

                <label class="check-row" style="margin-top:8px;">
                    <input type="checkbox" id="pdf-pad" checked>
                    <span>${esc(t('pdf_pad'))}</span>
                </label>

                <label class="check-row" style="margin-top:8px;">
                    <input type="checkbox" id="pdf-hide-stamp" ${loadHideStampPref() ? 'checked' : ''}>
                    <span>${L('Escludi colonna STAMP / SIGNATURE (uso personale)', 'Exclude STAMP / SIGNATURE column (personal log)', 'Excluir columna STAMP / SIGNATURE (uso personal)')}</span>
                </label>

                <div id="pdf-precheck-wrap" style="margin-top:12px;"></div>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn-ghost" id="pdf-cancel">${esc(t('btn_cancel'))}</button>
                <button type="button" class="btn-ghost" id="pdf-preview-btn">${esc(t('pdf_preview'))}</button>
                <button type="button" class="btn-amber" id="pdf-download-btn">${esc(t('pdf_download'))}</button>
            </div>
        </div>
    `);

    let allEntriesCache = (!hasFilter && state.rawEntries.length === (state.stats?.total_entries || 0))
        ? state.rawEntries.slice()
        : null;
    let checkSeq = 0;
    let pcExpanded = false;
    let pcFilterField = 'ALL';

    const getScopeEntries = async (scope) => {
        if (scope === 'selected') {
            return state.rawEntries.filter(e => state.selected.has(e.id));
        }
        if (scope === 'filtered') {
            return state.rawEntries;
        }
        if (allEntriesCache) return allEntriesCache;
        const data = await apiFetch('/api/logbook/entries?sort=date_desc');
        allEntriesCache = data.entries || [];
        return allEntriesCache;
    };

    const renderPdfPreCheck = async () => {
        const wrap = document.getElementById('pdf-precheck-wrap');
        const scopeEl = document.getElementById('pdf-scope');
        if (!wrap || !scopeEl) return;

        const seq = ++checkSeq;
        const scope = scopeEl.value;
        const personalMode = Boolean(document.getElementById('pdf-hide-stamp')?.checked);
        const nameVal = (document.getElementById('pdf-name')?.value || '').trim();
        const licVal = (document.getElementById('pdf-licence')?.value || '').trim();

        if (scope === 'all' && !allEntriesCache) {
            wrap.innerHTML = `<div class="lb-precheck"><span class="dim-small mono">${L('Verifica qualità task in corso…', 'Running pre-export quality check…', 'Ejecutando verificación previa…')}</span></div>`;
        }

        let scopeEntries = [];
        try {
            scopeEntries = await getScopeEntries(scope);
        } catch {
            if (seq !== checkSeq) return;
            wrap.innerHTML = '';
            return;
        }
        if (seq !== checkSeq || !document.getElementById('pdf-precheck-wrap')) return;

        if (personalMode && pcFilterField === 'verified') {
            pcFilterField = 'ALL';
        }

        const audit = auditLogbookEntries(scopeEntries, { ignoreVerified: personalMode });
        const footerMissing = [];
        if (!nameVal) footerMissing.push('NAME');
        if (!licVal) footerMissing.push('LICENCE');

        if (audit.total === 0) {
            wrap.innerHTML = `
                <div class="lb-precheck">
                    <span class="dim-small mono">${L('Nessuna task nell’ambito selezionato.', 'No tasks in the selected scope.', 'No hay tareas en el ámbito seleccionado.')}</span>
                </div>
            `;
            return;
        }

        if (audit.incompleteCount === 0 && footerMissing.length === 0) {
            const okSub = (personalMode && audit.missingVerified > 0)
                ? L(
                    `Modalità personale attiva · ${audit.missingVerified} senza Verified By (opzionale).`,
                    `Personal mode active · ${audit.missingVerified} without Verified By (optional).`,
                    `Modo personal activo · ${audit.missingVerified} sin Verified By (opcional).`
                )
                : L(
                    'Verified By, Work Order, ATA, durata e dati footer completi.',
                    'Verified By, Work Order, ATA, duration and footer details complete.',
                    'Verified By, Work Order, ATA, duración y pie completos.'
                );
            wrap.innerHTML = `
                <div class="lb-precheck is-ok">
                    <div class="lb-precheck-head">
                        <span class="lb-precheck-title text-ok">✓ PRE-EXPORT CHECK · ${audit.total} ${L('TASK PRONTE PER PDF', 'TASKS READY FOR PDF', 'TAREAS LISTAS PARA PDF')}</span>
                    </div>
                    <div class="dim-small" style="margin-top:4px;">${esc(okSub)}</div>
                </div>
            `;
            return;
        }

        const chips = [
            audit.missingVerified > 0 ? `<button type="button" class="lb-pc-chip ${personalMode ? 'is-opt' : (pcFilterField === 'verified' ? 'active' : '')}" ${personalMode ? 'disabled' : 'data-pc-chip="verified"'}>Verified By: <strong>${audit.missingVerified}</strong>${personalMode ? ` <small>(${L('opz.', 'opt.', 'opc.')})</small>` : ''}</button>` : '',
            audit.missingWO > 0 ? `<button type="button" class="lb-pc-chip ${pcFilterField === 'wo' ? 'active' : ''}" data-pc-chip="wo">Work Order: <strong>${audit.missingWO}</strong></button>` : '',
            audit.missingATA > 0 ? `<button type="button" class="lb-pc-chip ${pcFilterField === 'ata' ? 'active' : ''}" data-pc-chip="ata">ATA: <strong>${audit.missingATA}</strong></button>` : '',
            audit.zeroDuration > 0 ? `<button type="button" class="lb-pc-chip ${pcFilterField === 'duration' ? 'active' : ''}" data-pc-chip="duration">${L('Durata 0h', 'Duration 0h', 'Duración 0h')}: <strong>${audit.zeroDuration}</strong></button>` : '',
        ].filter(Boolean).join('');

        const visibleItems = pcFilterField === 'ALL'
            ? audit.incomplete
            : audit.incomplete.filter(item => item.missing.includes(pcFilterField));
        const maxRows = 30;
        const shownItems = visibleItems.slice(0, maxRows);
        const hiddenCount = Math.max(0, visibleItems.length - shownItems.length);

        const listHtml = (pcExpanded && audit.incompleteCount > 0) ? `
            <div class="lb-pc-list">
                ${shownItems.map(({ entry, missing }) => `
                    <div class="lb-pc-row">
                        <div class="lb-pc-row-main">
                            <div class="lb-pc-row-meta mono">
                                <span>${formatDateIT(entry.date)}</span>
                                <span>·</span>
                                <span>${esc(entry.reg_marks || '—')}</span>
                                ${entry.ata ? `<span>· ATA ${esc(entry.ata)}</span>` : ''}
                            </div>
                            <div class="lb-pc-row-task" title="${esc(entry.task_detail || '')}">${esc(entry.task_detail || '—')}</div>
                            <div class="lb-pc-row-badges">
                                ${missing.map(m => `<span class="lb-pc-miss-tag">${esc(missingFieldShortLabel(m))}</span>`).join('')}
                            </div>
                        </div>
                        <button type="button" class="btn-icon" data-pc-edit="${entry.id}" title="${L('Correggi task', 'Fix task', 'Corregir tarea')}">✎</button>
                    </div>
                `).join('')}
                ${hiddenCount > 0 ? `<div class="dim-small mono" style="text-align:center; padding:4px 0;">+ ${hiddenCount} ${L('altre task — usa "Filtra nel registro" per vederle tutte', 'more tasks — use "Filter in register" to review all', 'tareas más — usa "Filtrar en registro" para verlas todas')}</div>` : ''}
            </div>
        ` : '';

        const headerTitle = audit.incompleteCount > 0
            ? `⚠ PRE-EXPORT CHECK · ${audit.incompleteCount}/${audit.total} ${L('TASK INCOMPLETE', 'INCOMPLETE TASKS', 'TAREAS INCOMPLETAS')}`
            : `⚠ PRE-EXPORT CHECK · ${L('DATI FOOTER INCOMPLETI', 'FOOTER DETAILS INCOMPLETE', 'DATOS DEL PIE INCOMPLETOS')}`;

        wrap.innerHTML = `
            <div class="lb-precheck is-warn">
                <div class="lb-precheck-head">
                    <span class="lb-precheck-title text-warn">${headerTitle}</span>
                    ${audit.incompleteCount > 0 ? `
                        <button type="button" class="btn-ghost btn-sm" id="pdf-pc-toggle">
                            ${pcExpanded ? `▴ ${L('NASCONDI', 'HIDE', 'OCULTAR')}` : `▾ ${L('MOSTRA ELENCO', 'SHOW LIST', 'VER LISTA')} (${audit.incompleteCount})`}
                        </button>
                    ` : ''}
                </div>
                ${footerMissing.length > 0 ? `
                    <div class="dim-small" style="margin-top:5px;">
                        ${L('Footer PDF mancante:', 'Missing PDF footer:', 'Falta en el pie del PDF:')} <strong class="text-warn">${footerMissing.join(' · ')}</strong>
                    </div>
                ` : ''}
                ${chips ? `<div class="lb-precheck-chips">${chips}</div>` : ''}
                ${listHtml}
                <div class="lb-precheck-foot">
                    <span class="dim-small">${L('Avviso non bloccante: puoi esportare comunque.', 'Non-blocking warning: you can still export.', 'Aviso no bloqueante: puedes exportar igualmente.')}</span>
                    ${audit.incompleteCount > 0 ? `
                        <button type="button" class="btn-ghost btn-sm" id="pdf-pc-filter-reg">🔎 ${L('FILTRA NEL REGISTRO', 'FILTER IN REGISTER', 'FILTRAR EN REGISTRO')}</button>
                    ` : ''}
                </div>
            </div>
        `;

        wrap.querySelector('#pdf-pc-toggle')?.addEventListener('click', () => {
            pcExpanded = !pcExpanded;
            renderPdfPreCheck();
        });

        wrap.querySelectorAll('[data-pc-chip]').forEach(btn => {
            btn.addEventListener('click', () => {
                const field = btn.dataset.pcChip;
                pcFilterField = pcFilterField === field ? 'ALL' : field;
                pcExpanded = true;
                renderPdfPreCheck();
            });
        });

        wrap.querySelectorAll('[data-pc-edit]').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = Number(btn.dataset.pcEdit);
                const found = scopeEntries.find(e => e.id === id) || state.rawEntries.find(e => e.id === id);
                if (found) {
                    openEntryModal(found, 'edit', { returnToPdfExport: true, pdfScope: scope });
                }
            });
        });

        wrap.querySelector('#pdf-pc-filter-reg')?.addEventListener('click', () => {
            const targetMissing = pcFilterField !== 'ALL' ? pcFilterField : 'ANY';
            closeModal();
            state.activeTab = 'entries';
            applyActiveTab();
            if (scope === 'all' && hasFilter) {
                state.filters = { q: '', category: 'ALL', job_type: 'ALL', ata: 'ALL', from: '', to: '', sort: state.filters.sort || 'date_desc', missing: targetMissing };
                const searchEl = document.getElementById('lb-search');
                const fromEl = document.getElementById('lb-from');
                const toEl = document.getElementById('lb-to');
                if (searchEl) searchEl.value = '';
                if (fromEl) fromEl.value = '';
                if (toEl) toEl.value = '';
                renderTelemetry();
                renderFilterPills();
                fetchEntries();
            } else {
                state.filters.missing = targetMissing;
                applyMissingFilter(true);
            }
        });
    };

    document.getElementById('pdf-scope')?.addEventListener('change', () => {
        pcFilterField = 'ALL';
        renderPdfPreCheck();
    });
    document.getElementById('pdf-name')?.addEventListener('input', renderPdfPreCheck);
    document.getElementById('pdf-licence')?.addEventListener('input', renderPdfPreCheck);
    document.getElementById('pdf-include-cover')?.addEventListener('change', (e) => {
        document.getElementById('pdf-cover-opts')?.classList.toggle('hidden', !e.target.checked);
    });
    document.getElementById('pdf-hide-stamp')?.addEventListener('change', (e) => {
        saveHideStampPref(e.target.checked);
        const sumCb = document.getElementById('sum-hide-stamp');
        if (sumCb) sumCb.checked = e.target.checked;
        renderSummaryPreCheck();
        renderPdfPreCheck();
    });

    renderPdfPreCheck();

    const buildPdfUrl = (inline) => {
        const scope = document.getElementById('pdf-scope').value;
        const p = new URLSearchParams();
        if (scope === 'filtered') {
            if (state.filters.q) p.set('q', state.filters.q);
            if (state.filters.category !== 'ALL') p.set('category', state.filters.category);
            if (state.filters.job_type !== 'ALL') p.set('job_type', state.filters.job_type);
            if (state.filters.ata !== 'ALL') p.set('ata', state.filters.ata);
            if (state.filters.from) p.set('from', state.filters.from);
            if (state.filters.to) p.set('to', state.filters.to);
        } else if (scope === 'selected') {
            p.set('ids', Array.from(state.selected).join(','));
        }
        p.set('sort', document.getElementById('pdf-order').value);
        p.set('name', document.getElementById('pdf-name').value.trim());
        p.set('licence', document.getElementById('pdf-licence').value.trim());
        p.set('export_date', document.getElementById('pdf-date').value);
        p.set('pad', document.getElementById('pdf-pad').checked ? 'true' : 'false');
        if (document.getElementById('pdf-hide-stamp')?.checked) {
            p.set('hide_stamp', '1');
        }
        if (document.getElementById('pdf-include-cover')?.checked) {
            p.set('include_cover', '1');
            p.set('purpose', document.getElementById('pdf-cover-purpose')?.value || state.summaryFilters.purpose);
            p.set('lang', document.getElementById('pdf-cover-lang')?.value || getLang());
        }
        if (inline) p.set('inline', '1');
        return `/api/logbook/export/pdf?${p.toString()}`;
    };

    document.getElementById('pdf-close').addEventListener('click', closeModal);
    document.getElementById('pdf-cancel').addEventListener('click', closeModal);
    document.getElementById('pdf-preview-btn').addEventListener('click', () => {
        openPdfViewer({
            url: buildPdfUrl(true),
            downloadUrl: buildPdfUrl(false),
            name: `AVLedger_Logbook_${todayISO()}.pdf`,
        });
    });
    document.getElementById('pdf-download-btn').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (btn) btn.disabled = true;
        try {
            await downloadFile(buildPdfUrl(false), 'AVLedger_Logbook.pdf');
            toast(L('LOGBOOK PDF scaricato', 'LOGBOOK PDF downloaded', 'LOGBOOK PDF descargado'), 'ok');
            closeModal();
        } catch (err) {
            toast(err.message || L('Errore download PDF', 'PDF download failed', 'Error al descargar el PDF'), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    });
}

function loadHideStampPref() {
    try {
        return localStorage.getItem('avledger_pdf_hide_stamp') === '1';
    } catch {
        return false;
    }
}

function saveHideStampPref(val) {
    try {
        localStorage.setItem('avledger_pdf_hide_stamp', val ? '1' : '0');
    } catch {
        // ignore storage quota errors
    }
}

function loadImportPrefs() {
    try {
        const raw = localStorage.getItem('avledger_import_prefs');
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
}

function saveImportPrefs(prefs) {
    try {
        localStorage.setItem('avledger_import_prefs', JSON.stringify(prefs));
    } catch {
        // ignore storage quota errors
    }
}

function openImportCSVModal() {
    const prefs = loadImportPrefs();
    let selectedFile = null;
    let lastPreview = null;
    let customMapping = null; // null = use server auto-mapping
    let previewSeq = 0;
    let previewTimer = null;

    const acOptions = Array.from(new Set([
        ...(state.aircraft || []).map(a => a.label),
        ...COMMON_AIRCRAFT,
    ])).filter(Boolean);
    const assOptions = (state.assessors || []).map(a => a.label).filter(Boolean);

    const MAP_FIELDS = [
        { key: 'date', label: L('Data *', 'Date *', 'Fecha *'), req: true },
        { key: 'task_detail', label: L('Descrizione *', 'Task Detail *', 'Descripción *'), req: true },
        { key: 'task_detail_extra', label: L('Descrizione 2 (unisci)', 'Extra Detail (append)', 'Descripción 2 (anexar)') },
        { key: 'work_order', label: 'WO / Task-No.' },
        { key: 'reg_marks', label: L('Marche / AC', 'Reg Marks / AC', 'Matrícula / AC') },
        { key: 'aircraft_type', label: L('Tipo A/C (AC Type)', 'Aircraft / AC Type', 'Tipo A/C (AC Type)') },
        { key: 'engine_type', label: L('Motore', 'Engine', 'Motor') },
        { key: 'ata', label: L('ATA Chapter', 'ATA Chapter', 'Capítulo ATA') },
        { key: 'duration', label: L('Durata (ore / HH:MM)', 'Duration (h / HH:MM)', 'Duración (h / HH:MM)') },
        { key: 'category', label: L('Categoria / Skill', 'Category / Skill', 'Categoría / Skill') },
        { key: 'job_type', label: L('Tipo Lavoro / Scope', 'Job Type / Scope', 'Tipo de trabajo / Scope') },
        { key: 'task_type', label: L('Tipo Task', 'Task Type', 'Tipo de tarea') },
        { key: 'privilege', label: L('Privilegio', 'Privilege', 'Privilegio') },
        { key: 'station', label: L('Stazione', 'Station', 'Estación') },
        { key: 'verified_by', label: L('Verificato da', 'Verified By', 'Verificado por') },
        { key: 'notes', label: L('Note', 'Notes', 'Notas') },
    ];

    openModal(`
        <div class="modal-card imp-modal-card">
            <div class="modal-header">
                <span class="panel-label" style="margin:0;">${L('IMPORTA LOGBOOK — AMOS / CSV', 'IMPORT LOGBOOK — AMOS / CSV', 'IMPORTAR LOGBOOK — AMOS / CSV')}</span>
                <button type="button" class="btn-icon" id="imp-close">✕</button>
            </div>
            <form id="imp-csv-form">
                <div class="modal-body">
                    <label class="file-dropzone" id="imp-dropzone" for="imp-file-input">
                        <input type="file" id="imp-file-input" accept=".csv,.tsv,.txt,text/csv,text/plain" class="hidden">
                        <div style="display:flex; align-items:center; gap:8px;">
                            <span class="mono" style="font-size:17px; color:var(--label);">↑</span>
                            <span class="file-dropzone-name" id="imp-file-name">${L('Seleziona o trascina qui un file .csv (AMOS Experience Report, AVLedger, Excel)', 'Click or drop a .csv file (AMOS Experience Report, AVLedger, Excel)', 'Selecciona o arrastra aquí un archivo .csv (AMOS Experience Report, AVLedger, Excel)')}</span>
                        </div>
                        <span class="file-dropzone-hint" id="imp-file-hint">${L('Riconoscimento automatico report AMOS (intestazioni, multi-pagina, durata HH:MM, ATA, footer) · max 10 MB', 'Auto-detects AMOS reports (banners, multi-page, HH:MM duration, ATA, footers) · max 10 MB', 'Detección automática de informes AMOS (encabezados, multipágina, duración HH:MM, ATA, pies de página) · máx. 10 MB')}</span>
                    </label>

                    <div id="imp-banner-wrap"></div>

                    <div id="imp-wizard-body" class="hidden">
                        <div class="imp-section-box">
                            <div class="imp-section-title">
                                <span>${L('CAMPI DEFAULT & NORMALIZZAZIONE (USATI SE VUOTI NEL CSV)', 'DEFAULT FIELDS & NORMALIZATION (APPLIED WHEN EMPTY IN CSV)', 'CAMPOS POR DEFECTO Y NORMALIZACIÓN (SI ESTÁN VACÍOS EN EL CSV)')}</span>
                                <span class="dim-small" id="imp-prefs-hint">${L('Preferenze salvate', 'Prefs saved', 'Preferencias guardadas')}</span>
                            </div>

                            <div class="form-grid-3">
                                <div class="field-group">
                                    <label class="field-label" for="imp-def-cat">${L('CATEGORIA (se Skill vuoto)', 'CATEGORY (if Skill empty)', 'CATEGORÍA (si Skill está vacío)')}</label>
                                    <select id="imp-def-cat" class="field-select">
                                        <option value="">— ${L('Nessuna', 'None', 'Ninguna')} —</option>
                                        ${EASA_CATEGORIES.map(c => `<option value="${esc(c)}" ${prefs.default_category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
                                    </select>
                                </div>
                                <div class="field-group">
                                    <label class="field-label" for="imp-def-job">${L('TIPO LAVORO (se Scope vuoto)', 'JOB TYPE (if Scope empty)', 'TIPO DE TRABAJO (si Scope está vacío)')}</label>
                                    <select id="imp-def-job" class="field-select">
                                        <option value="">— ${L('Nessuno', 'None', 'Ninguno')} —</option>
                                        ${JOB_TYPES.map(j => `<option value="${esc(j)}" ${prefs.default_job_type === j ? 'selected' : ''}>${esc(j)}</option>`).join('')}
                                    </select>
                                </div>
                                <div class="field-group">
                                    <label class="field-label" for="imp-def-priv">${L('PRIVILEGIO (default)', 'PRIVILEGE (default)', 'PRIVILEGIO (por defecto)')}</label>
                                    <select id="imp-def-priv" class="field-select">
                                        <option value="">— ${L('Nessuno', 'None', 'Ninguno')} —</option>
                                        ${PRIVILEGES.map(p => `<option value="${esc(p)}" ${prefs.default_privilege === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
                                    </select>
                                </div>
                            </div>

                            <div class="form-grid-3" style="margin-top:9px;">
                                <div class="field-group">
                                    <label class="field-label" for="imp-ac-override">${L('AEROMOBILE / MOTORE', 'AIRCRAFT / ENGINE', 'AERONAVE / MOTOR')}</label>
                                    <input type="text" id="imp-ac-override" class="field-input" list="imp-ac-datalist"
                                           value="${esc(prefs.aircraft_override || '')}"
                                           placeholder="${L('es. A320-200 (CFM56-5B)', 'e.g. A320-200 (CFM56-5B)', 'ej. A320-200 (CFM56-5B)')}">
                                    <datalist id="imp-ac-datalist">
                                        ${acOptions.map(a => `<option value="${esc(a)}"></option>`).join('')}
                                    </datalist>
                                </div>
                                <div class="field-group">
                                    <label class="field-label" for="imp-reg-prefix">${L('PREFISSO MARCHE A/C (opz.)', 'A/C REG PREFIX (opt.)', 'PREFIJO DE MATRÍCULA A/C (opc.)')}</label>
                                    <input type="text" id="imp-reg-prefix" class="field-input" style="text-transform:uppercase;"
                                           value="${esc(prefs.reg_prefix || '')}"
                                           placeholder="${L('es. I- o EI-', 'e.g. I- or EI-', 'ej. EC- o EI-')}">
                                    <div class="dim-small hidden" id="imp-shortreg-hint" style="margin-top:3px; color:var(--label);"></div>
                                </div>
                                <div class="field-group">
                                    <label class="field-label" for="imp-def-station">${L('STAZIONE (default)', 'STATION (default)', 'ESTACIÓN (por defecto)')}</label>
                                    <input type="text" id="imp-def-station" class="field-input" style="text-transform:uppercase;"
                                           value="${esc(prefs.default_station || '')}"
                                           placeholder="${L('es. FCO, MXP', 'e.g. FCO, MUC', 'ej. MAD, BCN')}">
                                </div>
                            </div>

                            <div class="form-grid-2" style="margin-top:9px;">
                                <div class="field-group">
                                    <label class="field-label" for="imp-def-verified">${L('VERIFICATO DA / ASSESSOR (opz.)', 'VERIFIED BY / ASSESSOR (opt.)', 'VERIFICADO POR / ASSESSOR (opc.)')}</label>
                                    <input type="text" id="imp-def-verified" class="field-input" list="imp-ass-datalist"
                                           value="${esc(prefs.default_verified_by || '')}"
                                           placeholder="${L('Opzionale', 'Optional', 'Opcional')}">
                                    <datalist id="imp-ass-datalist">
                                        ${assOptions.map(a => `<option value="${esc(a)}"></option>`).join('')}
                                    </datalist>
                                </div>
                                <div class="field-group" style="justify-content:flex-end;">
                                    <label class="check-row" style="margin-top:16px;">
                                        <input type="checkbox" id="imp-ac-replace" ${prefs.aircraft_override_mode === 'replace' ? 'checked' : ''}>
                                        <span id="imp-ac-replace-lbl">${L('Sostituisci anche AC Type del CSV (es. A32X)', 'Also replace CSV AC Type (e.g. A32X)', 'Sustituir también el AC Type del CSV (ej. A32X)')}</span>
                                    </label>
                                </div>
                            </div>

                            <div style="margin-top:11px; display:flex; flex-direction:column; gap:7px; border-top:1px solid var(--line); padding-top:9px;">
                                <label class="check-row">
                                    <input type="checkbox" id="imp-skip-dupes" checked>
                                    <span>${L('Salta task duplicate già presenti nel Logbook', 'Skip duplicate tasks already in Logbook', 'Omitir tareas duplicadas ya presentes en el Logbook')}</span>
                                </label>
                                <label class="check-row">
                                    <input type="checkbox" id="imp-sync-lists" checked>
                                    <span>${L('Aggiungi automaticamente Aeromobili e Assessors alle liste a tendina', 'Auto-add Aircraft & Assessors to dropdown lists', 'Añadir automáticamente Aeronaves y Assessors a los desplegables')}</span>
                                </label>
                                <label class="check-row" id="imp-training-row">
                                    <input type="checkbox" id="imp-skip-training" ${prefs.skip_training ? 'checked' : ''}>
                                    <span id="imp-training-lbl">${L('Escludi righe marcate "FOR TRAINING PURPOSE"', 'Exclude rows marked "FOR TRAINING PURPOSE"', 'Excluir filas marcadas "FOR TRAINING PURPOSE"')}</span>
                                </label>
                            </div>
                        </div>

                        <details class="imp-map-details" id="imp-map-details">
                            <summary>${L('▸ MAPPATURA COLONNE CSV (AVANZATO / ALTRI GESTIONALI)', '▸ CSV COLUMN MAPPING (ADVANCED / OTHER MRO EXPORTS)', '▸ MAPEO DE COLUMNAS CSV (AVANZADO / OTROS SISTEMAS MRO)')}</summary>
                            <div class="imp-map-grid" id="imp-map-grid"></div>
                        </details>

                        <div id="imp-preview-box"></div>
                    </div>

                    <div id="imp-error" class="error-msg"></div>
                    <div id="imp-result"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-ghost" id="imp-cancel">${esc(t('btn_cancel'))}</button>
                    <button type="submit" class="btn-primary" id="imp-submit" disabled>${L('IMPORTA CSV', 'IMPORT CSV', 'IMPORTAR CSV')}</button>
                </div>
            </form>
        </div>
    `);

    const fileInput = document.getElementById('imp-file-input');
    const dropzone = document.getElementById('imp-dropzone');
    const fileNameEl = document.getElementById('imp-file-name');
    const fileHintEl = document.getElementById('imp-file-hint');
    const bannerWrap = document.getElementById('imp-banner-wrap');
    const wizardBody = document.getElementById('imp-wizard-body');
    const mapDetails = document.getElementById('imp-map-details');
    const mapGrid = document.getElementById('imp-map-grid');
    const previewBox = document.getElementById('imp-preview-box');
    const errEl = document.getElementById('imp-error');
    const resEl = document.getElementById('imp-result');
    const submitBtn = document.getElementById('imp-submit');

    const getFormOptions = () => ({
        skip_duplicates: document.getElementById('imp-skip-dupes').checked,
        sync_lists: document.getElementById('imp-sync-lists').checked,
        skip_training: document.getElementById('imp-skip-training').checked,
        default_category: document.getElementById('imp-def-cat').value.trim(),
        default_job_type: document.getElementById('imp-def-job').value.trim(),
        default_privilege: document.getElementById('imp-def-priv').value.trim(),
        default_station: document.getElementById('imp-def-station').value.trim().toUpperCase(),
        default_verified_by: document.getElementById('imp-def-verified').value.trim(),
        aircraft_override: document.getElementById('imp-ac-override').value.trim(),
        aircraft_override_mode: document.getElementById('imp-ac-replace').checked ? 'replace' : 'fallback',
        reg_prefix: document.getElementById('imp-reg-prefix').value.trim().toUpperCase(),
    });

    const buildFormData = () => {
        const o = getFormOptions();
        const fd = new FormData();
        fd.append('file', selectedFile);
        fd.append('skip_duplicates', o.skip_duplicates ? 'true' : 'false');
        fd.append('sync_lists', o.sync_lists ? 'true' : 'false');
        fd.append('skip_training', o.skip_training ? 'true' : 'false');
        if (o.default_category) fd.append('default_category', o.default_category);
        if (o.default_job_type) fd.append('default_job_type', o.default_job_type);
        if (o.default_privilege) fd.append('default_privilege', o.default_privilege);
        if (o.default_station) fd.append('default_station', o.default_station);
        if (o.default_verified_by) fd.append('default_verified_by', o.default_verified_by);
        if (o.aircraft_override) {
            fd.append('aircraft_override', o.aircraft_override);
            fd.append('aircraft_override_mode', o.aircraft_override_mode);
        }
        if (o.reg_prefix) fd.append('reg_prefix', o.reg_prefix);
        if (customMapping) {
            fd.append('mapping', JSON.stringify(customMapping));
        }
        return fd;
    };

    const renderMappingDropdowns = (headers, activeMapping) => {
        const colOptions = (selectedIdx) => {
            let html = `<option value="-1">— ${L('Ignora', 'Ignore', 'Ignorar')} —</option>`;
            headers.forEach((h, i) => {
                const lbl = h ? `${h} (#${i + 1})` : `Col #${i + 1}`;
                html += `<option value="${i}" ${selectedIdx === i ? 'selected' : ''}>${esc(lbl)}</option>`;
            });
            return html;
        };

        mapGrid.innerHTML = MAP_FIELDS.map(f => {
            const cur = (activeMapping && typeof activeMapping[f.key] === 'number') ? activeMapping[f.key] : -1;
            return `
                <div class="field-group">
                    <label class="field-label" style="${f.req ? 'color:var(--label);' : ''}">${esc(f.label)}</label>
                    <select class="field-select" data-imp-map="${f.key}" style="font-size:11px; padding:5px 7px;">
                        ${colOptions(cur)}
                    </select>
                </div>
            `;
        }).join('');

        mapGrid.querySelectorAll('[data-imp-map]').forEach(sel => {
            sel.addEventListener('change', () => {
                if (!customMapping) {
                    customMapping = { ...(lastPreview?.mapping || {}) };
                }
                const val = Number(sel.value);
                if (val < 0) {
                    delete customMapping[sel.dataset.impMap];
                } else {
                    customMapping[sel.dataset.impMap] = val;
                }
                schedulePreview(50);
            });
        });
    };

    const renderPreviewUI = (data, isFirstLoad) => {
        lastPreview = data;
        const isAMOS = data.detected_format === 'amos';
        const isAVL = data.detected_format === 'avledger';
        const hasMissingReq = !data.mapping || typeof data.mapping.date !== 'number' || typeof data.mapping.task_detail !== 'number';

        const formatBadge = isAMOS
            ? `<span class="imp-badge ok">✓ ${esc(data.report_meta?.title || 'AMOS CSV')}</span>`
            : isAVL
                ? `<span class="imp-badge">✓ AVLEDGER CSV</span>`
                : `<span class="imp-badge dim">${L('CSV GENERICO', 'GENERIC CSV', 'CSV GENÉRICO')}</span>`;

        const metaParts = [];
        if (data.report_meta?.period) metaParts.push(esc(data.report_meta.period));
        if (data.report_meta?.total_hours) metaParts.push(`${L('Ore report', 'Report hrs', 'Horas informe')}: ${esc(data.report_meta.total_hours)}`);
        if (data.skipped_meta_rows > 0) metaParts.push(`${data.skipped_meta_rows} ${L('righe intestazione/footer ignorate', 'header/footer rows skipped', 'filas de encabezado/pie omitidas')}`);

        bannerWrap.innerHTML = `
            <div class="imp-banner ${isAMOS ? 'is-amos' : ''} ${(hasMissingReq || data.errors > 0) ? 'has-warn' : ''}">
                <div class="imp-banner-top">
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        ${formatBadge}
                        <span><strong class="text-ok">${data.ready_count}</strong> ${L('task pronte', 'tasks ready', 'tareas listas')} (<strong class="text-label">${formatHours(data.ready_hours)} h</strong>)</span>
                        ${data.skipped_duplicates > 0 ? `<span>· <strong class="text-label">${data.skipped_duplicates}</strong> ${L('duplicate', 'duplicates', 'duplicadas')}</span>` : ''}
                        ${data.skipped_training > 0 ? `<span>· <strong class="dim">${data.skipped_training}</strong> training</span>` : ''}
                        ${data.errors > 0 ? `<span>· <strong class="text-warn">${data.errors}</strong> ${L('errori', 'errors', 'errores')}</span>` : ''}
                    </div>
                    <span class="dim-small">${L('Intestazione riga', 'Header row', 'Fila de encabezado')} #${data.header_row}</span>
                </div>
                ${metaParts.length ? `<div class="dim-small">${metaParts.join(' · ')}</div>` : ''}
            </div>
        `;

        // Update contextual hints based on real CSV content
        const acReplaceLbl = document.getElementById('imp-ac-replace-lbl');
        if (acReplaceLbl) {
            const acHint = (data.distinct_ac_types && data.distinct_ac_types.length)
                ? data.distinct_ac_types.slice(0, 3).join(', ')
                : 'A32X';
            acReplaceLbl.textContent = L(
                `Sostituisci anche AC Type del CSV (${acHint})`,
                `Also replace CSV AC Type (${acHint})`,
                `Sustituir también el AC Type del CSV (${acHint})`
            );
        }

        const shortRegHint = document.getElementById('imp-shortreg-hint');
        if (shortRegHint) {
            if (data.has_short_regs) {
                shortRegHint.textContent = L('Codici AMOS 3 lettere rilevati (es. XYZ → I-XYZ)', '3-letter AMOS codes detected (e.g. XYZ → I-XYZ)', 'Códigos AMOS de 3 letras detectados (ej. XYZ → EC-XYZ)');
                shortRegHint.classList.remove('hidden');
            } else {
                shortRegHint.classList.add('hidden');
            }
        }

        const trainLbl = document.getElementById('imp-training-lbl');
        if (trainLbl) {
            const extra = data.training_rows_found > 0
                ? ` (${data.training_rows_found} ${L('trovate nel file', 'found in file', 'encontradas en el archivo')})`
                : '';
            trainLbl.textContent = L('Escludi righe marcate "FOR TRAINING PURPOSE"', 'Exclude rows marked "FOR TRAINING PURPOSE"', 'Excluir filas marcadas "FOR TRAINING PURPOSE"') + extra;
        }

        if (isFirstLoad) {
            renderMappingDropdowns(data.headers || [], data.mapping || {});
            mapDetails.open = hasMissingReq;
        }

        if (hasMissingReq) {
            previewBox.innerHTML = `
                <div class="import-summary has-errors">
                    <div class="text-warn">${(data.error_details || []).map(x => esc(x)).join('<br>')}</div>
                </div>
            `;
            submitBtn.disabled = true;
            submitBtn.textContent = L('MAPPA COLONNE RICHIESTE', 'MAP REQUIRED COLUMNS', 'MAPEAR COLUMNAS OBLIGATORIAS');
            return;
        }

        const statusPill = (st, reason) => {
            if (st === 'ready') return `<span class="imp-badge ok">OK</span>`;
            if (st === 'duplicate') return `<span class="imp-badge">${L('DUPL', 'DUP', 'DUPL')}</span>`;
            if (st === 'training') return `<span class="imp-badge dim">TRAIN</span>`;
            return `<span class="imp-badge warn" title="${esc(reason || '')}">ERR</span>`;
        };

        const rows = data.sample_rows || [];
        const errDetailsHtml = (data.error_details && data.error_details.length)
            ? `<details style="margin-top:8px;"><summary class="text-warn mono" style="font-size:10.5px; cursor:pointer;">${L('Dettaglio errori', 'Error details', 'Detalle de errores')} (${data.errors})</summary><div class="dim-small" style="margin-top:4px;">${data.error_details.map(x => esc(x)).join('<br>')}</div></details>`
            : '';

        previewBox.innerHTML = `
            <div class="imp-preview-wrap">
                <div style="padding:6px 9px; background:var(--panel); border-bottom:1px solid var(--line); display:flex; justify-content:space-between; align-items:center; gap:8px;">
                    <span class="mono" style="font-size:9.5px; font-weight:700; letter-spacing:0.08em; color:var(--label);">
                        ${L('ANTEPRIMA RIGHE', 'ROW PREVIEW', 'VISTA PREVIA DE FILAS')} (${rows.length}/${data.total_data_rows})
                    </span>
                    <span class="dim-small">${L('Verifica prima di importare', 'Verify before importing', 'Verificar antes de importar')}</span>
                </div>
                <div class="imp-preview-scroll">
                    <table class="imp-preview-table">
                        <thead>
                            <tr>
                                <th>${L('STATO', 'STATUS', 'ESTADO')}</th>
                                <th>${L('DATA', 'DATE', 'FECHA')}</th>
                                <th>A/C</th>
                                <th>${L('TIPO', 'TYPE', 'TIPO')}</th>
                                <th>ATA</th>
                                <th>WO</th>
                                <th>${L('ORE', 'HRS', 'HRS')}</th>
                                <th>CAT / JOB</th>
                                <th>${L('DESCRIZIONE', 'DESCRIPTION', 'DESCRIPCIÓN')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${rows.length === 0 ? `<tr><td colspan="9" class="dim" style="text-align:center; padding:12px;">${L('Nessuna riga dati trovata', 'No data rows found', 'No se encontraron filas de datos')}</td></tr>` : rows.map(r => {
                                const e = r.entry || {};
                                const rowCls = r.status === 'duplicate' ? 'row-dup' : r.status === 'training' ? 'row-train' : r.status === 'error' ? 'row-err' : '';
                                const catJob = [e.category, e.job_type].filter(Boolean).join(' · ') || '—';
                                return `
                                    <tr class="${rowCls}">
                                        <td>${statusPill(r.status, r.reason)}</td>
                                        <td>${esc(r.status === 'error' ? (e.date || '—') : formatDateIT(e.date))}</td>
                                        <td class="text-label">${esc(e.reg_marks || '—')}</td>
                                        <td>${esc(e.aircraft_type || '—')}</td>
                                        <td>${esc(e.ata || '—')}</td>
                                        <td>${esc(e.work_order || '—')}</td>
                                        <td class="text-ok">${e.duration ? `${formatHours(e.duration)}h` : '—'}</td>
                                        <td>${esc(catJob)}</td>
                                        <td class="imp-col-desc">${esc(e.task_detail || r.reason || '—')}</td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
            ${errDetailsHtml}
        `;

        if (data.ready_count > 0) {
            submitBtn.disabled = false;
            submitBtn.textContent = `↑ ${L('IMPORTA', 'IMPORT', 'IMPORTAR')} ${data.ready_count} ${L('TASK', 'TASKS', 'TAREAS')} (${formatHours(data.ready_hours)} h)`;
        } else {
            submitBtn.disabled = true;
            submitBtn.textContent = data.skipped_duplicates > 0
                ? L('TUTTE GIÀ PRESENTI', 'ALL ALREADY IMPORTED', 'TODAS YA IMPORTADAS')
                : L('NESSUNA TASK DA IMPORTARE', 'NO TASKS TO IMPORT', 'NINGUNA TAREA PARA IMPORTAR');
        }
    };

    const runPreview = async (isFirstLoad = false, clearResult = true) => {
        if (!selectedFile) return;
        const seq = ++previewSeq;
        errEl.textContent = '';
        if (clearResult) resEl.innerHTML = '';
        submitBtn.disabled = true;
        submitBtn.textContent = L('ANALISI FILE...', 'ANALYZING...', 'ANALIZANDO...');

        try {
            const response = await fetch('/api/logbook/import/preview', {
                method: 'POST',
                credentials: 'same-origin',
                body: buildFormData(),
            });
            const data = await response.json();
            if (seq !== previewSeq) return;
            if (!response.ok) {
                throw new Error(data.error || `HTTP ${response.status}`);
            }
            wizardBody.classList.remove('hidden');
            renderPreviewUI(data, isFirstLoad);
        } catch (err) {
            if (seq !== previewSeq) return;
            errEl.textContent = err.message;
            bannerWrap.innerHTML = '';
            previewBox.innerHTML = '';
            submitBtn.disabled = true;
            submitBtn.textContent = L('IMPORTA CSV', 'IMPORT CSV', 'IMPORTAR CSV');
        }
    };

    const schedulePreview = (delay = 220) => {
        if (!selectedFile) return;
        clearTimeout(previewTimer);
        previewTimer = setTimeout(() => runPreview(false), delay);
    };

    const setFile = (f) => {
        selectedFile = f || null;
        customMapping = null;
        lastPreview = null;
        errEl.textContent = '';
        resEl.innerHTML = '';
        if (selectedFile) {
            const kb = Math.max(1, Math.round(selectedFile.size / 1024));
            dropzone.classList.add('compact');
            fileNameEl.textContent = `${selectedFile.name} (${kb} KB)`;
            fileHintEl.textContent = L('Clicca per cambiare file', 'Click to change file', 'Haz clic para cambiar de archivo');
            runPreview(true);
        } else {
            dropzone.classList.remove('compact');
            wizardBody.classList.add('hidden');
            bannerWrap.innerHTML = '';
            previewBox.innerHTML = '';
            fileNameEl.textContent = L('Seleziona o trascina qui un file .csv (AMOS Experience Report, AVLedger, Excel)', 'Click or drop a .csv file (AMOS Experience Report, AVLedger, Excel)', 'Selecciona o arrastra aquí un archivo .csv (AMOS Experience Report, AVLedger, Excel)');
            fileHintEl.textContent = L('Riconoscimento automatico report AMOS (intestazioni, multi-pagina, durata HH:MM, ATA, footer) · max 10 MB', 'Auto-detects AMOS reports (banners, multi-page, HH:MM duration, ATA, footers) · max 10 MB', 'Detección automática de informes AMOS (encabezados, multipágina, duración HH:MM, ATA, pies de página) · máx. 10 MB');
            submitBtn.disabled = true;
            submitBtn.textContent = L('IMPORTA CSV', 'IMPORT CSV', 'IMPORTAR CSV');
        }
    };

    fileInput.addEventListener('change', () => setFile(fileInput.files[0]));
    dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            setFile(e.dataTransfer.files[0]);
        }
    });

    // Live-refresh preview whenever defaults or flags change
    ['imp-def-cat', 'imp-def-job', 'imp-def-priv', 'imp-ac-replace', 'imp-skip-dupes', 'imp-skip-training'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', () => schedulePreview(60));
    });
    ['imp-ac-override', 'imp-reg-prefix', 'imp-def-station', 'imp-def-verified'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', () => schedulePreview(260));
    });

    document.getElementById('imp-close').addEventListener('click', closeModal);
    document.getElementById('imp-cancel').addEventListener('click', closeModal);

    document.getElementById('imp-csv-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        errEl.textContent = '';
        resEl.innerHTML = '';

        if (!selectedFile) {
            errEl.textContent = L('Seleziona prima un file CSV', 'Please select a CSV file first', 'Selecciona primero un archivo CSV');
            return;
        }

        const opts = getFormOptions();
        saveImportPrefs({
            default_category: opts.default_category,
            default_job_type: opts.default_job_type,
            default_privilege: opts.default_privilege,
            default_station: opts.default_station,
            default_verified_by: opts.default_verified_by,
            aircraft_override: opts.aircraft_override,
            aircraft_override_mode: opts.aircraft_override_mode,
            reg_prefix: opts.reg_prefix,
            skip_training: opts.skip_training,
        });

        submitBtn.disabled = true;
        submitBtn.textContent = L('IMPORTAZIONE...', 'IMPORTING...', 'IMPORTANDO...');

        try {
            const response = await fetch('/api/logbook/import/csv', {
                method: 'POST',
                credentials: 'same-origin',
                body: buildFormData(),
            });
            const data = await response.json();
            if (!response.ok) {
                throw new Error(data.error || `HTTP ${response.status}`);
            }

            const errListHtml = (data.error_details && data.error_details.length)
                ? `<details style="margin-top:6px;"><summary class="text-warn" style="cursor:pointer;">${L('Dettaglio errori', 'Error details', 'Detalle de errores')} (${data.errors})</summary><div class="dim" style="margin-top:4px; font-size:10px;">${data.error_details.map(x => esc(x)).join('<br>')}</div></details>`
                : '';

            resEl.innerHTML = `
                <div class="import-summary ${data.errors > 0 ? 'has-errors' : ''}">
                    <div>
                        <strong class="text-ok">${data.imported}</strong> ${L('task importate', 'tasks imported', 'tareas importadas')}
                        (${formatHours(data.total_hours || 0)} h)
                        · <strong class="text-label">${data.skipped_duplicates}</strong> ${L('duplicate saltate', 'duplicates skipped', 'duplicadas omitidas')}
                        ${data.skipped_training > 0 ? `· <strong class="dim">${data.skipped_training}</strong> training` : ''}
                        ${data.errors > 0 ? `· <strong class="text-warn">${data.errors}</strong> ${L('errori', 'errors', 'errores')}` : ''}
                    </div>
                    ${(data.aircraft_added > 0 || data.assessors_added > 0) ? `<div class="dim">${L('Liste aggiornate', 'Lists updated', 'Listas actualizadas')}: +${data.aircraft_added} ${L('aeromobili', 'aircraft', 'aeronaves')} · +${data.assessors_added} assessors</div>` : ''}
                    ${errListHtml}
                </div>
            `;

            toast(L(`Importate ${data.imported} task (${formatHours(data.total_hours || 0)} h)`, `Imported ${data.imported} tasks (${formatHours(data.total_hours || 0)} h)`, `Importadas ${data.imported} tareas (${formatHours(data.total_hours || 0)} h)`), data.imported > 0 ? 'ok' : 'info');
            await refreshAll();
            // Refresh preview state while keeping the import summary visible
            await runPreview(false, false);
        } catch (err) {
            errEl.textContent = err.message;
            submitBtn.disabled = false;
            submitBtn.textContent = L('IMPORTA CSV', 'IMPORT CSV', 'IMPORTAR CSV');
        }
    });
}
