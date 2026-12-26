import { esc, toast } from '../api.js';
import { L } from '../i18n.js';
import { AN_BOLTS, RIVET_REF, ALL_DRILLS, AWG_TABLE, M39029_CONTACTS, PIDG_TERMINALS, LOCKWIRE_REF, ARINC429_LABELS, ATA_ZONES, NATO_PHONETIC, AVIATION_ACRONYMS } from '../tools_data.js';

const M39029_LABEL_ES = {
    '22D': 'Verde / Blanco',
    '20': 'Rojo / Blanco',
    '16': 'Azul / Blanco',
    '12': 'Amarillo / Blanco',
};

const RAMP_TIMERS_STORAGE_KEY = 'avledger_ramp_timers_v1';

const state = {
    activeTab: 'torque', // 'torque' | 'conv' | 'tires' | 'hardware' | 'avionics' | 'timers' | 'mix' | 'airdata'
    fuelDensity: 0.80,
    n2Unit: 'psi',
    n2LoadMode: 'same', // 'same' | 'to_loaded' | 'to_unloaded'
    drillFilter: 'COMMON', // 'COMMON' | 'NUM' | 'LET' | 'FRAC' | 'ALL'
    drillQuery: '',
    boltQuery: '',
    ohmHistory: ['v', 'i'],
    wireReturn: '2wire', // '2wire' | 'ground'
    arincBitOrder: 'bus', // 'bus' (reversed label, ARINC standard) | 'direct'
    acronymQuery: '',
    rampTimers: [],
    rampTimerInterval: null,
    rampSoundEnabled: true,
    mixMode: 'total', // 'total' | 'from_base'
    mixUnit: 'g', // 'g' | 'oz'
};

const TORQUE_TO_NM = {
    nm: 1,
    danm: 10,
    lbfft: 1.3558179483314004,
    lbfin: 0.1129848290276167,
    kgfm: 9.80665,
};

const PRESSURE_TO_PSI = {
    psi: 1,
    bar: 14.503773773,
    kpa: 0.14503773773,
    hpa: 0.014503773773,
    inhg: 0.491154152,
};

const INCH_FRACTIONS = [
    { frac: '1/16"', dec: 1 / 16, dash: '' },
    { frac: '3/32"', dec: 3 / 32, dash: '-3 (Rivet)' },
    { frac: '1/8"', dec: 1 / 8, dash: '-2 (Tube) · -4 (Rivet)' },
    { frac: '5/32"', dec: 5 / 32, dash: '-5 (Rivet)' },
    { frac: '3/16"', dec: 3 / 16, dash: '-3 (AN3) · -6 (Rivet)' },
    { frac: '7/32"', dec: 7 / 32, dash: '' },
    { frac: '1/4"', dec: 1 / 4, dash: '-4 (AN4) · -8 (Rivet)' },
    { frac: '9/32"', dec: 9 / 32, dash: '' },
    { frac: '5/16"', dec: 5 / 16, dash: '-5 (AN5)' },
    { frac: '11/32"', dec: 11 / 32, dash: '' },
    { frac: '3/8"', dec: 3 / 8, dash: '-6 (AN6)' },
    { frac: '7/16"', dec: 7 / 16, dash: '-7 (AN7)' },
    { frac: '1/2"', dec: 1 / 2, dash: '-8 (AN8)' },
    { frac: '9/16"', dec: 9 / 16, dash: '-9 (AN9)' },
    { frac: '5/8"', dec: 5 / 8, dash: '-10 (AN10)' },
    { frac: '11/16"', dec: 11 / 16, dash: '' },
    { frac: '3/4"', dec: 3 / 4, dash: '-12 (AN12)' },
    { frac: '13/16"', dec: 13 / 16, dash: '' },
    { frac: '7/8"', dec: 7 / 8, dash: '-14 (AN14)' },
    { frac: '15/16"', dec: 15 / 16, dash: '' },
    { frac: '1"', dec: 1, dash: '-16 (AN16)' },
];

function fmt(val, digits = 2) {
    if (!Number.isFinite(val)) return '—';
    const fixed = val.toFixed(digits);
    return fixed.replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

export function destroyTools() {
    if (state.rampTimerInterval) {
        clearInterval(state.rampTimerInterval);
        state.rampTimerInterval = null;
    }
}

export function renderTools(root, _ctx, params = {}) {
    destroyTools();
    if (params && ['torque', 'conv', 'tires', 'hardware', 'avionics', 'timers', 'mix', 'airdata'].includes(params.tab)) {
        state.activeTab = params.tab;
    }

    root.innerHTML = `
        <div class="header-bar">
            <div>
                <div class="header-title">UTILITIES</div>
                <div class="header-sub">${L('CALCOLATORI DA RAMPA AME · TORQUE · CONVERTER · N₂ · HARDWARE · AVIONICS · TIMERS · MIX · AIR DATA', 'AME FIELD CALCULATORS · TORQUE · CONVERTERS · N₂ · HARDWARE · AVIONICS · TIMERS · MIX · AIR DATA', 'CALCULADORAS DE LÍNEA TMA/AME · TORQUE · CONVERSORES · N₂ · HARDWARE · AVIONICS · TIMERS · MIX · AIR DATA')}</div>
            </div>
        </div>

        <div class="subtabs-bar" role="tablist">
            <button type="button" class="subtab-btn" data-tool-tab="torque"><span>TORQUE &amp; CROWFOOT</span></button>
            <button type="button" class="subtab-btn" data-tool-tab="conv"><span>CONVERTER</span></button>
            <button type="button" class="subtab-btn" data-tool-tab="tires"><span>TIRES / N₂</span></button>
            <button type="button" class="subtab-btn" data-tool-tab="hardware"><span>HARDWARE &amp; SHEET METAL</span></button>
            <button type="button" class="subtab-btn" data-tool-tab="avionics"><span>AVIONICS / ELEC</span></button>
            <button type="button" class="subtab-btn" data-tool-tab="timers">
                <span>${L('TIMERS & LEAK', 'TIMERS & LEAK', 'TIMERS Y FUGAS')}</span>
                <span class="subtab-count hidden" id="tool-tab-timers-badge" style="color:var(--ok); border-color:rgba(56,217,74,0.5);">0</span>
            </button>
            <button type="button" class="subtab-btn" data-tool-tab="mix"><span>${L('SEALANT / MIX', 'SEALANT / MIX', 'SELLANTE / MIX')}</span></button>
            <button type="button" class="subtab-btn" data-tool-tab="airdata"><span>${L('AIR DATA & REF', 'AIR DATA & REF', 'AIR DATA Y REF')}</span></button>
        </div>

        <!-- TAB 1: TORQUE & CROWFOOT -->
        <div id="tool-pane-torque">
            <div class="tools-grid-2">
                <!-- Torque Extension / Crowfoot Calculator -->
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">TORQUE EXTENSION / CROWFOOT</span>
                        <span class="dim-small">Tw = Ta · L / (L + E·cos θ)</span>
                    </div>

                    <div class="form-grid-3">
                        <div class="field-group">
                            <label class="field-label" for="tq-ta">${L('COPPIA AMM (Ta)', 'AMM TORQUE (Ta)', 'PAR DE APRIETE AMM (Ta)')}</label>
                            <input type="number" id="tq-ta" class="field-input" step="any" min="0" value="100">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="tq-drag" title="${L('Coppia di attrito / prevalente per dadi autobloccanti (MS21042 / AN365)', 'Prevailing / run-on drag torque for self-locking nuts (MS21042 / AN365)', 'Par de arrastre / fricción para tuercas autoblocantes (MS21042 / AN365)')}">${L('+ DRAG / RUN-ON', '+ DRAG / RUN-ON', '+ DRAG / RUN-ON')}</label>
                            <input type="number" id="tq-drag" class="field-input" step="any" min="0" value="0" placeholder="0">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="tq-unit">${L('UNITÀ COPPIA', 'TORQUE UNIT', 'UNIDAD DE PAR')}</label>
                            <select id="tq-unit" class="field-select">
                                <option value="nm">N·m</option>
                                <option value="danm">daN·m</option>
                                <option value="lbfin">lbf·in</option>
                                <option value="lbfft">lbf·ft</option>
                            </select>
                        </div>
                    </div>

                    <div class="form-grid-3" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="tq-l" title="${L('Centro impugnatura ↔ centro quadro', 'Center of grip ↔ center of drive', 'Centro empuñadura ↔ centro cuadradillo')}">${L('CHIAVE (L)', 'WRENCH (L)', 'LLAVE (L)')}</label>
                            <input type="number" id="tq-l" class="field-input" step="any" min="0.1" value="300">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="tq-e" title="${L('Centro quadro ↔ centro dado', 'Center of drive ↔ center of fastener', 'Centro cuadradillo ↔ centro tuerca')}">${L('PROLUNGA (E)', 'EXTENSION (E)', 'EXTENSIÓN (E)')}</label>
                            <input type="number" id="tq-e" class="field-input" step="any" min="0" value="50">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="tq-len-unit">${L('UNITÀ L / E', 'L / E UNIT', 'UNIDAD L / E')}</label>
                            <select id="tq-len-unit" class="field-select">
                                <option value="mm">mm</option>
                                <option value="in">in</option>
                            </select>
                        </div>
                    </div>
                    <div class="dim-small" style="margin-top:5px;">
                        ${L('L = centro impugnatura ↔ centro quadro · E = centro quadro ↔ centro dado', 'L = grip center ↔ drive center · E = drive center ↔ fastener center', 'L = centro empuñadura ↔ centro cuadradillo · E = centro cuadradillo ↔ centro tuerca')}
                    </div>

                    <div class="field-group" style="margin-top:10px;">
                        <label class="field-label" for="tq-angle">${L('ANGOLO ADATTATORE (θ)', 'ADAPTER ANGLE (θ)', 'ÁNGULO ADAPTADOR (θ)')} <span class="field-hint">${L('0° in linea · 90° perp.', '0° inline · 90° perp.', '0° en línea · 90° perp.')}</span></label>
                        <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
                            <button type="button" class="toggle-btn active" data-tq-ang="0">0°</button>
                            <button type="button" class="toggle-btn" data-tq-ang="45">45°</button>
                            <button type="button" class="toggle-btn" data-tq-ang="90">90°</button>
                            <button type="button" class="toggle-btn" data-tq-ang="180">180°</button>
                            <input type="number" id="tq-angle" class="field-input" value="0" min="0" max="180" step="1" style="width:78px; margin-left:auto;">
                        </div>
                    </div>

                    <div class="wrench-svg-wrap" id="tq-svg-wrap"></div>

                    <div class="readout-box" id="tq-result-box">
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <span class="readout-label">${L('IMPOSTA SU CHIAVE DINAMOMETRICA (Tw)', 'SET ON TORQUE WRENCH (Tw)', 'AJUSTAR EN LLAVE DINAMOMÉTRICA (Tw)')}</span>
                            <button type="button" class="btn-ghost btn-sm" id="tq-copy-btn">${L('COPIA', 'COPY', 'COPIAR')}</button>
                        </div>
                        <div class="readout-big" id="tq-tw-val">—</div>
                        <div class="readout-sub" id="tq-tw-sub">—</div>
                    </div>
                </div>

                <!-- Live Multi-Unit Torque Converter + Range Helper -->
                <div style="display:flex; flex-direction:column; gap:12px; min-width:0;">
                    <div class="panel">
                        <div class="panel-header">
                            <span class="panel-label">${L('CONVERSIONE RAPIDA COPPIA', 'QUICK TORQUE CONVERTER', 'CONVERSOR RÁPIDO DE TORQUE')}</span>
                            <span class="dim-small">${L('DIGITA IN QUALSIASI CAMPO', 'TYPE IN ANY FIELD', 'ESCRIBE EN CUALQUIER CAMPO')}</span>
                        </div>
                        <div class="conv-grid">
                            <div class="field-group">
                                <label class="field-label" for="tc-nm">N·m</label>
                                <input type="number" id="tc-nm" data-tc="nm" class="field-input" step="any" value="10">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="tc-danm">daN·m</label>
                                <input type="number" id="tc-danm" data-tc="danm" class="field-input" step="any">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="tc-lbfin">lbf·in</label>
                                <input type="number" id="tc-lbfin" data-tc="lbfin" class="field-input" step="any">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="tc-lbfft">lbf·ft</label>
                                <input type="number" id="tc-lbfft" data-tc="lbfft" class="field-input" step="any">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="tc-kgfm">kgf·m</label>
                                <input type="number" id="tc-kgfm" data-tc="kgfm" class="field-input" step="any">
                            </div>
                        </div>
                    </div>

                    <div class="panel">
                        <div class="panel-header">
                            <span class="panel-label">${L('RANGE AMM (MIN – MAX → TARGET MEDIO)', 'AMM RANGE (MIN – MAX → MID TARGET)', 'RANGO AMM (MIN – MAX → OBJETIVO MEDIO)')}</span>
                            <span class="dim-small">${L('CONVERSIONE AUTOMATICA', 'AUTO CONVERSION', 'CONVERSIÓN AUTOMÁTICA')}</span>
                        </div>
                        <div class="form-grid-2">
                            <div class="field-group">
                                <label class="field-label" for="tr-min">MIN</label>
                                <input type="number" id="tr-min" class="field-input" step="any" value="100">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="tr-max">MAX</label>
                                <input type="number" id="tr-max" class="field-input" step="any" value="120">
                            </div>
                        </div>
                        <div class="form-grid-2" style="margin-top:8px;">
                            <div class="field-group">
                                <label class="field-label" for="tr-drag">${L('+ DRAG / RUN-ON', '+ DRAG / RUN-ON', '+ DRAG / RUN-ON')}</label>
                                <input type="number" id="tr-drag" class="field-input" step="any" min="0" value="0" placeholder="0">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="tr-unit">${L('UNITÀ AMM', 'AMM UNIT', 'UNIDAD AMM')}</label>
                                <select id="tr-unit" class="field-select">
                                    <option value="lbfin" selected>lbf·in</option>
                                    <option value="lbfft">lbf·ft</option>
                                    <option value="nm">N·m</option>
                                    <option value="danm">daN·m</option>
                                </select>
                            </div>
                        </div>
                        <div class="readout-box cyan" id="tr-result" style="margin-top:10px;"></div>
                    </div>
                </div>
            </div>
        </div>

        <!-- TAB 2: AVIATION CONVERTERS -->
        <div id="tool-pane-conv" class="hidden">
            <div class="tools-grid-2">
                <!-- Pressure -->
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">${L('PRESSIONE (HYD / TIRES / OLEO / PNEU)', 'PRESSURE (HYD / TIRES / OLEO / PNEU)', 'PRESIÓN (HYD / NEUMÁTICOS / OLEO / PNEU)')}</span>
                        <span class="dim-small">LIVE</span>
                    </div>
                    <div class="conv-grid">
                        <div class="field-group">
                            <label class="field-label" for="pr-psi">PSI</label>
                            <input type="number" id="pr-psi" data-pr="psi" class="field-input" step="any" value="200">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="pr-bar">bar</label>
                            <input type="number" id="pr-bar" data-pr="bar" class="field-input" step="any">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="pr-kpa">kPa</label>
                            <input type="number" id="pr-kpa" data-pr="kpa" class="field-input" step="any">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="pr-hpa">hPa / mbar</label>
                            <input type="number" id="pr-hpa" data-pr="hpa" class="field-input" step="any">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="pr-inhg">inHg</label>
                            <input type="number" id="pr-inhg" data-pr="inhg" class="field-input" step="any">
                        </div>
                    </div>
                </div>

                <!-- Fuel Mass <-> Volume -->
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">${L('CARBURANTE (MASSA ↔ VOLUME)', 'FUEL (MASS ↔ VOLUME)', 'COMBUSTIBLE (MASA ↔ VOLUMEN)')}</span>
                        <span class="dim-small">JET A-1 / SG</span>
                    </div>
                    <div class="field-group" style="margin-bottom:10px;">
                        <label class="field-label" for="fl-sg">${L('DENSITÀ (kg/L)', 'DENSITY (kg/L)', 'DENSIDAD (kg/L)')} <span class="field-hint">Std Jet A-1 = 0.80</span></label>
                        <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
                            <button type="button" class="toggle-btn" data-sg="0.78">0.78</button>
                            <button type="button" class="toggle-btn" data-sg="0.79">0.79</button>
                            <button type="button" class="toggle-btn active" data-sg="0.80">0.80</button>
                            <button type="button" class="toggle-btn" data-sg="0.81">0.81</button>
                            <button type="button" class="toggle-btn" data-sg="0.82">0.82</button>
                            <input type="number" id="fl-sg" class="field-input" step="0.005" min="0.5" max="1.2" value="0.80" style="width:76px; margin-left:auto;">
                        </div>
                    </div>
                    <div class="conv-grid">
                        <div class="field-group">
                            <label class="field-label" for="fu-kg">kg</label>
                            <input type="number" id="fu-kg" data-fu="kg" class="field-input" step="any" value="1000">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="fu-lb">lb</label>
                            <input type="number" id="fu-lb" data-fu="lb" class="field-input" step="any">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="fu-l">${L('Litri (L)', 'Liters (L)', 'Litros (L)')}</label>
                            <input type="number" id="fu-l" data-fu="l" class="field-input" step="any">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="fu-usg">US Gal</label>
                            <input type="number" id="fu-usg" data-fu="usg" class="field-input" step="any">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="fu-impg">Imp Gal</label>
                            <input type="number" id="fu-impg" data-fu="impg" class="field-input" step="any">
                        </div>
                    </div>
                </div>

                <!-- Temperature & ISA -->
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">${L('TEMPERATURA & ISA DEVIATION', 'TEMPERATURE & ISA DEVIATION', 'TEMPERATURA Y DESVIACIÓN ISA')}</span>
                        <span class="dim-small">OAT / ALT</span>
                    </div>
                    <div class="conv-grid">
                        <div class="field-group">
                            <label class="field-label" for="tp-c">°C (OAT)</label>
                            <input type="number" id="tp-c" data-tp="c" class="field-input" step="any" value="15">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="tp-f">°F</label>
                            <input type="number" id="tp-f" data-tp="f" class="field-input" step="any">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="tp-k">K</label>
                            <input type="number" id="tp-k" data-tp="k" class="field-input" step="any">
                        </div>
                    </div>
                    <div class="form-grid-2" style="margin-top:10px; padding-top:10px; border-top:1px solid var(--line);">
                        <div class="field-group">
                            <label class="field-label" for="isa-alt">${L('ALTITUDINE (ft)', 'ALTITUDE (ft)', 'ALTITUD (ft)')}</label>
                            <input type="number" id="isa-alt" class="field-input" step="100" value="0">
                        </div>
                        <div class="field-group">
                            <label class="field-label">${L('ISA / DEVIAZIONE', 'ISA / DEVIATION', 'ISA / DESVIACIÓN')}</label>
                            <div class="field-input tabular" id="isa-out" style="background:var(--panel2); color:var(--warn);">ISA +0°C</div>
                        </div>
                    </div>
                </div>

                <!-- Length & Inch Fractions (AN/NAS Hardware) -->
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">${L('LUNGHEZZE & FRAZIONI POLLICI (AN / NAS)', 'LENGTH & INCH FRACTIONS (AN / NAS)', 'LONGITUD Y FRACCIONES DE PULGADA (AN / NAS)')}</span>
                        <span class="dim-small">1 in = 25.4 mm</span>
                    </div>
                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="ln-mm">${L('MILLIMETRI (mm)', 'MILLIMETERS (mm)', 'MILÍMETROS (mm)')}</label>
                            <input type="number" id="ln-mm" data-ln="mm" class="field-input" step="any" value="25.4">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="ln-in">${L('POLLICI (in)', 'INCHES (in)', 'PULGADAS (in)')}</label>
                            <input type="number" id="ln-in" data-ln="in" class="field-input" step="any" value="1">
                        </div>
                    </div>
                    <div class="frac-table-wrap">
                        <table class="frac-table">
                            <thead>
                                <tr>
                                    <th>${L('FRAZIONE', 'FRACTION', 'FRACCIÓN')}</th>
                                    <th>${L('DECIMALE (in)', 'DECIMAL (in)', 'DECIMAL (in)')}</th>
                                    <th>mm</th>
                                    <th>DASH (1/16" · RIVET 1/32")</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${INCH_FRACTIONS.map(f => `
                                    <tr>
                                        <td class="text-warn">${f.frac}</td>
                                        <td>${f.dec.toFixed(4)}</td>
                                        <td class="text-label">${(f.dec * 25.4).toFixed(2)} mm</td>
                                        <td class="dim">${f.dash || '—'}</td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            <!-- Refuel Uplift / Discrepancy Check (Ramp Turnaround) -->
            <div class="panel" style="margin-top:12px;">
                <div class="panel-header">
                    <span class="panel-label">${L('CONTROLLO RIFORNIMENTO & DISCREPANZA (REFUEL UPLIFT CHECK)', 'REFUEL UPLIFT & DISCREPANCY CHECK', 'CONTROL DE REPOSTAJE Y DISCREPANCIA (REFUEL UPLIFT CHECK)')}</span>
                    <span class="dim-small">ATA 12-11 · TURNAROUND</span>
                </div>
                <div class="form-grid-3">
                    <div class="field-group">
                        <label class="field-label" for="rf-before">${L('FOB PRIMA (BEFORE)', 'FOB BEFORE', 'FOB ANTES (BEFORE)')}</label>
                        <div style="display:flex; gap:6px;">
                            <input type="number" id="rf-before" class="field-input" step="any" min="0" value="3200">
                            <select id="rf-mass-unit" class="field-select" style="width:74px; flex-shrink:0;">
                                <option value="kg" selected>kg</option>
                                <option value="lb">lb</option>
                            </select>
                        </div>
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="rf-uplift">${L('UPLIFT BOTTE (METER)', 'BOWSER UPLIFT', 'CARGA CISTERNA (UPLIFT)')}</label>
                        <div style="display:flex; gap:6px;">
                            <input type="number" id="rf-uplift" class="field-input" step="any" min="0" value="4500">
                            <select id="rf-vol-unit" class="field-select" style="width:86px; flex-shrink:0;">
                                <option value="l" selected>L</option>
                                <option value="usg">US Gal</option>
                            </select>
                        </div>
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="rf-sg">${L('DENSITÀ TICKET (kg/L)', 'TICKET DENSITY (kg/L)', 'DENSIDAD TICKET (kg/L)')}</label>
                        <input type="number" id="rf-sg" class="field-input" step="0.001" min="0.5" max="1.2" value="0.800">
                    </div>
                </div>
                <div class="form-grid-2" style="margin-top:10px; align-items:end;">
                    <div class="field-group">
                        <label class="field-label" for="rf-ind">${L('FOB INDICATO DOPO (FQIS / ECAM) — OPZIONALE', 'INDICATED FOB AFTER (FQIS / ECAM) — OPTIONAL', 'FOB INDICADO DESPUÉS (FQIS / ECAM) — OPCIONAL')}</label>
                        <input type="number" id="rf-ind" class="field-input" step="any" min="0" placeholder="${L('es. 6820 (lascia vuoto per solo calcolo atteso)', 'e.g. 6820 (leave blank for expected FOB only)', 'ej. 6820 (dejar vacío solo para FOB esperado)')}">
                    </div>
                    <div class="readout-box cyan" id="rf-result-box" style="margin-top:0; padding:10px 12px;"></div>
                </div>
                <div class="disclaimer-note">
                    ${L(
                        'Soglie indicative: Δ ≤ 2% OK · > 2% verificare limiti AMM 12-11 / FCOM (dipendono da tipo aeromobile, pitch/roll piazzale e temperatura carburante).',
                        'Reference bands: Δ ≤ 2% OK · > 2% check AMM 12-11 / FCOM discrepancy limits (vary by aircraft type, ramp attitude, and fuel temperature).',
                        'Bandas de referencia: Δ ≤ 2% OK · > 2% comprobar límites AMM 12-11 / FCOM (varían según tipo de aeronave, pendiente de plataforma y temperatura del combustible).'
                    )}
                </div>
            </div>
        </div>

        <!-- TAB 4: TIRES / NITROGEN TEMP COMPENSATION -->
        <div id="tool-pane-tires" class="hidden">
            <div class="panel">
                <div class="panel-header">
                    <span class="panel-label">${L('COMPENSAZIONE PRESSIONE AZOTO (N₂) CON TEMPERATURA', 'NITROGEN (N₂) PRESSURE TEMPERATURE COMPENSATION', 'COMPENSACIÓN DE PRESIÓN DE NITRÓGENO (N₂) POR TEMPERATURA')}</span>
                    <span class="dim-small">${L('LEGGE GAS IDEALI · PRESSIONE ASSOLUTA', 'IDEAL GAS LAW · ABSOLUTE PRESSURE', 'LEY DE GASES IDEALES · PRESIÓN ABSOLUTA')}</span>
                </div>

                <div class="form-grid-2">
                    <div class="field-group">
                        <label class="field-label" for="n2-p1">${L('PRESSIONE NOMINALE AMM (P₁)', 'AMM NOMINAL PRESSURE (P₁)', 'PRESIÓN NOMINAL AMM (P₁)')}</label>
                        <input type="number" id="n2-p1" class="field-input" step="any" min="0" value="200">
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="n2-unit">${L('UNITÀ', 'UNIT', 'UNIDAD')}</label>
                        <select id="n2-unit" class="field-select">
                            <option value="psi" selected>PSI</option>
                            <option value="bar">bar</option>
                        </select>
                    </div>
                </div>

                <div class="form-grid-2" style="margin-top:10px;">
                    <div class="field-group">
                        <label class="field-label" for="n2-t1">${L('TEMP. RIFERIMENTO AMM (T₁ °C)', 'AMM REFERENCE TEMP. (T₁ °C)', 'TEMP. REFERENCIA AMM (T₁ °C)')}</label>
                        <input type="number" id="n2-t1" class="field-input" step="1" value="15">
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="n2-t2">${L('TEMP. AMBIENTE / PNEUMATICO (T₂ °C)', 'AMBIENT / TIRE TEMP. (T₂ °C)', 'TEMP. AMBIENTE / NEUMÁTICO (T₂ °C)')}</label>
                        <input type="number" id="n2-t2" class="field-input" step="1" value="35">
                    </div>
                </div>

                <div class="field-group" style="margin-top:10px;">
                    <label class="field-label">${L('STATO CARICO PNEUMATICO (LOADED ↔ UNLOADED ±4%)', 'TIRE LOAD STATE (LOADED ↔ UNLOADED ±4%)', 'ESTADO DE CARGA NEUMÁTICO (LOADED ↔ UNLOADED ±4%)')}</label>
                    <div style="display:flex; gap:6px; flex-wrap:wrap;">
                        <button type="button" class="toggle-btn active" data-n2-load="same">${L('STESSO STATO (×1.00)', 'SAME STATE (×1.00)', 'MISMO ESTADO (×1.00)')}</button>
                        <button type="button" class="toggle-btn" data-n2-load="to_loaded">UNLOADED → LOADED (+4%)</button>
                        <button type="button" class="toggle-btn" data-n2-load="to_unloaded">LOADED → UNLOADED (−4%)</button>
                    </div>
                </div>

                <div class="readout-box ok" id="n2-result-box">
                    <div class="readout-label">${L('PRESSIONE COMPENSATA ATTESA (P₂)', 'EXPECTED COMPENSATED PRESSURE (P₂)', 'PRESIÓN COMPENSADA ESPERADA (P₂)')}</div>
                    <div class="readout-big" id="n2-p2-val" style="color:var(--ok);">—</div>
                    <div class="readout-sub" id="n2-p2-sub">—</div>
                </div>

                <div class="disclaimer-note">
                    ${L(
                        "Calcolo basato su P₂_abs = P₁_abs · (T₂_K / T₁_K) con P_atm = 14.7 PSI (1.013 bar) e fattore ±4% Loaded/Unloaded. Per pneumatici caldi post-atterraggio, soglie di sostituzione per underinflation o ammortizzatori, verificare sempre l'AMM (ATA 12 / ATA 32).",
                        "Calculated via P₂_abs = P₁_abs · (T₂_K / T₁_K) using P_atm = 14.7 PSI (1.013 bar) and ±4% Loaded/Unloaded factor. For hot post-landing tires, underinflation removal limits, or shock struts, always consult the aircraft AMM (ATA 12 / ATA 32).",
                        "Calculado mediante P₂_abs = P₁_abs · (T₂_K / T₁_K) usando P_atm = 14.7 PSI (1.013 bar) y factor ±4% Cargado/Descargado. Para neumáticos calientes tras el aterrizaje, límites de sustitución por baja presión o amortiguadores, consulta siempre el AMM (ATA 12 / ATA 32)."
                    )}
                </div>
            </div>
        </div>

        <!-- TAB 4: HARDWARE, DRILL & SOCKET REF -->
        <div id="tool-pane-hardware" class="hidden">
            <div class="tools-grid-2">
                <!-- Drill Size Finder & Nearest Match -->
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">${L('TROVA PUNTA TRAPANO (DRILL FINDER)', 'DRILL SIZE & NEAREST FINDER', 'BUSCADOR DE BROCAS (DRILL FINDER)')}</span>
                        <span class="dim-small">#1–#60 · A–Z · FRAC · mm</span>
                    </div>

                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="hw-drill-dia">${L('DIAMETRO TARGET', 'TARGET DIAMETER', 'DIÁMETRO OBJETIVO')}</label>
                            <input type="number" id="hw-drill-dia" class="field-input" step="any" min="0" placeholder="${L('es.', 'e.g.', 'ej.')} 3.25 / 0.1285">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="hw-drill-unit">${L('UNITÀ', 'UNIT', 'UNIDAD')}</label>
                            <select id="hw-drill-unit" class="field-select">
                                <option value="mm">mm</option>
                                <option value="in">${L('in (pollici)', 'in (inches)', 'in (pulgadas)')}</option>
                            </select>
                        </div>
                    </div>

                    <div class="readout-box cyan" id="hw-drill-nearest" style="margin-top:10px; padding:10px 12px;">
                        <div class="readout-label">${L('PUNTE PIÙ VICINE', 'NEAREST DRILL MATCHES', 'BROCAS MÁS CERCANAS')}</div>
                        <div class="readout-sub" style="margin-top:4px;">${L('Inserisci un diametro sopra per trovare subito la punta # / Lettera / Frazione più vicina.', 'Enter a diameter above to find the closest # / Letter / Fractional drill.', 'Introduce un diámetro arriba para encontrar al instante la broca # / Letra / Fracción más cercana.')}</div>
                    </div>

                    <div style="display:flex; flex-wrap:wrap; gap:5px; margin-top:12px; align-items:center;">
                        <button type="button" class="toggle-btn active" data-drill-filter="COMMON">${L('COMUNI', 'COMMON', 'COMUNES')}</button>
                        <button type="button" class="toggle-btn" data-drill-filter="NUM">#1–#60</button>
                        <button type="button" class="toggle-btn" data-drill-filter="LET">A–Z</button>
                        <button type="button" class="toggle-btn" data-drill-filter="FRAC">${L('FRAZIONI', 'FRAC', 'FRACCIONES')}</button>
                        <button type="button" class="toggle-btn" data-drill-filter="ALL">${L('TUTTE', 'ALL', 'TODAS')}</button>
                    </div>

                    <div class="field-group" style="margin-top:8px;">
                        <input type="text" id="hw-drill-search" class="field-input" placeholder="${L('Filtra es. #30, #40, F, rivet, tap, 4.8...', 'Filter e.g. #30, #40, F, rivet, tap, 4.8...', 'Filtrar ej. #30, #40, F, rivet, tap, 4.8...')}">
                    </div>

                    <div class="table-scroll" style="margin-top:8px; max-height:290px;">
                        <table class="data-table">
                            <thead>
                                <tr>
                                    <th>DRILL</th>
                                    <th>INCH</th>
                                    <th>MM</th>
                                    <th>${L('USO TIPICO', 'TYPICAL USE', 'USO TÍPICO')}</th>
                                </tr>
                            </thead>
                            <tbody id="hw-drill-tbody"></tbody>
                        </table>
                    </div>
                </div>

                <!-- Right Column: AN/NAS Bolts + Rivet/Hi-Lok Grip Calculator -->
                <div style="display:flex; flex-direction:column; gap:12px; min-width:0;">
                    <div class="panel">
                        <div class="panel-header">
                            <span class="panel-label">${L('AN / NAS BOLTS · SOCKETS · TORQUE', 'AN / NAS BOLTS · SOCKETS · TORQUE', 'PERNOS AN / NAS · VASOS · TORQUE')}</span>
                            <span class="dim-small">AC 43.13-1B REF</span>
                        </div>
                        <div class="field-group" style="margin-bottom:8px;">
                            <input type="text" id="hw-bolt-search" class="field-input" placeholder="${L('Cerca AN4, 3/8, 7/16, 10-32...', 'Search AN4, 3/8, 7/16, 10-32...', 'Buscar AN4, 3/8, 7/16, 10-32...')}">
                        </div>
                        <div class="table-scroll">
                            <table class="data-table">
                                <thead>
                                    <tr>
                                        <th>BOLT</th>
                                        <th>DIA</th>
                                        <th>UNF</th>
                                        <th>${L('CHIAVE (TESTA/DADO)', 'SOCKET (HEAD/NUT)', 'VASO (CAB./TUERCA)')}</th>
                                        <th>CLEAR. DRILL</th>
                                        <th>TORQUE (in·lb / N·m)</th>
                                    </tr>
                                </thead>
                                <tbody id="hw-bolt-tbody"></tbody>
                            </table>
                        </div>
                        <div class="disclaimer-note">
                            ${L(
                                'Coppie standard a secco per dadi a trazione (AC 43.13-1B Tab. 7-1). Verificare sempre AMM / SRM prima del serraggio.',
                                'Standard dry tension-nut torque values (AC 43.13-1B Table 7-1). Always verify against AMM / SRM prior to torquing.',
                                'Valores estándar de par de apriete en seco para tuercas a tracción (AC 43.13-1B Tabla 7-1). Verificar siempre en el AMM / SRM antes de aplicar torque.'
                            )}
                        </div>
                    </div>

                    <div class="panel">
                        <div class="panel-header">
                            <span class="panel-label">${L('RIVETTI & HI-LOK GRIP LENGTH', 'RIVETS & HI-LOK GRIP LENGTH', 'REMACHES Y LONGITUD DE GRIP HI-LOK')}</span>
                            <span class="dim-small">MS20470 / MS20426</span>
                        </div>

                        <div class="form-grid-3">
                            <div class="field-group">
                                <label class="field-label" for="rv-stack">${L('SPESSORE PACK', 'MATERIAL STACK', 'ESPESOR MATERIAL')}</label>
                                <input type="number" id="rv-stack" class="field-input" step="any" min="0" value="3.2">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="rv-unit">${L('UNITÀ', 'UNIT', 'UNIDAD')}</label>
                                <select id="rv-unit" class="field-select">
                                    <option value="mm">mm</option>
                                    <option value="in">in</option>
                                </select>
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="rv-dash">${L('DIAMETRO RIVETTO', 'RIVET DASH', 'DIÁMETRO REMACHE')}</label>
                                <select id="rv-dash" class="field-select">
                                    <option value="-3">-3 (3/32")</option>
                                    <option value="-4" selected>-4 (1/8")</option>
                                    <option value="-5">-5 (5/32")</option>
                                    <option value="-6">-6 (3/16")</option>
                                    <option value="-8">-8 (1/4")</option>
                                </select>
                            </div>
                        </div>

                        <div class="readout-box ok" id="rv-grip-out" style="margin-top:10px; padding:10px 12px;"></div>

                        <div class="table-scroll" style="margin-top:10px;">
                            <table class="data-table">
                                <thead>
                                    <tr>
                                        <th>DASH</th>
                                        <th>DIA</th>
                                        <th>DRILL</th>
                                        <th>SHOP 1.5D</th>
                                        <th>H 0.5D</th>
                                        <th>EDGE 2D</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${RIVET_REF.map(r => `
                                        <tr>
                                            <td class="mono text-warn"><strong>${r.dash}</strong></td>
                                            <td class="mono">${r.diaIn} <span class="dim">(${fmt(r.diaMm, 2)})</span></td>
                                            <td class="mono text-label">${r.drill}</td>
                                            <td class="mono">${r.shopDia}</td>
                                            <td class="mono">${r.shopH}</td>
                                            <td class="mono">${r.edge2D}</td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Sheet Metal (Bend Allowance / Setback / Rivet Patch Layout) & Safety Wire / Lockwire -->
            <div class="tools-grid-2" style="margin-top:12px;">
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">${L('SHEET METAL · BEND ALLOWANCE & RIVET LAYOUT', 'SHEET METAL · BEND ALLOWANCE & RIVET LAYOUT', 'CHAPA · BEND ALLOWANCE Y DISTRIBUCIÓN REMACHES')}</span>
                        <span class="dim-small">AC 43.13-1B</span>
                    </div>

                    <div class="form-grid-3">
                        <div class="field-group">
                            <label class="field-label" for="sm-thick">${L('SPESSORE (T)', 'THICKNESS (T)', 'ESPESOR (T)')}</label>
                            <input type="number" id="sm-thick" class="field-input" step="any" min="0.001" value="1.0">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="sm-rad">${L('RAGGIO INT. (R)', 'BEND RADIUS (R)', 'RADIO INT. (R)')}</label>
                            <input type="number" id="sm-rad" class="field-input" step="any" min="0" value="3.0">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="sm-unit">${L('UNITÀ', 'UNIT', 'UNIDAD')}</label>
                            <select id="sm-unit" class="field-select">
                                <option value="mm" selected>mm</option>
                                <option value="in">in</option>
                            </select>
                        </div>
                    </div>

                    <div class="form-grid-2" style="margin-top:8px;">
                        <div class="field-group">
                            <label class="field-label" for="sm-ang">${L('ANGOLO PIEGA (A °)', 'BEND ANGLE (A °)', 'ÁNGULO PLIEGUE (A °)')}</label>
                            <input type="number" id="sm-ang" class="field-input" step="any" min="1" max="179" value="90">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="sm-k">K-FACTOR</label>
                            <select id="sm-k" class="field-select">
                                <option value="0.446" selected>0.446 (AC 43.13-1B std)</option>
                                <option value="0.33">0.33 (R &lt; 2T tight)</option>
                                <option value="0.50">0.50 (R ≥ 2T neutral)</option>
                            </select>
                        </div>
                    </div>

                    <div class="readout-box ok" id="sm-ba-out" style="margin-top:10px; padding:10px 12px;"></div>

                    <div style="border-top:1px solid var(--line); margin-top:12px; padding-top:10px;">
                        <div class="field-label" style="margin-bottom:6px;">${L('PASSO RIVETTI SU PATCH (EDGE 2D · PITCH 4D–6D)', 'RIVET PATCH LAYOUT (EDGE 2D · PITCH 4D–6D)', 'DISTRIBUCIÓN DE REMACHES (BORDE 2D · PASO 4D–6D)')}</div>
                        <div class="form-grid-3">
                            <div class="field-group">
                                <label class="field-label" for="sm-patch-len">${L('LUNGHEZZA BORDO', 'EDGE LENGTH', 'LONGITUD BORDE')}</label>
                                <input type="number" id="sm-patch-len" class="field-input" step="any" min="1" value="100">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="sm-patch-unit">${L('UNITÀ', 'UNIT', 'UNIDAD')}</label>
                                <select id="sm-patch-unit" class="field-select">
                                    <option value="mm" selected>mm</option>
                                    <option value="in">in</option>
                                </select>
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="sm-patch-dash">${L('RIVETTO', 'RIVET DASH', 'REMACHE')}</label>
                                <select id="sm-patch-dash" class="field-select">
                                    <option value="-3">-3 (3/32")</option>
                                    <option value="-4" selected>-4 (1/8")</option>
                                    <option value="-5">-5 (5/32")</option>
                                    <option value="-6">-6 (3/16")</option>
                                    <option value="-8">-8 (1/4")</option>
                                </select>
                            </div>
                        </div>
                        <div class="readout-box cyan" id="sm-patch-out" style="margin-top:8px; padding:9px 11px;"></div>
                    </div>
                </div>

                <!-- Right: Safety Wire / Lockwire Reference -->
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">${L('LOCKWIRE / SAFETY WIRE (MS20995C)', 'LOCKWIRE / SAFETY WIRE (MS20995C)', 'FRENADO CON ALAMBRE / LOCKWIRE (MS20995C)')}</span>
                        <span class="dim-small">NASM20995C · AC 43.13-1B</span>
                    </div>

                    <div class="table-scroll">
                        <table class="data-table">
                            <thead>
                                <tr>
                                    <th>P/N</th>
                                    <th>DIA</th>
                                    <th>${L('SPIRE/IN', 'TWISTS/IN', 'VUELTAS/IN')}</th>
                                    <th>HOLE</th>
                                    <th>${L('APPLICAZIONE TIPICA', 'TYPICAL APPLICATION', 'APLICACIÓN TÍPICA')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${LOCKWIRE_REF.map(w => `
                                    <tr>
                                        <td class="mono text-warn"><strong>${w.part}</strong></td>
                                        <td class="mono">${w.diaIn} <span class="dim">(${w.diaMm})</span></td>
                                        <td class="mono text-ok">${w.tpi}</td>
                                        <td class="mono dim">${w.hole}</td>
                                        <td>${L(w.useIT, w.useEN, w.useES)}</td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>

                    <div class="bus-cheat-strip" style="margin-top:12px;">
                        <div class="bus-cheat-item">
                            <span class="badge badge-ok">${L('DIREZIONE', 'PULL DIR.', 'DIRECCIÓN')}</span>
                            <span>${L('Tensione sempre nel senso di serraggio (orario)', 'Tension must always pull in tightening direction (CW)', 'La tensión debe tirar siempre en sentido de apriete')}</span>
                        </div>
                        <div class="bus-cheat-item">
                            <span class="badge">PIGTAIL</span>
                            <span>${L('4–6 spire (1/4"–1/2"), piegato verso l\'interno anti-graffio', '4–6 twists (1/4"–1/2"), bent inward to prevent snags', '4–6 vueltas (1/4"–1/2"), doblado hacia dentro')}</span>
                        </div>
                        <div class="bus-cheat-item">
                            <span class="badge badge-warn">LIMITS</span>
                            <span>${L('Max 24" (60 cm) o 3 bulloni in serie (salvo AMM/SRM)', 'Max 24" span or 3 bolts in series unless AMM specifies', 'Máx. 24" o 3 pernos en serie salvo indicación AMM')}</span>
                        </div>
                    </div>
                </div>
            </div>
        </div>

        <!-- TAB 5: AVIONICS / ELECTRICAL -->
        <div id="tool-pane-avionics" class="hidden">
            <div class="tools-grid-2">
                <!-- AWG Wire Gauge & Voltage Drop (28V DC / 115V AC) -->
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">${L('CADUTA TENSIONE & SEZIONE CAVO (AWG)', 'AWG WIRE GAUGE & VOLTAGE DROP', 'CAÍDA DE TENSIÓN Y CALIBRE DE CABLE (AWG)')}</span>
                        <span class="dim-small">AS50881 REF</span>
                    </div>

                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="el-bus">${L('BUS AEROMOBILE', 'AIRCRAFT BUS', 'BUS AERONAVE')}</label>
                            <select id="el-bus" class="field-select">
                                <option value="28" selected>28V DC (Main Bus)</option>
                                <option value="115">115V AC (400 Hz 1Φ)</option>
                                <option value="24">24V DC (Battery)</option>
                                <option value="14">14V DC (GA Bus)</option>
                            </select>
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="el-awg">${L('WIRE GAUGE (AWG)', 'WIRE GAUGE (AWG)', 'CALIBRE DE CABLE (AWG)')}</label>
                            <select id="el-awg" class="field-select">
                                ${AWG_TABLE.map(w => `
                                    <option value="${w.awg}" ${w.awg === '18' ? 'selected' : ''}>AWG ${w.awg} (${w.areaMm2} mm² · bundle max ${w.maxAmp}A)</option>
                                `).join('')}
                            </select>
                        </div>
                    </div>

                    <div class="form-grid-3" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="el-amp">${L('CORRENTE (A)', 'CURRENT (A)', 'CORRIENTE (A)')}</label>
                            <input type="number" id="el-amp" class="field-input" step="any" min="0" value="5">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="el-len">${L('LUNGHEZZA TRATTA', 'RUN LENGTH', 'LONGITUD DE TRAMO')}</label>
                            <input type="number" id="el-len" class="field-input" step="any" min="0" value="10">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="el-len-unit">${L('UNITÀ', 'UNIT', 'UNIDAD')}</label>
                            <select id="el-len-unit" class="field-select">
                                <option value="m" selected>${L('m (metri)', 'm (meters)', 'm (metros)')}</option>
                                <option value="ft">${L('ft (feet)', 'ft (feet)', 'ft (pies)')}</option>
                            </select>
                        </div>
                    </div>

                    <div class="field-group" style="margin-top:10px;">
                        <label class="field-label">${L('RITORNO CIRCUITO', 'RETURN PATH', 'RETORNO DEL CIRCUITO')}</label>
                        <div style="display:flex; gap:6px; flex-wrap:wrap;">
                            <button type="button" class="toggle-btn active" data-wire-ret="2wire">${L('2 FILI (ANDATA + RITORNO ×2)', '2-WIRE (DEDICATED RETURN ×2)', '2 HILOS (IDA + RETORNO ×2)')}</button>
                            <button type="button" class="toggle-btn" data-wire-ret="ground">${L('MASSA STRUTTURA (×1)', 'AIRFRAME GROUND (×1)', 'MASA ESTRUCTURA (×1)')}</button>
                        </div>
                    </div>

                    <div class="readout-box" id="el-drop-box">
                        <div class="readout-label">${L('CADUTA DI TENSIONE (ΔV)', 'VOLTAGE DROP (ΔV)', 'CAÍDA DE TENSIÓN (ΔV)')}</div>
                        <div class="readout-big" id="el-drop-val">—</div>
                        <div class="readout-sub" id="el-drop-sub">—</div>
                    </div>

                    <div class="disclaimer-note">
                        ${L(
                            'Limiti tipici AS50881 servizio continuo: ≤ 1.0V (3.5%) su 28V DC · ≤ 4.0V (3.5%) su 115V AC. Correnti max riferite a cavi in fascio (bundle) su rame a 20°C (su 115V AC 400 Hz per AWG ≤ 4 considerare anche la reattanza) — verificare sempre SWPM / WDM.',
                            'Typical AS50881 continuous-duty limits: ≤ 1.0V (3.5%) on 28V DC · ≤ 4.0V (3.5%) on 115V AC. Max currents are bundle-rated on 20°C copper (on 115V AC 400 Hz for AWG 4–00 also consider reactance) — always verify against SWPM / WDM.',
                            'Límites típicos AS50881 en servicio continuo: ≤ 1.0V (3.5%) en 28V DC · ≤ 4.0V (3.5%) en 115V AC. Corrientes máx. para cables en mazo (bundle) de cobre a 20°C (en 115V AC 400 Hz para AWG 4–00 considerar reactancia) — verificar siempre en SWPM / WDM.'
                        )}
                    </div>
                </div>

                <!-- Right Column: Ohm's Law & Power + M39029 / PIDG Reference -->
                <div style="display:flex; flex-direction:column; gap:12px; min-width:0;">
                    <div class="panel">
                        <div class="panel-header">
                            <span class="panel-label">${L('LEGGE DI OHM & POTENZA (V · I · R · P)', "OHM'S LAW & POWER (V · I · R · P)", 'LEY DE OHM Y POTENCIA (V · I · R · P)')}</span>
                            <button type="button" class="btn-ghost btn-sm" id="ohm-reset-btn">RESET</button>
                        </div>

                        <div style="display:flex; gap:5px; flex-wrap:wrap; margin-bottom:10px;">
                            <button type="button" class="toggle-btn" data-ohm-v="28">28V DC</button>
                            <button type="button" class="toggle-btn" data-ohm-v="24">24V BAT</button>
                            <button type="button" class="toggle-btn" data-ohm-v="115">115V AC</button>
                            <button type="button" class="toggle-btn" data-ohm-v="12">12V DC</button>
                            <button type="button" class="toggle-btn" data-ohm-v="5">5V</button>
                        </div>

                        <div class="form-grid-2">
                            <div class="field-group">
                                <label class="field-label" for="ohm-v">${L('TENSIONE (V)', 'VOLTAGE (V)', 'TENSIÓN (V)')}</label>
                                <input type="number" id="ohm-v" data-ohm="v" class="field-input" step="any" value="28">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="ohm-i">${L('CORRENTE (A)', 'CURRENT (A)', 'CORRIENTE (A)')}</label>
                                <input type="number" id="ohm-i" data-ohm="i" class="field-input" step="any" value="2">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="ohm-r">${L('RESISTENZA (Ω)', 'RESISTANCE (Ω)', 'RESISTENCIA (Ω)')}</label>
                                <input type="number" id="ohm-r" data-ohm="r" class="field-input" step="any">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="ohm-p">${L('POTENZA (W)', 'POWER (W)', 'POTENCIA (W)')}</label>
                                <input type="number" id="ohm-p" data-ohm="p" class="field-input" step="any">
                            </div>
                        </div>
                        <div class="readout-sub" id="ohm-hint" style="margin-top:8px;">
                            ${L('Modifica 2 campi qualsiasi (DC / 1Φ resistivo): gli altri 2 vengono calcolati automaticamente.', 'Edit any 2 fields (DC / 1Φ resistive): the remaining 2 are calculated automatically.', 'Modifica 2 campos cualesquiera (DC / 1Φ resistivo): los otros 2 se calculan automáticamente.')}
                        </div>
                    </div>

                    <div class="panel">
                        <div class="panel-header">
                            <span class="panel-label">${L('CONTATTI M39029 & TERMINALI PIDG', 'M39029 CONTACTS & PIDG TERMINALS', 'CONTACTOS M39029 Y TERMINALES PIDG')}</span>
                            <span class="dim-small">MIL-DTL-38999</span>
                        </div>

                        <div class="color-code-grid">
                            ${PIDG_TERMINALS.map(p => `
                                <div class="color-chip-card">
                                    <span class="color-swatch" style="background:${p.color};"></span>
                                    <div>
                                        <div class="mono" style="font-size:11px; font-weight:700;">PIDG ${p.name}</div>
                                        <div class="dim-small">${p.awg} · ${p.mm2}</div>
                                    </div>
                                </div>
                            `).join('')}
                        </div>

                        <div class="table-scroll" style="margin-top:10px;">
                            <table class="data-table">
                                <thead>
                                    <tr>
                                        <th>SIZE</th>
                                        <th>AWG</th>
                                        <th>${L('INS / EXT COLOR', 'INS / EXT COLOR', 'COLOR INS / EXT')}</th>
                                        <th>INS / EXT TOOL</th>
                                        <th>CRIMP TOOL</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${M39029_CONTACTS.map(c => `
                                        <tr>
                                            <td class="mono text-warn"><strong>#${c.size}</strong></td>
                                            <td class="mono">${c.awg}</td>
                                            <td class="mono">
                                                <span class="color-dot" style="background:${c.insColor};"></span>
                                                <span class="color-dot" style="background:${c.extColor};"></span>
                                                ${L(c.labelIT, c.labelEN, c.labelES || M39029_LABEL_ES[c.size] || c.labelEN)}
                                            </td>
                                            <td class="mono text-label">${c.tool}</td>
                                            <td class="mono dim">${c.crimpTool}</td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            </div>

            <!-- B2 Deep-Dive: ARINC 429 Word Decoder + 3-Phase 400Hz AC & RF VSWR -->
            <div class="tools-grid-2" style="margin-top:12px;">
                <!-- ARINC 429 32-Bit Word Decoder -->
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">${L('DECODER WORD ARINC 429 (32-BIT)', 'ARINC 429 32-BIT WORD DECODER', 'DECODIFICADOR PALABRA ARINC 429 (32-BIT)')}</span>
                        <span class="dim-small">P · SSM · DATA · SDI · LABEL</span>
                    </div>

                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="a429-hex">${L('WORD 32-BIT (HEX)', '32-BIT WORD (HEX)', 'PALABRA 32-BIT (HEX)')}</label>
                            <input type="text" id="a429-hex" class="field-input mono" value="E13880C1" placeholder="0xE13880C1" maxlength="12" autocomplete="off">
                        </div>
                        <div class="field-group">
                            <label class="field-label">${L('ORDINE BIT LABEL (1–8)', 'LABEL BIT ORDER (1–8)', 'ORDEN BITS LABEL (1–8)')}</label>
                            <div style="display:flex; gap:5px;">
                                <button type="button" class="toggle-btn active" data-a429-ord="bus" style="flex:1;">${L('BUS STD (REV)', 'BUS STD (REV)', 'BUS STD (INV)')}</button>
                                <button type="button" class="toggle-btn" data-a429-ord="direct" style="flex:1;">${L('DIRETTO', 'DIRECT', 'DIRECTO')}</button>
                            </div>
                        </div>
                    </div>

                    <div style="display:flex; flex-wrap:wrap; gap:5px; margin-top:8px;">
                        <span class="dim-small" style="align-self:center;">${L('ESEMPI:', 'SAMPLES:', 'EJEMPLOS:')}</span>
                        <button type="button" class="btn-ghost btn-sm" data-a429-sample="E13880C1">Label 203 (ALT BNR)</button>
                        <button type="button" class="btn-ghost btn-sm" data-a429-sample="08540118">Label 030 (VHF 121.5)</button>
                        <button type="button" class="btn-ghost btn-sm" data-a429-sample="60001517">Label 350 (BITE)</button>
                    </div>

                    <div class="readout-box cyan" id="a429-out" style="margin-top:10px; padding:10px 12px;"></div>
                </div>

                <!-- Right Column: 3-Phase 115/200V 400Hz AC Power + RF / Coax VSWR -->
                <div style="display:flex; flex-direction:column; gap:12px; min-width:0;">
                    <div class="panel">
                        <div class="panel-header">
                            <span class="panel-label">${L('POTENZA AC TRIFASE 400 Hz (115 / 200V)', '3-PHASE 400 Hz AC POWER (115 / 200V)', 'POTENCIA CA TRIFÁSICA 400 Hz (115 / 200V)')}</span>
                            <span class="dim-small">S = √3 · V<sub>LL</sub> · I</span>
                        </div>
                        <div class="form-grid-3">
                            <div class="field-group">
                                <label class="field-label" for="ac3-vll">V<sub>L-L</sub> (V)</label>
                                <input type="number" id="ac3-vll" class="field-input" step="any" min="1" value="200">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="ac3-amp">${L('CORRENTE (A)', 'CURRENT (A)', 'CORRIENTE (A)')}</label>
                                <input type="number" id="ac3-amp" class="field-input" step="any" min="0" value="35">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="ac3-pf">cos φ (PF)</label>
                                <input type="number" id="ac3-pf" class="field-input" step="0.01" min="0.1" max="1" value="0.85">
                            </div>
                        </div>
                        <div class="readout-box ok" id="ac3-out" style="margin-top:10px; padding:9px 11px;"></div>
                    </div>

                    <div class="panel">
                        <div class="panel-header">
                            <span class="panel-label">${L('RF / COAX ANTENNA (VSWR ↔ RETURN LOSS)', 'RF / COAX ANTENNA (VSWR ↔ RETURN LOSS)', 'RF / COAX ANTENA (VSWR ↔ PÉRDIDA RETORNO)')}</span>
                            <span class="dim-small">VHF · XPDR · DME · TCAS</span>
                        </div>
                        <div class="form-grid-2">
                            <div class="field-group">
                                <label class="field-label" for="rf-vswr">VSWR (:1)</label>
                                <input type="number" id="rf-vswr" class="field-input" step="0.05" min="1" value="1.5">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="rf-rl">RETURN LOSS (dB)</label>
                                <input type="number" id="rf-rl" class="field-input" step="0.1" min="0" value="13.98">
                            </div>
                        </div>
                        <div class="readout-box ok" id="rf-vswr-out" style="margin-top:10px; padding:9px 11px;"></div>
                    </div>
                </div>
            </div>

            <!-- Full AWG Reference Table + Avionics Bus Quick Cheat Strip -->
            <div class="panel" style="margin-top:12px;">
                <div class="panel-header">
                    <span class="panel-label">${L('TABELLA RAPIDA CAVI AWG (RAME AS22759)', 'AWG WIRE REFERENCE TABLE (AS22759 COPPER)', 'TABLA DE REFERENCIA CABLES AWG (COBRE AS22759)')}</span>
                    <span class="dim-small">24 AWG → 00 AWG</span>
                </div>
                <div class="table-scroll">
                    <table class="data-table">
                        <thead>
                            <tr>
                                <th>AWG</th>
                                <th>AREA (mm²)</th>
                                <th>DIA (mm)</th>
                                <th>RES (Ω/km)</th>
                                <th>MAX A (BUNDLE)</th>
                                <th>CRIMP / PIDG</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${AWG_TABLE.map(w => `
                                <tr>
                                    <td class="mono text-label"><strong>AWG ${w.awg}</strong></td>
                                    <td class="mono">${w.areaMm2}</td>
                                    <td class="mono">${w.diaMm}</td>
                                    <td class="mono">${w.resOhmKm}</td>
                                    <td class="mono text-ok">${w.maxAmp} A</td>
                                    <td class="mono"><span class="color-dot" style="background:${w.crimpColor};"></span>${w.crimp}</td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>

                <div class="bus-cheat-strip">
                    <div class="bus-cheat-item">
                        <span class="badge">28V DC</span>
                        <span>22–29V nom · Max ΔV 1.0V</span>
                    </div>
                    <div class="bus-cheat-item">
                        <span class="badge">115V AC</span>
                        <span>400 Hz (380–420) · 200V L–L 3Φ</span>
                    </div>
                    <div class="bus-cheat-item">
                        <span class="badge badge-warn">ARINC 429</span>
                        <span>±10V diff · 12.5 / 100 kbps · 78Ω</span>
                    </div>
                    <div class="bus-cheat-item">
                        <span class="badge badge-warn">MIL-1553</span>
                        <span>1 Mbps · 70–85Ω twisted shielded</span>
                    </div>
                </div>
            </div>
        </div>

        <!-- TAB 6: RAMP MULTI-TIMERS & PRESSURE DECAY / LEAK CHECK -->
        <div id="tool-pane-timers" class="hidden">
            <div class="tools-grid-2">
                <!-- Left: Persistent Multi-Timer da Rampa -->
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">${L('MULTI-TIMER DA RAMPA (PERSISTENTI)', 'RAMP MULTI-TIMERS (PERSISTENT)', 'MULTITEMPORIZADOR DE LÍNEA (PERSISTENTE)')}</span>
                        <button type="button" class="btn-ghost btn-sm" id="tm-sound-btn" title="${L('Attiva/disattiva avviso acustico', 'Toggle alert beep', 'Activar/desactivar sonido')}">BEEP ON</button>
                    </div>

                    <div class="dim-small" style="margin-bottom:8px;">
                        ${L('Preset rapidi 1-tap (continuano a scorrere anche cambiando modulo o bloccando lo schermo):', '1-tap quick presets (keep running across module switches or screen lock):', 'Presets rápidos 1-tap (siguen activos al cambiar de módulo o bloquear pantalla):')}
                    </div>

                    <div class="ramp-presets-grid">
                        <button type="button" class="btn-ghost btn-sm ramp-preset-btn" data-tm-preset="engrun">ENG RUN (5m)</button>
                        <button type="button" class="btn-ghost btn-sm ramp-preset-btn" data-tm-preset="oil">${L('Oil Check (5→30m)', 'Oil Check (5→30m)', 'Aceite Motor (5→30m)')}</button>
                        <button type="button" class="btn-ghost btn-sm ramp-preset-btn" data-tm-preset="sump">${L('Fuel Settle (15m)', 'Fuel Settle (15m)', 'Drenaje Fuel (15m)')}</button>
                        <button type="button" class="btn-ghost btn-sm ramp-preset-btn" data-tm-preset="leak">${L('Leak Check (10m)', 'Leak Check (10m)', 'Prueba Fugas (10m)')}</button>
                        <button type="button" class="btn-ghost btn-sm ramp-preset-btn" data-tm-preset="sealant">${L('Sealant B-1/2 (30m)', 'Sealant B-1/2 (30m)', 'Sellante B-1/2 (30m)')}</button>
                        <button type="button" class="btn-ghost btn-sm ramp-preset-btn" data-tm-preset="cool">${L('Brake/Tire Cool (20m)', 'Brake/Tire Cool (20m)', 'Enfriamiento (20m)')}</button>
                    </div>

                    <form id="tm-custom-form" class="ramp-custom-form">
                        <div class="field-group" style="flex:2; min-width:140px;">
                            <label class="field-label" for="tm-label">${L('ETICHETTA TIMER', 'TIMER LABEL', 'ETIQUETA')}</label>
                            <input type="text" id="tm-label" class="field-input" placeholder="${L('es. ENG #1 Oil / MLG Leak', 'e.g. ENG #1 Oil / MLG Leak', 'ej. ENG #1 Aceite / Fuga MLG')}" maxlength="48">
                        </div>
                        <div class="field-group" style="width:92px;">
                            <label class="field-label" for="tm-mins">${L('MINUTI', 'MINUTES', 'MINUTOS')}</label>
                            <input type="number" id="tm-mins" class="field-input" min="1" max="1440" step="1" value="10" required>
                        </div>
                        <div class="field-group" style="width:108px;">
                            <label class="field-label" for="tm-win" title="${L('Opzionale: durata finestra aperta dopo il countdown (es. 25 min per Oil Check 5→30m)', 'Optional: open window duration after countdown (e.g. 25 min for 5→30m Oil Check)', 'Opcional: duración de ventana abierta tras la espera (ej. 25 min para 5→30m)')}">${L('FINESTRA (m)', 'WINDOW (m)', 'VENTANA (m)')}</label>
                            <input type="number" id="tm-win" class="field-input" min="0" max="1440" step="1" value="0" placeholder="0">
                        </div>
                        <button type="submit" class="btn-primary btn-sm" style="align-self:flex-end; height:34px;">+ START</button>
                    </form>

                    <div id="tm-active-list" class="ramp-timer-list"></div>
                </div>

                <!-- Right: Pressure Decay / Leak Rate Calculator -->
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">${L('LEAK CHECK · PRESSURE DECAY RATE', 'LEAK CHECK · PRESSURE DECAY RATE', 'PRUEBA DE FUGAS · TASA DE CAÍDA')}</span>
                        <span class="dim-small">ΔP / min · Pitot-Static</span>
                    </div>

                    <div class="form-grid-3">
                        <div class="field-group">
                            <label class="field-label" for="lk-unit">${L('UNITÀ', 'UNIT', 'UNIDAD')}</label>
                            <select id="lk-unit" class="field-select">
                                <option value="psi" selected>PSI</option>
                                <option value="bar">bar</option>
                                <option value="hpa">hPa / mbar</option>
                                <option value="inhg">inHg</option>
                                <option value="ft">ft (Pitot-Static)</option>
                            </select>
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="lk-p1">${L('LETTURA INIZIALE (P₁)', 'START READING (P₁)', 'LECTURA INICIAL (P₁)')}</label>
                            <input type="number" id="lk-p1" class="field-input" step="any" value="200">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="lk-p2">${L('LETTURA FINALE (P₂)', 'END READING (P₂)', 'LECTURA FINAL (P₂)')}</label>
                            <input type="number" id="lk-p2" class="field-input" step="any" value="198.5">
                        </div>
                    </div>

                    <div class="form-grid-2" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="lk-mins">${L('TEMPO TRASCORSO (MINUTI)', 'ELAPSED TIME (MINUTES)', 'TIEMPO TRANSCURRIDO (MIN)')}</label>
                            <input type="number" id="lk-mins" class="field-input" step="any" min="0.1" value="10">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="lk-limit">${L('LIMITE MAX AMM / MIN (OPZ.)', 'AMM MAX LIMIT / MIN (OPT.)', 'LÍMITE MÁX. AMM / MIN (OPC.)')}</label>
                            <input type="number" id="lk-limit" class="field-input" step="any" min="0" placeholder="${L('es. 0.5 o 100 ft/min', 'e.g. 0.5 or 100 ft/min', 'ej. 0.5 o 100 ft/min')}">
                        </div>
                    </div>

                    <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px; margin-top:8px;">
                        <div style="display:flex; flex-wrap:wrap; gap:5px;">
                            <button type="button" class="toggle-btn" data-lk-min="1">1m</button>
                            <button type="button" class="toggle-btn" data-lk-min="5">5m</button>
                            <button type="button" class="toggle-btn active" data-lk-min="10">10m</button>
                            <button type="button" class="toggle-btn" data-lk-min="15">15m</button>
                            <button type="button" class="toggle-btn" data-lk-min="30">30m</button>
                        </div>
                        <button type="button" class="btn-ghost btn-sm" id="lk-spawn-timer-btn">${L('AVVIA TIMER', 'START TIMER', 'INICIAR TIMER')}</button>
                    </div>

                    <div class="readout-box ok" id="lk-result-box" style="margin-top:12px;">
                        <div class="readout-label">${L('TASSO DI PERDITA CALCOLATO', 'CALCULATED LEAK / DECAY RATE', 'TASA DE FUGA CALCULADA')}</div>
                        <div class="readout-big" id="lk-rate-val" style="color:var(--ok);">—</div>
                        <div class="readout-sub" id="lk-rate-sub">—</div>
                    </div>

                    <div class="disclaimer-note">
                        ${L(
                            'Utile per prove di tenuta pneumatiche, idrauliche, serbatoi, ossigeno e Pitot-Static (ft/min). I limiti ammissibili dipendono sempre dal sistema e dal capitolo AMM applicabile.',
                            'Supports pneumatic, hydraulic, fuel tank, oxygen, and Pitot-Static (ft/min) leak checks. Allowable leak limits always depend on the applicable aircraft AMM chapter.',
                            'Útil para pruebas de estanqueidad neumáticas, hidráulicas, depósitos, oxígeno y Pitot-Static (ft/min). Los límites admisibles dependen siempre del capítulo AMM aplicable.'
                        )}
                    </div>
                </div>
            </div>
        </div>

        <!-- TAB 7: 2-PART SEALANT / EPOXY MIXING CALCULATOR -->
        <div id="tool-pane-mix" class="hidden">
            <div class="tools-grid-2">
                <!-- Left: 2-Part Weight Ratio Calculator -->
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">${L('MISCELA SEALANT & EPOXY 2-PART (A PESO)', '2-PART SEALANT & EPOXY MIX (BY WEIGHT)', 'MEZCLA SELLANTE Y EPOXI 2-PART (EN PESO)')}</span>
                        <span class="dim-small">PRC · Pro-Seal · Epoxy</span>
                    </div>

                    <div class="field-group" style="margin-bottom:10px;">
                        <label class="field-label">${L('RAPPORTI STANDARD (BASE : CATALIZZATORE)', 'COMMON RATIOS (BASE : ACCELERATOR)', 'PROPORCIONES HABITUALES (BASE : CATALIZADOR)')}</label>
                        <div style="display:flex; flex-wrap:wrap; gap:5px;">
                            <button type="button" class="toggle-btn active" data-mix-preset="100:10">100:10</button>
                            <button type="button" class="toggle-btn" data-mix-preset="100:12">100:12</button>
                            <button type="button" class="toggle-btn" data-mix-preset="100:15">100:15</button>
                            <button type="button" class="toggle-btn" data-mix-preset="100:18">100:18</button>
                            <button type="button" class="toggle-btn" data-mix-preset="100:20">100:20 (5:1)</button>
                            <button type="button" class="toggle-btn" data-mix-preset="100:50">100:50 (2:1)</button>
                            <button type="button" class="toggle-btn" data-mix-preset="100:100">1:1</button>
                        </div>
                    </div>

                    <div class="form-grid-3">
                        <div class="field-group">
                            <label class="field-label" for="mx-ra">${L('PARTI BASE (A)', 'BASE PARTS (A)', 'PARTES BASE (A)')}</label>
                            <input type="number" id="mx-ra" class="field-input" step="any" min="0.1" value="100">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="mx-rb">${L('PARTI CATALIZ. (B)', 'CATALYST PARTS (B)', 'PARTES CATALIZ. (B)')}</label>
                            <input type="number" id="mx-rb" class="field-input" step="any" min="0.1" value="10">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="mx-unit">${L('UNITÀ BILANCIA', 'SCALE UNIT', 'UNIDAD BÁSCULA')}</label>
                            <select id="mx-unit" class="field-select">
                                <option value="g" selected>g (${L('grammi', 'grams', 'gramos')})</option>
                                <option value="oz">oz (${L('once', 'ounces', 'onzas')})</option>
                            </select>
                        </div>
                    </div>

                    <div class="field-group" style="margin-top:10px;">
                        <label class="field-label">${L('MODALITÀ BILANCIA', 'SCALE MODE', 'MODO DE BÁSCULA')}</label>
                        <div style="display:flex; gap:6px; flex-wrap:wrap;">
                            <button type="button" class="toggle-btn active" data-mix-mode="total">${L('PESO TOTALE TARGET (A + B)', 'TARGET TOTAL WEIGHT (A + B)', 'PESO TOTAL OBJETIVO (A + B)')}</button>
                            <button type="button" class="toggle-btn" data-mix-mode="from_base">${L('BASE (A) GIÀ VERSATA', 'BASE (A) ALREADY POURED', 'BASE (A) YA VERTIDA')}</button>
                        </div>
                    </div>

                    <div class="field-group" style="margin-top:10px;">
                        <label class="field-label" for="mx-qty" id="mx-qty-label">${L('PESO TOTALE DESIDERATO (g)', 'TARGET TOTAL WEIGHT (g)', 'PESO TOTAL DESEADO (g)')}</label>
                        <input type="number" id="mx-qty" class="field-input" step="any" min="0" value="55">
                    </div>

                    <div class="readout-box ok" id="mx-result-box" style="margin-top:12px;"></div>

                    <div class="disclaimer-note">
                        ${L(
                            'Controllare sempre il rapporto esatto (a peso vs a volume), la data di scadenza del lotto e la scheda tecnica (TDS / AMM / SRM) prima di miscelare. Temperatura e umidità elevate accelerano l\'indurimento.',
                            'Always verify the exact mix ratio (by weight vs by volume), shelf life / batch expiry, and product TDS / AMM / SRM before mixing. Higher temperature and humidity shorten application life.',
                            'Verifica siempre la proporción exacta (en peso frente a volumen), la caducidad del lote y la ficha técnica (TDS / AMM / SRM) antes de mezclar. Mayor temperatura y humedad aceleran el curado.'
                        )}
                    </div>
                </div>

                <!-- Right: Sealant Classes & Quick Work-Life Timers -->
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">${L('CLASSI SEALANT AERONAUTICI (A / B / C)', 'AIRCRAFT SEALANT CLASSES (A / B / C)', 'CLASES DE SELLANTE AERONÁUTICO (A / B / C)')}</span>
                        <span class="dim-small">25 °C · 50% RH REF</span>
                    </div>

                    <div class="table-scroll">
                        <table class="data-table">
                            <thead>
                                <tr>
                                    <th>${L('CLASSE', 'CLASS', 'CLASE')}</th>
                                    <th>${L('APPLICAZIONE', 'APPLICATION', 'APLICACIÓN')}</th>
                                    <th>${L('USO TIPICO', 'TYPICAL USE', 'USO TÍPICO')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr>
                                    <td class="mono text-label"><strong>Class A</strong></td>
                                    <td>${L('Pennello (fluido)', 'Brushable (low visc.)', 'Brocha (baja visc.)')}</td>
                                    <td>${L('Overcoat rivetti, protezione corrosione', 'Fastener overcoating, corrosion protection', 'Recubrimiento remaches, protección corrosión')}</td>
                                </tr>
                                <tr>
                                    <td class="mono text-warn"><strong>Class B</strong></td>
                                    <td>${L('Spatola / Pistola (pasta)', 'Extrusion / Spatula', 'Espátula / Pistola')}</td>
                                    <td>${L('Fillet sealing, sigillatura serbatoi e pannelli', 'Fillet sealing, fuel tanks, aerodynamic fairing', 'Cordones, sellado de tanques y paneles')}</td>
                                </tr>
                                <tr>
                                    <td class="mono text-ok"><strong>Class C</strong></td>
                                    <td>${L('Rullo / Pennello (interposto)', 'Faying surface (med. visc.)', 'Superficies de contacto')}</td>
                                    <td>${L('Faying surface tra lamiere prima del rivettamento', 'Faying surface sealing between mating skins', 'Sellado entre chapas antes del remachado')}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    <div class="field-label" style="margin-top:14px; margin-bottom:6px;">${L('SUFFISSO NUMERICO · WORK-LIFE NOMINALE (AVVIA TIMER)', 'NUMERIC SUFFIX · NOMINAL APPLICATION LIFE (START TIMER)', 'SUFIJO NUMÉRICO · VIDA DE APLICACIÓN (INICIAR TIMER)')}</div>
                    <div class="ramp-presets-grid">
                        <button type="button" class="btn-ghost btn-sm ramp-preset-btn" data-mix-timer="30" data-mix-tlabel="Sealant B-1/2">B-1/2 · 30 min</button>
                        <button type="button" class="btn-ghost btn-sm ramp-preset-btn" data-mix-timer="60" data-mix-tlabel="Sealant B-1">B-1 · 1 h</button>
                        <button type="button" class="btn-ghost btn-sm ramp-preset-btn" data-mix-timer="120" data-mix-tlabel="Sealant B-2">B-2 · 2 h</button>
                        <button type="button" class="btn-ghost btn-sm ramp-preset-btn" data-mix-timer="240" data-mix-tlabel="Sealant B-4">B-4 · 4 h</button>
                    </div>

                    <div class="bus-cheat-strip" style="margin-top:12px;">
                        <div class="bus-cheat-item">
                            <span class="badge">PR-1422 / PS-890</span>
                            <span>${L('Serbatoi carburante (tip. 100:10)', 'Fuel tank sealant (typ. 100:10)', 'Sellante tanques (típ. 100:10)')}</span>
                        </div>
                        <div class="bus-cheat-item">
                            <span class="badge">PR-1425</span>
                            <span>${L('Windshield / finestrini (tip. 100:12)', 'Windshield / canopy (typ. 100:12)', 'Parabrisas / ventanas (típ. 100:12)')}</span>
                        </div>
                        <div class="bus-cheat-item">
                            <span class="badge badge-warn">PR-1776</span>
                            <span>${L('Low-weight fuel tank (tip. 100:12)', 'Low-weight fuel tank (typ. 100:12)', 'Bajo peso tanques (típ. 100:12)')}</span>
                        </div>
                        <div class="bus-cheat-item">
                            <span class="badge badge-ok">TARE</span>
                            <span>${L('Usa la lettura cumulativa (A → A+B) direttamente sulla bilancia', 'Use the cumulative readout (A → A+B) directly on your scale', 'Usa la lectura acumulada (A → A+B) directamente en la báscula')}</span>
                        </div>
                    </div>
                </div>
            </div>
        </div>

        <!-- TAB 8: AIR DATA / PITOT-STATIC, ATA ZONES, NATO PHONETIC & ACRONYMS -->
        <div id="tool-pane-airdata" class="hidden">
            <div class="tools-grid-2">
                <!-- Left: Altimetry (QNH/QFE), Altitude & Airspeed / Mach -->
                <div class="panel">
                    <div class="panel-header">
                        <span class="panel-label">${L('AIR DATA · ALTIMETRIA (QNH/STD) & VELOCITÀ', 'AIR DATA · ALTIMETRY (QNH/STD) & SPEED', 'AIR DATA · ALTIMETRÍA (QNH/STD) Y VELOCIDAD')}</span>
                        <button type="button" class="btn-ghost btn-sm" id="ad-std-btn">STD 1013.25</button>
                    </div>

                    <div class="field-label" style="margin-bottom:6px;">${L('PRESSIONE BAROMETRICA (QNH / QFE)', 'BAROMETRIC SETTING (QNH / QFE)', 'PRESIÓN BAROMÉTRICA (QNH / QFE)')}</div>
                    <div class="form-grid-3">
                        <div class="field-group">
                            <label class="field-label" for="ad-hpa">hPa / mbar</label>
                            <input type="number" id="ad-hpa" class="field-input" data-ad-baro="hpa" step="0.25" value="1013.25">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="ad-inhg">inHg</label>
                            <input type="number" id="ad-inhg" class="field-input" data-ad-baro="inhg" step="0.01" value="29.92">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="ad-mmhg">mmHg (Torr)</label>
                            <input type="number" id="ad-mmhg" class="field-input" data-ad-baro="mmhg" step="0.1" value="760">
                        </div>
                    </div>

                    <div style="border-top:1px solid var(--line); margin-top:12px; padding-top:10px;">
                        <div class="field-label" style="margin-bottom:6px;">${L('ALTITUDINE (FT ↔ M ↔ FLIGHT LEVEL)', 'ALTITUDE (FT ↔ M ↔ FLIGHT LEVEL)', 'ALTITUD (FT ↔ M ↔ NIVEL DE VUELO)')}</div>
                        <div class="form-grid-3">
                            <div class="field-group">
                                <label class="field-label" for="ad-ft">FEET (ft)</label>
                                <input type="number" id="ad-ft" class="field-input" data-ad-alt="ft" step="100" value="35000">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="ad-m">${L('METRI (m)', 'METERS (m)', 'METROS (m)')}</label>
                                <input type="number" id="ad-m" class="field-input" data-ad-alt="m" step="10" value="10668">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="ad-fl">FLIGHT LEVEL</label>
                                <input type="number" id="ad-fl" class="field-input" data-ad-alt="fl" step="10" value="350">
                            </div>
                        </div>
                    </div>

                    <div style="border-top:1px solid var(--line); margin-top:12px; padding-top:10px;">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px; flex-wrap:wrap;">
                            <span class="field-label" style="margin:0;">${L('VELOCITÀ & MACH (TAS)', 'AIRSPEED & MACH (TAS)', 'VELOCIDAD Y MACH (TAS)')}</span>
                            <div style="display:flex; align-items:center; gap:6px;">
                                <label class="dim-small" for="ad-oat">SAT / OAT (°C):</label>
                                <input type="number" id="ad-oat" class="field-input" style="width:74px; padding:3px 6px; font-size:11.5px;" value="-50" step="1">
                            </div>
                        </div>
                        <div class="form-grid-3">
                            <div class="field-group">
                                <label class="field-label" for="ad-kt">KNOTS (kt)</label>
                                <input type="number" id="ad-kt" class="field-input" data-ad-spd="kt" step="1" value="450">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="ad-kmh">km/h</label>
                                <input type="number" id="ad-kmh" class="field-input" data-ad-spd="kmh" step="1" value="833.4">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="ad-mach">MACH (M)</label>
                                <input type="number" id="ad-mach" class="field-input" data-ad-spd="mach" step="0.01" value="0.773">
                            </div>
                        </div>
                        <div class="dim-small tabular" id="ad-sos-note" style="margin-top:6px;"></div>
                    </div>
                </div>

                <!-- Right: ATA 100 Major Zones (100-800) & NATO Phonetic Alphabet -->
                <div style="display:flex; flex-direction:column; gap:12px; min-width:0;">
                    <div class="panel">
                        <div class="panel-header">
                            <span class="panel-label">${L('ZONE AEROMOBILE ATA 100 (100–800)', 'ATA 100 MAJOR AIRCRAFT ZONES (100–800)', 'ZONAS DE AERONAVE ATA 100 (100–800)')}</span>
                            <span class="dim-small">${L('DISPARI = LH · PARI = RH', 'ODD = LH · EVEN = RH', 'IMPAR = LH · PAR = RH')}</span>
                        </div>
                        <div class="ata-zones-grid">
                            ${ATA_ZONES.map(z => `
                                <div class="ata-zone-card">
                                    <div class="ata-zone-head">
                                        <span class="badge">${z.zone}</span>
                                        <strong>${L(z.nameIT, z.nameEN, z.nameES)}</strong>
                                    </div>
                                    <div class="dim-small" style="margin-top:3px; line-height:1.35;">${esc(z.sub)}</div>
                                </div>
                            `).join('')}
                        </div>
                    </div>

                    <div class="panel">
                        <div class="panel-header">
                            <span class="panel-label">${L('ALFABETO FONETICO ICAO / NATO', 'ICAO / NATO PHONETIC ALPHABET', 'ALFABETO FONÉTICO ICAO / OTAN')}</span>
                            <span class="dim-small">VHF · INTERPHONE</span>
                        </div>
                        <div class="nato-grid">
                            ${NATO_PHONETIC.map(([ch, word]) => `
                                <div class="nato-chip"><strong class="text-label">${ch}</strong> <span>${word}</span></div>
                            `).join('')}
                        </div>
                    </div>
                </div>
            </div>

            <!-- Searchable Aviation Maintenance Acronyms Glossary -->
            <div class="panel" style="margin-top:12px;">
                <div class="panel-header">
                    <span class="panel-label">${L('GLOSSARIO ACRONIMI AMM / TSM / MEL / AVIONICS', 'AMM / TSM / MEL / AVIONICS ACRONYMS GLOSSARY', 'GLOSARIO DE ACRÓNIMOS AMM / TSM / MEL / AVIONICS')}</span>
                    <span class="dim-small" id="ad-acro-count">${AVIATION_ACRONYMS.length} ${L('VOCI', 'ENTRIES', 'ENTRADAS')}</span>
                </div>
                <div class="field-group" style="margin-bottom:8px;">
                    <input type="search" id="ad-acro-search" class="field-input" placeholder="${L('Cerca acronimo o significato (es. FADEC, BITE, CRS, PTU, CDL, RVSM)...', 'Search acronym or meaning (e.g. FADEC, BITE, CRS, PTU, CDL, RVSM)...', 'Buscar acrónimo o significado (ej. FADEC, BITE, CRS, PTU, CDL, RVSM)...')}" autocomplete="off">
                </div>
                <div class="table-scroll" style="max-height:290px;">
                    <table class="data-table">
                        <thead>
                            <tr>
                                <th style="width:120px;">${L('ACRONIMO', 'ACRONYM', 'ACRÓNIMO')}</th>
                                <th style="width:95px;">${L('AREA', 'AREA', 'ÁREA')}</th>
                                <th>${L('SIGNIFICATO / ESTENSIONE', 'FULL MEANING', 'SIGNIFICADO')}</th>
                            </tr>
                        </thead>
                        <tbody id="ad-acro-tbody"></tbody>
                    </table>
                </div>
            </div>
        </div>
    `;

    bindTabEvents(root);
    bindTorqueEvents();
    bindConverterEvents();
    bindN2Events();
    bindHardwareEvents();
    bindSheetMetalEvents();
    bindAvionicsEvents();
    bindAvionicsB2Events();
    bindRampTimersAndLeakEvents();
    bindSealantMixEvents();
    bindAirDataAndRefEvents();

    applyActiveTab();
}

function applyActiveTab() {
    document.querySelectorAll('[data-tool-tab]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.toolTab === state.activeTab);
    });
    ['torque', 'conv', 'tires', 'hardware', 'avionics', 'timers', 'mix', 'airdata'].forEach(id => {
        document.getElementById(`tool-pane-${id}`)?.classList.toggle('hidden', id !== state.activeTab);
    });
}

function bindTabEvents(root) {
    root.querySelectorAll('[data-tool-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.activeTab = btn.dataset.toolTab;
            applyActiveTab();
        });
    });
}

// ── 1. Torque & Crowfoot ──
function bindTorqueEvents() {
    const calcCrowfoot = () => {
        const ta = parseFloat(document.getElementById('tq-ta').value);
        const dragRaw = parseFloat(document.getElementById('tq-drag')?.value);
        const drag = Number.isFinite(dragRaw) && dragRaw > 0 ? dragRaw : 0;
        const l = parseFloat(document.getElementById('tq-l').value);
        const e = parseFloat(document.getElementById('tq-e').value) || 0;
        const angleDeg = parseFloat(document.getElementById('tq-angle').value) || 0;
        const unitKey = document.getElementById('tq-unit').value;
        const lenUnit = document.getElementById('tq-len-unit').value;
        const unitLabels = { nm: 'N·m', danm: 'daN·m', lbfin: 'lbf·in', lbfft: 'lbf·ft' };
        const uLbl = unitLabels[unitKey] || unitKey;

        const box = document.getElementById('tq-result-box');
        const valEl = document.getElementById('tq-tw-val');
        const subEl = document.getElementById('tq-tw-sub');

        renderWrenchSVG(angleDeg, l, e, lenUnit);

        if (!Number.isFinite(ta) || ta <= 0 || !Number.isFinite(l) || l <= 0) {
            valEl.textContent = '—';
            subEl.textContent = L(
                'Inserisci coppia richiesta (Ta) e lunghezza chiave (L) maggiori di 0.',
                'Enter required torque (Ta) and wrench length (L) greater than 0.',
                'Introduce el par requerido (Ta) y la longitud de la llave (L) mayores que 0.'
            );
            return;
        }

        const rad = (angleDeg * Math.PI) / 180;
        const denom = l + e * Math.cos(rad);
        if (denom <= 0) {
            box.className = 'readout-box crit';
            valEl.style.color = 'var(--crit)';
            valEl.textContent = L('GEOMETRIA NON VALIDA', 'INVALID GEOMETRY', 'GEOMETRÍA NO VÁLIDA');
            subEl.textContent = L(
                'La prolunga ripiegata (E·cos θ) supera o eguaglia la lunghezza L della chiave.',
                'Folded-back extension (E·cos θ) exceeds or equals wrench length L.',
                'La extensión replegada (E·cos θ) supera o iguala la longitud L de la llave.'
            );
            return;
        }

        const taEff = ta + drag;
        const tw = (taEff * l) / denom;
        const ratio = l / denom;
        const twNm = tw * TORQUE_TO_NM[unitKey];
        const uncorrectedActual = taEff * (denom / l);

        box.className = 'readout-box';
        valEl.style.color = 'var(--warn)';
        valEl.textContent = `${fmt(tw, 2)} ${uLbl}`;
        valEl.dataset.copyVal = `${fmt(tw, 2)} ${uLbl}`;

        const altUnit = unitKey === 'nm'
            ? `${fmt(twNm / TORQUE_TO_NM.lbfin, 1)} lbf·in · ${fmt(twNm / TORQUE_TO_NM.danm, 2)} daN·m`
            : `${fmt(twNm, 2)} N·m · ${fmt(twNm / TORQUE_TO_NM.danm, 2)} daN·m`;

        const dragLine = drag > 0
            ? `<div>${L('Target al dado', 'Total fastener target', 'Objetivo total en tuerca')}: <strong class="text-ok">${fmt(taEff, 2)} ${uLbl}</strong> (${fmt(ta, 2)} AMM + ${fmt(drag, 2)} Drag)</div>`
            : '';

        subEl.innerHTML = `
            ${dragLine}
            <div>${L('Fattore correzione', 'Correction factor', 'Factor de corrección')}: <strong class="text-label">×${ratio.toFixed(4)}</strong> · Equiv: ${altUnit}</div>
            <div>${L(
                `Senza correzione (impostando ${fmt(taEff, 1)} ${uLbl}) applicheresti <strong class="${Math.abs(uncorrectedActual - taEff) / taEff > 0.05 ? 'text-warn' : 'text-ok'}">${fmt(uncorrectedActual, 2)} ${uLbl}</strong> sul dado.`,
                `Without correction (setting ${fmt(taEff, 1)} ${uLbl}) you would apply <strong class="${Math.abs(uncorrectedActual - taEff) / taEff > 0.05 ? 'text-warn' : 'text-ok'}">${fmt(uncorrectedActual, 2)} ${uLbl}</strong> at the fastener.`,
                `Sin corrección (ajustando ${fmt(taEff, 1)} ${uLbl}) aplicarías <strong class="${Math.abs(uncorrectedActual - taEff) / taEff > 0.05 ? 'text-warn' : 'text-ok'}">${fmt(uncorrectedActual, 2)} ${uLbl}</strong> en el perno / tuerca.`
            )}</div>
        `;
    };

    ['tq-ta', 'tq-drag', 'tq-l', 'tq-e', 'tq-angle'].forEach(id => {
        document.getElementById(id).addEventListener('input', () => {
            if (id === 'tq-angle') {
                const v = document.getElementById('tq-angle').value;
                document.querySelectorAll('[data-tq-ang]').forEach(b => b.classList.toggle('active', b.dataset.tqAng === v));
            }
            calcCrowfoot();
        });
    });
    ['tq-unit', 'tq-len-unit'].forEach(id => {
        document.getElementById(id).addEventListener('change', calcCrowfoot);
    });
    document.querySelectorAll('[data-tq-ang]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.getElementById('tq-angle').value = btn.dataset.tqAng;
            document.querySelectorAll('[data-tq-ang]').forEach(b => b.classList.toggle('active', b === btn));
            calcCrowfoot();
        });
    });
    document.getElementById('tq-copy-btn').addEventListener('click', () => {
        const txt = document.getElementById('tq-tw-val').dataset.copyVal;
        if (txt && navigator.clipboard) {
            navigator.clipboard.writeText(txt).then(() => toast(`${L('Copiato', 'Copied', 'Copiado')}: ${txt}`, 'ok'));
        }
    });

    // Multi-unit torque converter
    const updateTorqueConv = (sourceKey) => {
        const srcEl = document.querySelector(`[data-tc="${sourceKey}"]`);
        const v = parseFloat(srcEl.value);
        document.querySelectorAll('[data-tc]').forEach(el => {
            const k = el.dataset.tc;
            if (k === sourceKey) return;
            if (!Number.isFinite(v)) {
                el.value = '';
                return;
            }
            const nm = v * TORQUE_TO_NM[sourceKey];
            el.value = fmt(nm / TORQUE_TO_NM[k], 3);
        });
    };
    document.querySelectorAll('[data-tc]').forEach(el => {
        el.addEventListener('input', () => updateTorqueConv(el.dataset.tc));
    });

    // AMM Min-Max Range helper (with optional Run-on / Drag torque)
    const calcRange = () => {
        const mn = parseFloat(document.getElementById('tr-min').value);
        const mx = parseFloat(document.getElementById('tr-max').value);
        const dragRaw = parseFloat(document.getElementById('tr-drag')?.value);
        const drag = Number.isFinite(dragRaw) && dragRaw > 0 ? dragRaw : 0;
        const u = document.getElementById('tr-unit').value;
        const out = document.getElementById('tr-result');
        if (!Number.isFinite(mn) || !Number.isFinite(mx)) {
            out.innerHTML = `<div class="readout-sub">${L('Inserisci Min e Max AMM.', 'Enter AMM Min and Max values.', 'Introduce los valores Mín y Máx del AMM.')}</div>`;
            return;
        }
        const mnEff = mn + drag;
        const mxEff = mx + drag;
        const mid = (mnEff + mxEff) / 2;
        const minNm = mnEff * TORQUE_TO_NM[u];
        const midNm = mid * TORQUE_TO_NM[u];
        const maxNm = mxEff * TORQUE_TO_NM[u];
        const midLbl = L('medio', 'mid', 'medio');
        const dragTag = drag > 0 ? ` · +${fmt(drag, 2)} DRAG` : '';
        out.innerHTML = `
            <div class="readout-label">${L('TARGET MEDIO & EQUIVALENTI', 'MID TARGET & EQUIVALENTS', 'OBJETIVO MEDIO Y EQUIVALENTES')}${dragTag}</div>
            <div style="font-family:var(--mono); font-size:13px; margin-top:6px; line-height:1.7;" class="tabular">
                <div><span class="dim">N·m:</span> <strong class="text-label">${fmt(minNm, 2)} – ${fmt(maxNm, 2)}</strong> (${midLbl} <strong class="text-warn">${fmt(midNm, 2)} N·m</strong>)</div>
                <div><span class="dim">daN·m:</span> <strong>${fmt(minNm / 10, 2)} – ${fmt(maxNm / 10, 2)}</strong> (${midLbl} <strong>${fmt(midNm / 10, 2)} daN·m</strong>)</div>
                <div><span class="dim">lbf·in:</span> <strong>${fmt(minNm / TORQUE_TO_NM.lbfin, 1)} – ${fmt(maxNm / TORQUE_TO_NM.lbfin, 1)}</strong> (${midLbl} <strong>${fmt(midNm / TORQUE_TO_NM.lbfin, 1)} lbf·in</strong>)</div>
                <div><span class="dim">lbf·ft:</span> <strong>${fmt(minNm / TORQUE_TO_NM.lbfft, 2)} – ${fmt(maxNm / TORQUE_TO_NM.lbfft, 2)}</strong> (${midLbl} <strong>${fmt(midNm / TORQUE_TO_NM.lbfft, 2)} lbf·ft</strong>)</div>
            </div>
        `;
    };
    ['tr-min', 'tr-max', 'tr-drag'].forEach(id => document.getElementById(id).addEventListener('input', calcRange));
    document.getElementById('tr-unit').addEventListener('change', calcRange);

    calcCrowfoot();
    updateTorqueConv('nm');
    calcRange();
}

function renderWrenchSVG(angleDeg, l, e, unit) {
    const wrap = document.getElementById('tq-svg-wrap');
    if (!wrap) return;
    const rad = (angleDeg * Math.PI) / 180;
    const xHandle = 48;
    const yBase = 62;
    const xDrive = 235;
    const extLenPx = e > 0 ? Math.min(82, Math.max(36, (e / Math.max(l, 1)) * 185)) : 0;
    const xBolt = xDrive + extLenPx * Math.cos(rad);
    const yBolt = yBase - extLenPx * Math.sin(rad);

    wrap.innerHTML = `
        <svg viewBox="0 0 360 110" aria-label="${L('Schema prolunga chiave dinamometrica', 'Torque wrench extension schematic', 'Esquema de extensión de llave dinamométrica')}">
            <rect x="26" y="${yBase - 7}" width="44" height="14" rx="2" fill="var(--panel2)" stroke="var(--label)" stroke-width="1.5"/>
            <line x1="70" y1="${yBase}" x2="${xDrive}" y2="${yBase}" stroke="var(--text)" stroke-width="4"/>
            <circle cx="${xDrive}" cy="${yBase}" r="7" fill="var(--panel)" stroke="var(--label)" stroke-width="2"/>
            ${e > 0 ? `
                <line x1="${xDrive}" y1="${yBase}" x2="${xBolt.toFixed(1)}" y2="${yBolt.toFixed(1)}" stroke="var(--warn)" stroke-width="3.5" stroke-dasharray="5 2"/>
                <circle cx="${xBolt.toFixed(1)}" cy="${yBolt.toFixed(1)}" r="6" fill="var(--warn)"/>
                <text x="${((xDrive + xBolt) / 2).toFixed(1)}" y="${((yBase + yBolt) / 2 - 10).toFixed(1)}" text-anchor="middle" fill="var(--warn)" font-family="monospace" font-size="10">E=${fmt(e, 1)}${esc(unit)}</text>
            ` : ''}
            <line x1="${xHandle}" y1="${yBase + 22}" x2="${xDrive}" y2="${yBase + 22}" stroke="var(--dim)" stroke-width="1"/>
            <line x1="${xHandle}" y1="${yBase + 17}" x2="${xHandle}" y2="${yBase + 27}" stroke="var(--dim)" stroke-width="1"/>
            <line x1="${xDrive}" y1="${yBase + 17}" x2="${xDrive}" y2="${yBase + 27}" stroke="var(--dim)" stroke-width="1"/>
            <text x="${(xHandle + xDrive) / 2}" y="${yBase + 35}" text-anchor="middle" fill="var(--label)" font-family="monospace" font-size="10.5">L = ${fmt(l, 1)} ${esc(unit)}   (θ = ${fmt(angleDeg, 0)}°)</text>
        </svg>
    `;
}

// ── 2. Aviation Converters ──
function bindConverterEvents() {
    const updatePressure = (srcKey) => {
        const v = parseFloat(document.querySelector(`[data-pr="${srcKey}"]`).value);
        document.querySelectorAll('[data-pr]').forEach(el => {
            const k = el.dataset.pr;
            if (k === srcKey) return;
            if (!Number.isFinite(v)) { el.value = ''; return; }
            const psi = v * PRESSURE_TO_PSI[srcKey];
            el.value = fmt(psi / PRESSURE_TO_PSI[k], 3);
        });
    };
    document.querySelectorAll('[data-pr]').forEach(el => {
        el.addEventListener('input', () => updatePressure(el.dataset.pr));
    });
    updatePressure('psi');

    let lastFuelSrc = 'kg';
    const updateFuel = (srcKey) => {
        lastFuelSrc = srcKey;
        const sg = Math.max(0.5, parseFloat(document.getElementById('fl-sg').value) || 0.80);
        state.fuelDensity = sg;
        const v = parseFloat(document.querySelector(`[data-fu="${srcKey}"]`).value);
        const toKg = {
            kg: 1,
            lb: 0.45359237,
            l: sg,
            usg: 3.785411784 * sg,
            impg: 4.54609 * sg,
        };
        document.querySelectorAll('[data-fu]').forEach(el => {
            const k = el.dataset.fu;
            if (k === srcKey) return;
            if (!Number.isFinite(v)) { el.value = ''; return; }
            const kg = v * toKg[srcKey];
            el.value = fmt(kg / toKg[k], 2);
        });
    };
    document.querySelectorAll('[data-fu]').forEach(el => {
        el.addEventListener('input', () => updateFuel(el.dataset.fu));
    });
    document.getElementById('fl-sg').addEventListener('input', (e) => {
        document.querySelectorAll('[data-sg]').forEach(b => b.classList.toggle('active', Number(b.dataset.sg) === Number(e.target.value)));
        updateFuel(lastFuelSrc);
    });
    document.querySelectorAll('[data-sg]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.getElementById('fl-sg').value = btn.dataset.sg;
            document.querySelectorAll('[data-sg]').forEach(b => b.classList.toggle('active', b === btn));
            updateFuel(lastFuelSrc);
        });
    });
    updateFuel('kg');

    const updateISA = () => {
        const oat = parseFloat(document.getElementById('tp-c').value);
        const alt = parseFloat(document.getElementById('isa-alt').value) || 0;
        const out = document.getElementById('isa-out');
        if (!Number.isFinite(oat)) { out.textContent = '—'; return; }
        const isa = Math.max(-56.5, 15.0 - 1.98 * (alt / 1000));
        const dev = oat - isa;
        const sign = dev >= 0 ? '+' : '';
        out.textContent = `ISA ${fmt(isa, 1)}°C · DEV ${sign}${fmt(dev, 1)}°C`;
    };
    const updateTemp = (srcKey) => {
        const v = parseFloat(document.querySelector(`[data-tp="${srcKey}"]`).value);
        if (!Number.isFinite(v)) {
            document.querySelectorAll('[data-tp]').forEach(el => { if (el.dataset.tp !== srcKey) el.value = ''; });
            updateISA();
            return;
        }
        let c = v;
        if (srcKey === 'f') c = (v - 32) * (5 / 9);
        if (srcKey === 'k') c = v - 273.15;
        if (srcKey !== 'c') document.getElementById('tp-c').value = fmt(c, 2);
        if (srcKey !== 'f') document.getElementById('tp-f').value = fmt(c * (9 / 5) + 32, 2);
        if (srcKey !== 'k') document.getElementById('tp-k').value = fmt(c + 273.15, 2);
        updateISA();
    };
    document.querySelectorAll('[data-tp]').forEach(el => {
        el.addEventListener('input', () => updateTemp(el.dataset.tp));
    });
    document.getElementById('isa-alt').addEventListener('input', updateISA);
    updateTemp('c');

    const updateLen = (srcKey) => {
        const v = parseFloat(document.querySelector(`[data-ln="${srcKey}"]`).value);
        if (!Number.isFinite(v)) {
            document.querySelectorAll('[data-ln]').forEach(el => { if (el.dataset.ln !== srcKey) el.value = ''; });
            return;
        }
        if (srcKey === 'mm') document.getElementById('ln-in').value = fmt(v / 25.4, 4);
        else document.getElementById('ln-mm').value = fmt(v * 25.4, 3);
    };
    document.querySelectorAll('[data-ln]').forEach(el => {
        el.addEventListener('input', () => updateLen(el.dataset.ln));
    });

    // Refuel Uplift & Discrepancy Check
    const calcRefuel = () => {
        const box = document.getElementById('rf-result-box');
        if (!box) return;
        const beforeRaw = parseFloat(document.getElementById('rf-before').value);
        const upliftRaw = parseFloat(document.getElementById('rf-uplift').value);
        const sgRaw = parseFloat(document.getElementById('rf-sg').value);
        const indStr = document.getElementById('rf-ind').value.trim();
        const indRaw = indStr === '' ? NaN : parseFloat(indStr);
        const massUnit = document.getElementById('rf-mass-unit').value; // 'kg' | 'lb'
        const volUnit = document.getElementById('rf-vol-unit').value;   // 'l' | 'usg'

        if (!Number.isFinite(beforeRaw) || beforeRaw < 0 || !Number.isFinite(upliftRaw) || upliftRaw < 0 || !Number.isFinite(sgRaw) || sgRaw <= 0) {
            box.className = 'readout-box cyan';
            box.innerHTML = `<div class="readout-sub">${L('Inserisci FOB iniziale, uplift e densità validi.', 'Enter valid FOB before, uplift, and density.', 'Introduce FOB inicial, uplift y densidad válidos.')}</div>`;
            return;
        }

        const LB_PER_KG = 1 / 0.45359237;
        const beforeKg = massUnit === 'lb' ? beforeRaw * 0.45359237 : beforeRaw;
        const upliftL = volUnit === 'usg' ? upliftRaw * 3.785411784 : upliftRaw;
        const upliftKg = upliftL * sgRaw;
        const expectedKg = beforeKg + upliftKg;

        const uLbl = massUnit;
        const toDisp = (kg) => massUnit === 'lb' ? kg * LB_PER_KG : kg;
        const altDisp = (kg) => massUnit === 'lb'
            ? `${fmt(kg, 0)} kg`
            : `${fmt(kg * LB_PER_KG, 0)} lb`;

        let discHtml = '';
        box.className = 'readout-box cyan';

        if (Number.isFinite(indRaw) && indRaw >= 0) {
            const indKg = massUnit === 'lb' ? indRaw * 0.45359237 : indRaw;
            const diffKg = indKg - expectedKg;
            const diffDisp = toDisp(diffKg);
            const sign = diffKg >= 0 ? '+' : '';
            const pctUplift = upliftKg > 0 ? (Math.abs(diffKg) / upliftKg) * 100 : 0;
            const pctTotal = expectedKg > 0 ? (Math.abs(diffKg) / expectedKg) * 100 : 0;
            const refPct = upliftKg > 0 ? pctUplift : pctTotal;

            let badgeCls = 'text-ok';
            let statusTxt = 'OK';
            if (refPct > 4) {
                box.className = 'readout-box crit';
                badgeCls = 'text-crit';
                statusTxt = L('CHECK AMM LIMIT!', 'CHECK AMM LIMIT!', '¡VERIFICAR LÍMITE AMM!');
            } else if (refPct > 2) {
                box.className = 'readout-box';
                badgeCls = 'text-warn';
                statusTxt = L('ATTENZIONE (>2%)', 'CAUTION (>2%)', 'ATENCIÓN (>2%)');
            } else {
                box.className = 'readout-box ok';
            }

            discHtml = `
                <div style="margin-top:4px; padding-top:4px; border-top:1px solid var(--line);">
                    ${L('Discrepanza (FQIS − Atteso)', 'Discrepancy (FQIS − Expected)', 'Discrepancia (FQIS − Esperado)')}:
                    <strong class="${badgeCls}">${sign}${fmt(diffDisp, 0)} ${uLbl}</strong>
                    <span class="dim">(${fmt(pctUplift, 1)}% uplift · ${fmt(pctTotal, 1)}% FOB)</span>
                    · <strong class="${badgeCls}">${statusTxt}</strong>
                </div>
            `;
        }

        box.innerHTML = `
            <div class="readout-label">${L('FOB ATTESO & UPLIFT', 'EXPECTED FOB & UPLIFT', 'FOB ESPERADO Y UPLIFT')}</div>
            <div class="readout-sub tabular" style="margin-top:4px; line-height:1.55;">
                <div>${L('Uplift calcolato', 'Calculated uplift', 'Uplift calculado')}: <strong class="text-label">${fmt(toDisp(upliftKg), 0)} ${uLbl}</strong> <span class="dim">(${altDisp(upliftKg)})</span></div>
                <div>${L('FOB atteso totale', 'Expected total FOB', 'FOB total esperado')}: <strong class="text-warn" style="font-size:14px;">${fmt(toDisp(expectedKg), 0)} ${uLbl}</strong> <span class="dim">(${altDisp(expectedKg)})</span></div>
                ${discHtml}
            </div>
        `;
    };
    ['rf-before', 'rf-uplift', 'rf-sg', 'rf-ind'].forEach(id => document.getElementById(id)?.addEventListener('input', calcRefuel));
    ['rf-mass-unit', 'rf-vol-unit'].forEach(id => document.getElementById(id)?.addEventListener('change', calcRefuel));
    calcRefuel();
}

// ── 4. Nitrogen / Tire Pressure Temperature Compensation ──
function bindN2Events() {
    state.n2Unit = document.getElementById('n2-unit')?.value || 'psi';
    state.n2LoadMode = 'same';

    const calcN2 = () => {
        const p1 = parseFloat(document.getElementById('n2-p1').value);
        const t1 = parseFloat(document.getElementById('n2-t1').value);
        const t2 = parseFloat(document.getElementById('n2-t2').value);
        const unit = document.getElementById('n2-unit').value;
        const box = document.getElementById('n2-result-box');
        const valEl = document.getElementById('n2-p2-val');
        const subEl = document.getElementById('n2-p2-sub');

        if (!Number.isFinite(p1) || p1 < 0 || !Number.isFinite(t1) || !Number.isFinite(t2) || t1 <= -273 || t2 <= -273) {
            box.className = 'readout-box crit';
            valEl.style.color = 'var(--crit)';
            valEl.textContent = '—';
            subEl.textContent = L(
                'Inserisci pressione ≥ 0 e temperature > −273 °C.',
                'Enter pressure ≥ 0 and temperatures > −273 °C.',
                'Introduce presión ≥ 0 y temperaturas > −273 °C.'
            );
            return;
        }

        const pAtm = unit === 'bar' ? 1.01325 : 14.6959;
        const pTempComp = (p1 + pAtm) * ((t2 + 273.15) / (t1 + 273.15)) - pAtm;
        const loadFactor = state.n2LoadMode === 'to_loaded'
            ? 1.04
            : (state.n2LoadMode === 'to_unloaded' ? (1 / 1.04) : 1.0);
        const p2 = Math.max(0, pTempComp * loadFactor);
        const delta = p2 - p1;
        const sign = delta >= 0 ? '+' : '';
        const decs = unit === 'bar' ? 2 : 1;
        const equiv = unit === 'psi'
            ? `${fmt(p2 / 14.503773773, 2)} bar`
            : `${fmt(p2 * 14.503773773, 1)} PSI`;
        const uLbl = unit === 'bar' ? 'bar' : 'PSI';

        box.className = 'readout-box ok';
        valEl.style.color = 'var(--ok)';
        valEl.textContent = `${fmt(p2, decs)} ${uLbl}`;
        const loadNote = state.n2LoadMode === 'to_loaded'
            ? ` · <span class="text-label">+4% Loaded</span>`
            : (state.n2LoadMode === 'to_unloaded' ? ` · <span class="text-label">−4% Unloaded</span>` : '');

        subEl.innerHTML = `
            <div>${L('Variazione ΔP', 'Delta ΔP', 'Variación ΔP')}: <strong class="${delta >= 0 ? 'text-warn' : 'text-label'}">${sign}${fmt(delta, decs)} ${uLbl}</strong> · Equiv: <strong>${equiv}</strong>${loadNote}</div>
            <div>${L('Fascia servizio a freddo (0% / +5%)', 'Cold service band (0% / +5%)', 'Banda servicio en frío (0% / +5%)')}: <strong class="text-ok">${fmt(p2, decs)} – ${fmt(p2 * 1.05, decs)} ${uLbl}</strong></div>
            <div>${L('Soglia attenzione underinflation (−10%)', 'Underinflation alert (−10%)', 'Alerta baja presión (−10%)')}: <strong class="text-warn">&lt; ${fmt(p2 * 0.90, decs)} ${uLbl}</strong></div>
        `;
    };

    ['n2-p1', 'n2-t1', 'n2-t2'].forEach(id => document.getElementById(id).addEventListener('input', calcN2));
    document.getElementById('n2-unit').addEventListener('change', (ev) => {
        const nextUnit = ev.target.value;
        const p1El = document.getElementById('n2-p1');
        const curP1 = parseFloat(p1El.value);
        if (nextUnit !== state.n2Unit && Number.isFinite(curP1) && curP1 >= 0) {
            if (state.n2Unit === 'psi' && nextUnit === 'bar') {
                p1El.value = fmt(curP1 / 14.503773773, 2);
            } else if (state.n2Unit === 'bar' && nextUnit === 'psi') {
                p1El.value = fmt(curP1 * 14.503773773, 1);
            }
        }
        state.n2Unit = nextUnit;
        calcN2();
    });
    document.querySelectorAll('[data-n2-load]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.n2LoadMode = btn.dataset.n2Load;
            document.querySelectorAll('[data-n2-load]').forEach(b => b.classList.toggle('active', b === btn));
            calcN2();
        });
    });
    calcN2();
}

// ── 5. Hardware, Drill & Socket Reference ──
function bindHardwareEvents() {
    const renderDrills = () => {
        const tbody = document.getElementById('hw-drill-tbody');
        if (!tbody) return;
        const q = state.drillQuery.trim().toLowerCase();
        const rows = ALL_DRILLS.filter(d => {
            if (!q) {
                if (state.drillFilter === 'COMMON' && !d.common) return false;
                if (state.drillFilter === 'NUM' && d.kind !== 'NUM') return false;
                if (state.drillFilter === 'LET' && d.kind !== 'LET') return false;
                if (state.drillFilter === 'FRAC' && d.kind !== 'FRAC') return false;
            } else {
                const hay = `${d.name} ${d.dec.toFixed(4)} ${d.mm.toFixed(2)} ${d.note}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        if (rows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="4" class="empty-state">${L('Nessuna punta trovata', 'No drills found', 'No se encontraron brocas')}</td></tr>`;
            return;
        }
        tbody.innerHTML = rows.map(d => `
            <tr>
                <td class="mono text-label"><strong>${esc(d.name)}</strong></td>
                <td class="mono">${d.dec.toFixed(4)}"</td>
                <td class="mono text-warn">${d.mm.toFixed(2)} mm</td>
                <td class="dim-small">${esc(d.note || '—')}</td>
            </tr>
        `).join('');
    };

    const calcNearestDrill = () => {
        const out = document.getElementById('hw-drill-nearest');
        const val = parseFloat(document.getElementById('hw-drill-dia').value);
        const unit = document.getElementById('hw-drill-unit').value;
        if (!Number.isFinite(val) || val <= 0) {
            out.innerHTML = `
                <div class="readout-label">${L('PUNTE PIÙ VICINE', 'NEAREST DRILL MATCHES', 'BROCAS MÁS CERCANAS')}</div>
                <div class="readout-sub" style="margin-top:4px;">${L('Inserisci un diametro sopra per trovare subito la punta # / Lettera / Frazione più vicina.', 'Enter a diameter above to find the closest # / Letter / Fractional drill.', 'Introduce un diámetro arriba para encontrar al instante la broca # / Letra / Fracción más cercana.')}</div>
            `;
            return;
        }
        const targetIn = unit === 'mm' ? val / 25.4 : val;
        const sorted = [...ALL_DRILLS]
            .map(d => ({ ...d, diffMm: (d.dec - targetIn) * 25.4, absDiff: Math.abs(d.dec - targetIn) }))
            .sort((a, b) => a.absDiff - b.absDiff)
            .slice(0, 3);

        const targetMm = targetIn * 25.4;
        out.innerHTML = `
            <div class="readout-label">${L('TARGET', 'TARGET', 'OBJETIVO')}: ${targetMm.toFixed(2)} mm (${targetIn.toFixed(4)}")</div>
            <div style="display:flex; flex-direction:column; gap:4px; margin-top:6px;">
                ${sorted.map((d, i) => {
                    const sign = d.diffMm >= 0 ? '+' : '';
                    return `
                        <div class="mono" style="font-size:${i === 0 ? '13px' : '11px'}; display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                            <span>
                                <strong class="${i === 0 ? 'text-warn' : 'text-label'}">${esc(d.name)}</strong>
                                · ${d.dec.toFixed(4)}" · ${d.mm.toFixed(2)} mm
                                ${d.note ? `<span class="dim">(${esc(d.note)})</span>` : ''}
                            </span>
                            <span class="${Math.abs(d.diffMm) <= 0.05 ? 'text-ok' : 'dim'}">${sign}${d.diffMm.toFixed(2)} mm</span>
                        </div>
                    `;
                }).join('')}
            </div>
        `;
    };

    const renderBolts = () => {
        const tbody = document.getElementById('hw-bolt-tbody');
        if (!tbody) return;
        const q = state.boltQuery.trim().toLowerCase();
        const rows = AN_BOLTS.filter(b => {
            if (!q) return true;
            return `${b.dash} ${b.size} ${b.mm} ${b.thread} ${b.wrench} ${b.drill}`.toLowerCase().includes(q);
        });
        tbody.innerHTML = rows.map(b => `
            <tr>
                <td class="mono text-warn"><strong>${b.dash}</strong></td>
                <td class="mono">${b.size} <span class="dim">(${fmt(b.mm, 2)})</span></td>
                <td class="mono">${b.thread}</td>
                <td class="mono text-label"><strong>${b.wrench}</strong> <span class="dim">(~${b.wrenchMm})</span></td>
                <td class="mono">${b.drill}</td>
                <td class="mono">${b.tqInLb} <span class="dim">(${b.tqNm})</span></td>
            </tr>
        `).join('');
    };

    const calcRivetGrip = () => {
        const out = document.getElementById('rv-grip-out');
        const stackRaw = parseFloat(document.getElementById('rv-stack').value);
        const unit = document.getElementById('rv-unit').value;
        const dash = document.getElementById('rv-dash').value;
        const riv = RIVET_REF.find(r => r.dash === dash) || RIVET_REF[1];

        if (!Number.isFinite(stackRaw) || stackRaw <= 0) {
            out.innerHTML = `<div class="readout-sub">${L('Inserisci spessore materiale > 0.', 'Enter material stack > 0.', 'Introduce un espesor de material > 0.')}</div>`;
            return;
        }
        const stackIn = unit === 'mm' ? stackRaw / 25.4 : stackRaw;
        const hiLokGrip = Math.max(1, Math.ceil(stackIn * 16));
        const rivetTotalIn = stackIn + 1.5 * riv.diaDec;
        const rivetLenDash = Math.max(2, Math.round(rivetTotalIn * 16));

        out.innerHTML = `
            <div class="readout-label">${L('RISULTATO GRIP & LUNGHEZZA', 'GRIP & LENGTH RESULT', 'RESULTADO DE GRIP Y LONGITUD')}</div>
            <div class="readout-sub" style="margin-top:5px;">
                <div><strong>${L('Hi-Lok / NAS Grip (1/16")', 'Hi-Lok / NAS Grip (1/16")', 'Grip Hi-Lok / NAS (1/16")')}:</strong> <span class="text-label">-${hiLokGrip}</span> (${hiLokGrip}/16" = ${fmt(hiLokGrip / 16, 4)}" · ${fmt((hiLokGrip / 16) * 25.4, 2)} mm)</div>
                <div><strong>${L('Rivetto solido', 'Solid Rivet', 'Remache sólido')} (${riv.dash}):</strong> <span class="text-ok">${riv.dash}-${rivetLenDash}</span> (${L('totale', 'total', 'total')} ≈ ${fmt(rivetTotalIn, 3)}" · ${fmt(rivetTotalIn * 25.4, 1)} mm · ${L('punta', 'drill', 'broca')} ${riv.drill})</div>
                <div class="dim" style="margin-top:3px; font-size:10.5px;">${L('Nota: i bulloni AN standard usano incrementi da 1/8" (saltando -8 e -9), non 1/16".', 'Note: standard AN bolts use 1/8" length increments (skipping -8 and -9), not 1/16".', 'Nota: los pernos AN estándar usan incrementos de 1/8" (saltando -8 y -9), no 1/16".')}</div>
            </div>
        `;
    };

    document.querySelectorAll('[data-drill-filter]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.drillFilter = btn.dataset.drillFilter;
            document.querySelectorAll('[data-drill-filter]').forEach(b => b.classList.toggle('active', b === btn));
            renderDrills();
        });
    });
    document.getElementById('hw-drill-search').addEventListener('input', (ev) => {
        state.drillQuery = ev.target.value;
        renderDrills();
    });
    document.getElementById('hw-drill-dia').addEventListener('input', calcNearestDrill);
    document.getElementById('hw-drill-unit').addEventListener('change', calcNearestDrill);
    document.getElementById('hw-bolt-search').addEventListener('input', (ev) => {
        state.boltQuery = ev.target.value;
        renderBolts();
    });
    ['rv-stack', 'rv-unit', 'rv-dash'].forEach(id => {
        document.getElementById(id).addEventListener('input', calcRivetGrip);
        document.getElementById(id).addEventListener('change', calcRivetGrip);
    });

    renderDrills();
    renderBolts();
    calcRivetGrip();
}

// ── 6. Avionics / Electrical (AWG Voltage Drop & Ohm's Law) ──
function bindAvionicsEvents() {
    const calcDrop = () => {
        const busV = parseFloat(document.getElementById('el-bus').value);
        const awgKey = document.getElementById('el-awg').value;
        const amp = parseFloat(document.getElementById('el-amp').value);
        const lenRaw = parseFloat(document.getElementById('el-len').value);
        const lenUnit = document.getElementById('el-len-unit').value;
        const wire = AWG_TABLE.find(w => w.awg === awgKey) || AWG_TABLE[3];

        const box = document.getElementById('el-drop-box');
        const valEl = document.getElementById('el-drop-val');
        const subEl = document.getElementById('el-drop-sub');

        if (!Number.isFinite(amp) || amp < 0 || !Number.isFinite(lenRaw) || lenRaw < 0) {
            valEl.textContent = '—';
            subEl.innerHTML = '—';
            return;
        }

        const lenM = lenUnit === 'ft' ? lenRaw * 0.3048 : lenRaw;
        const mult = state.wireReturn === '2wire' ? 2 : 1;
        const totalLenM = lenM * mult;
        const resistance = (wire.resOhmKm / 1000) * totalLenM;
        const vDrop = amp * resistance;
        const pct = busV > 0 ? (vDrop / busV) * 100 : 0;
        const vLoad = Math.max(0, busV - vDrop);
        const pLoss = vDrop * amp;

        const maxAllowedV = busV === 28 ? 1.0 : busV === 115 ? 4.0 : busV * 0.035;
        const overAmp = amp > wire.maxAmp;
        const overDrop = vDrop > maxAllowedV;
        const nearDrop = vDrop > maxAllowedV * 0.8;

        // Recommend minimum AWG meeting both current & voltage drop limit
        const recWire = AWG_TABLE.find(w => {
            const r = (w.resOhmKm / 1000) * totalLenM;
            return amp <= w.maxAmp && (amp * r) <= maxAllowedV;
        });

        let statusBadge;
        if (overAmp || overDrop) {
            box.className = 'readout-box crit';
            valEl.style.color = 'var(--crit)';
            statusBadge = `<span class="text-crit"><strong>${overAmp ? L('SOVRACCARICO CORRENTE!', 'OVER-CURRENT!', '¡SOBRECORRIENTE!') : L('CADUTA ECCESSIVA (>3.5%)', 'EXCESSIVE DROP (>3.5%)', 'CAÍDA EXCESIVA (>3.5%)')}</strong></span>`;
        } else if (nearDrop) {
            box.className = 'readout-box';
            valEl.style.color = 'var(--warn)';
            statusBadge = `<span class="text-warn"><strong>${L('VICINO AL LIMITE', 'NEAR LIMIT', 'CERCA DEL LÍMITE')}</strong></span>`;
        } else {
            box.className = 'readout-box ok';
            valEl.style.color = 'var(--ok)';
            statusBadge = `<span class="text-ok"><strong>OK · AS50881</strong></span>`;
        }

        valEl.textContent = `${fmt(vDrop, 2)} V (${fmt(pct, 2)}%)`;
        subEl.innerHTML = `
            <div>${statusBadge} · V<sub>load</sub>: <strong>${fmt(vLoad, 2)} V</strong> · R: <strong>${fmt(resistance, 3)} Ω</strong> · ${L('Loss', 'Loss', 'Pérdida')}: <strong>${fmt(pLoss, 1)} W</strong></div>
            <div>AWG ${wire.awg} (${wire.areaMm2} mm² · bundle max ${wire.maxAmp}A) · ${L('Consigliato min.', 'Recommended min.', 'Mín. recomendado')}: <strong class="text-label">${recWire ? `AWG ${recWire.awg}` : '> AWG 00'}</strong></div>
        `;
    };

    ['el-bus', 'el-awg', 'el-amp', 'el-len', 'el-len-unit'].forEach(id => {
        document.getElementById(id).addEventListener('input', calcDrop);
        document.getElementById(id).addEventListener('change', calcDrop);
    });
    document.querySelectorAll('[data-wire-ret]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.wireReturn = btn.dataset.wireRet;
            document.querySelectorAll('[data-wire-ret]').forEach(b => b.classList.toggle('active', b === btn));
            calcDrop();
        });
    });

    // Ohm's Law (keep last 2 edited fields as drivers)
    const inputs = {
        v: document.getElementById('ohm-v'),
        i: document.getElementById('ohm-i'),
        r: document.getElementById('ohm-r'),
        p: document.getElementById('ohm-p'),
    };

    const solveOhm = (editedKey) => {
        if (editedKey) {
            state.ohmHistory = [editedKey, ...state.ohmHistory.filter(k => k !== editedKey)].slice(0, 2);
        }
        const [a, b] = state.ohmHistory;
        const va = parseFloat(inputs[a].value);
        const vb = parseFloat(inputs[b].value);
        if (!Number.isFinite(va) || !Number.isFinite(vb) || va <= 0 || vb <= 0) return;

        const vals = { [a]: va, [b]: vb };
        const has = (k) => Object.prototype.hasOwnProperty.call(vals, k);

        let v, i, r, p;
        if (has('v') && has('i')) {
            v = vals.v; i = vals.i; r = v / i; p = v * i;
        } else if (has('v') && has('r')) {
            v = vals.v; r = vals.r; i = v / r; p = (v * v) / r;
        } else if (has('v') && has('p')) {
            v = vals.v; p = vals.p; i = p / v; r = (v * v) / p;
        } else if (has('i') && has('r')) {
            i = vals.i; r = vals.r; v = i * r; p = i * i * r;
        } else if (has('i') && has('p')) {
            i = vals.i; p = vals.p; v = p / i; r = p / (i * i);
        } else if (has('r') && has('p')) {
            r = vals.r; p = vals.p; v = Math.sqrt(p * r); i = Math.sqrt(p / r);
        }

        const out = { v, i, r, p };
        Object.keys(inputs).forEach(k => {
            if (k !== a && k !== b && Number.isFinite(out[k])) {
                inputs[k].value = fmt(out[k], out[k] < 10 ? 3 : 2);
            }
        });
    };

    Object.keys(inputs).forEach(k => {
        inputs[k].addEventListener('input', () => solveOhm(k));
    });

    document.querySelectorAll('[data-ohm-v]').forEach(btn => {
        btn.addEventListener('click', () => {
            inputs.v.value = btn.dataset.ohmV;
            solveOhm('v');
        });
    });

    document.getElementById('ohm-reset-btn').addEventListener('click', () => {
        inputs.v.value = '28';
        inputs.i.value = '';
        inputs.r.value = '';
        inputs.p.value = '';
        state.ohmHistory = ['v', 'i'];
        inputs.i.focus();
    });

    calcDrop();
    solveOhm();
}

// ── 7. Persistent Ramp Multi-Timers & Pressure Decay / Leak Rate ──
function loadRampTimers() {
    try {
        const raw = localStorage.getItem(RAMP_TIMERS_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function saveRampTimers() {
    try {
        localStorage.setItem(RAMP_TIMERS_STORAGE_KEY, JSON.stringify(state.rampTimers));
    } catch {
        // ignore storage restrictions
    }
}

function playRampBeep(kind = 'done') {
    if (!state.rampSoundEnabled) return;
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const freqs = kind === 'window' ? [660, 880] : [880, 880, 1046];
        freqs.forEach((f, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = f;
            gain.gain.value = 0.08;
            osc.connect(gain);
            gain.connect(ctx.destination);
            const t0 = ctx.currentTime + idx * 0.16;
            osc.start(t0);
            osc.stop(t0 + 0.11);
        });
        setTimeout(() => ctx.close().catch(() => {}), 800);
    } catch {
        // ignore autoplay restrictions
    }
}

function formatTimerClock(totalSec) {
    const s = Math.max(0, Math.ceil(totalSec));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const p = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${p(hrs)}:${p(mins)}:${p(secs)}` : `${p(mins)}:${p(secs)}`;
}

function formatUTCHMS(ms) {
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '—';
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} Z`;
}

function computeTimerState(tm, now) {
    const elapsedMs = tm.paused ? (tm.elapsedMs || 0) : ((tm.elapsedMs || 0) + Math.max(0, now - tm.resumedAt));
    const waitMs = (tm.waitSec || 0) * 1000;
    const winMs = (tm.windowSec || 0) * 1000;
    const totalMs = waitMs + winMs;

    if (winMs > 0) {
        if (elapsedMs < waitMs) {
            return {
                phase: 'waiting',
                remainingSec: (waitMs - elapsedMs) / 1000,
                pct: waitMs > 0 ? Math.min(100, (elapsedMs / waitMs) * 100) : 100,
                done: false,
            };
        }
        if (elapsedMs < totalMs) {
            return {
                phase: 'window_open',
                remainingSec: (totalMs - elapsedMs) / 1000,
                pct: Math.min(100, ((elapsedMs - waitMs) / winMs) * 100),
                done: false,
            };
        }
        return {
            phase: 'expired',
            remainingSec: 0,
            pct: 100,
            done: true,
        };
    }

    if (elapsedMs < waitMs) {
        return {
            phase: 'running',
            remainingSec: (waitMs - elapsedMs) / 1000,
            pct: waitMs > 0 ? Math.min(100, (elapsedMs / waitMs) * 100) : 100,
            done: false,
        };
    }
    return {
        phase: 'done',
        remainingSec: 0,
        pct: 100,
        done: true,
    };
}

function spawnRampTimer(label, waitMin, windowMin = 0) {
    const now = Date.now();
    const tm = {
        id: `tm_${now}_${Math.random().toString(36).slice(2, 6)}`,
        label: String(label || 'Timer').trim().slice(0, 48),
        waitSec: Math.max(1, Math.round(waitMin * 60)),
        windowSec: Math.max(0, Math.round(windowMin * 60)),
        startedAt: now,
        resumedAt: now,
        elapsedMs: 0,
        paused: false,
        notifiedWin: false,
        notifiedEnd: false,
    };
    state.rampTimers.unshift(tm);
    if (state.rampTimers.length > 12) state.rampTimers.pop();
    saveRampTimers();
    renderRampTimersList();
}

function renderRampTimersList() {
    const container = document.getElementById('tm-active-list');
    const badge = document.getElementById('tool-tab-timers-badge');
    const now = Date.now();
    let changed = false;
    let activeCount = 0;

    state.rampTimers.forEach(tm => {
        const st = computeTimerState(tm, now);
        if (!st.done) activeCount++;
        if (st.phase === 'window_open' && !tm.notifiedWin) {
            tm.notifiedWin = true;
            changed = true;
            playRampBeep('window');
            toast(`✓ ${tm.label}: ${L('FINESTRA APERTA ORA!', 'WINDOW OPEN NOW!', '¡VENTANA ABIERTA AHORA!')}`, 'ok');
        }
        if ((st.phase === 'done' || st.phase === 'expired') && !tm.notifiedEnd) {
            tm.notifiedEnd = true;
            changed = true;
            playRampBeep('done');
            toast(`${tm.label}: ${st.phase === 'expired'
                ? L('Finestra scaduta!', 'Window expired!', '¡Ventana expirada!')
                : L('Timer completato!', 'Timer complete!', '¡Temporizador finalizado!')}`,
            st.phase === 'expired' ? 'warn' : 'ok');
        }
    });
    if (changed) saveRampTimers();

    if (badge) {
        badge.textContent = String(activeCount);
        badge.classList.toggle('hidden', activeCount === 0);
    }
    if (!container) return;

    if (state.rampTimers.length === 0) {
        container.innerHTML = `<div class="empty-state" style="padding:18px 12px;">${L(
            'Nessun timer attivo. Clicca un preset rapido qui sopra (es. Oil Check 5→30m) o crea un timer personalizzato.',
            'No active timers. Tap a quick preset above (e.g. Oil Check 5→30m) or start a custom timer.',
            'No hay temporizadores activos. Pulsa un preset arriba (ej. Aceite 5→30m) o crea uno personalizado.'
        )}</div>`;
        return;
    }

    container.innerHTML = state.rampTimers.map(tm => {
        const st = computeTimerState(tm, now);
        let cardCls = 'is-run';
        let statusBadge = `<span class="badge">${L('IN CORSO', 'RUNNING', 'EN CURSO')}</span>`;
        let barColor = 'var(--label)';
        let phaseNote = '';

        if (tm.paused && !st.done) {
            cardCls = 'is-paused';
            statusBadge = `<span class="badge badge-warn">⏸ ${L('PAUSA', 'PAUSED', 'PAUSA')}</span>`;
            barColor = 'var(--warn)';
        } else if (st.phase === 'waiting') {
            cardCls = 'is-wait';
            statusBadge = `<span class="badge badge-warn">${L('ATTESA FINESTRA', 'WAIT FOR WINDOW', 'ESPERA VENTANA')}</span>`;
            barColor = 'var(--warn)';
            phaseNote = L(
                `Poi finestra aperta per ${Math.round(tm.windowSec / 60)} min`,
                `Then check window open for ${Math.round(tm.windowSec / 60)} min`,
                `Después ventana abierta durante ${Math.round(tm.windowSec / 60)} min`
            );
        } else if (st.phase === 'window_open') {
            cardCls = 'is-open';
            statusBadge = `<span class="badge badge-ok">✓ ${L('FINESTRA APERTA', 'WINDOW OPEN', 'VENTANA ABIERTA')}</span>`;
            barColor = 'var(--ok)';
            phaseNote = L('Esegui il controllo entro lo scadere del tempo', 'Perform check before window closes', 'Realiza el control antes de que cierre');
        } else if (st.phase === 'done') {
            cardCls = 'is-done';
            statusBadge = `<span class="badge badge-ok">✓ ${L('COMPLETATO', 'COMPLETE', 'COMPLETADO')}</span>`;
            barColor = 'var(--ok)';
        } else if (st.phase === 'expired') {
            cardCls = 'is-crit';
            statusBadge = `<span class="badge badge-crit">✕ ${L('FINESTRA SCADUTA', 'WINDOW CLOSED', 'VENTANA CERRADA')}</span>`;
            barColor = 'var(--crit)';
        }

        return `
            <div class="ramp-timer-card ${cardCls}">
                <div class="ramp-timer-top">
                    <div style="min-width:0;">
                        <div class="ramp-timer-name">${esc(tm.label)}</div>
                        <div class="dim-small tabular">${L('Avviato', 'Started', 'Iniciado')}: ${formatUTCHMS(tm.startedAt)}${phaseNote ? ` · ${esc(phaseNote)}` : ''}</div>
                    </div>
                    <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
                        ${statusBadge}
                    </div>
                </div>
                <div class="ramp-timer-mid">
                    <div class="ramp-timer-clock tabular">${formatTimerClock(st.remainingSec)}</div>
                    <div class="ramp-timer-actions">
                        ${!st.done ? `<button type="button" class="btn-ghost btn-sm" data-tm-toggle="${esc(tm.id)}" title="${tm.paused ? L('Riprendi', 'Resume', 'Reanudar') : L('Pausa', 'Pause', 'Pausa')}">${tm.paused ? '▶' : '⏸'}</button>` : ''}
                        <button type="button" class="btn-ghost btn-sm" data-tm-restart="${esc(tm.id)}" title="${L('Riavvia', 'Restart', 'Reiniciar')}">↺</button>
                        <button type="button" class="btn-icon danger" data-tm-del="${esc(tm.id)}" title="${L('Rimuovi', 'Remove', 'Eliminar')}">✕</button>
                    </div>
                </div>
                <div class="ramp-timer-bar"><div class="ramp-timer-fill" style="width:${st.pct.toFixed(1)}%; background:${barColor};"></div></div>
            </div>
        `;
    }).join('');

    container.querySelectorAll('[data-tm-toggle]').forEach(btn => {
        btn.addEventListener('click', () => {
            const tm = state.rampTimers.find(x => x.id === btn.dataset.tmToggle);
            if (!tm) return;
            const tNow = Date.now();
            if (tm.paused) {
                tm.paused = false;
                tm.resumedAt = tNow;
            } else {
                tm.elapsedMs = (tm.elapsedMs || 0) + Math.max(0, tNow - tm.resumedAt);
                tm.paused = true;
            }
            saveRampTimers();
            renderRampTimersList();
        });
    });

    container.querySelectorAll('[data-tm-restart]').forEach(btn => {
        btn.addEventListener('click', () => {
            const tm = state.rampTimers.find(x => x.id === btn.dataset.tmRestart);
            if (!tm) return;
            const tNow = Date.now();
            tm.startedAt = tNow;
            tm.resumedAt = tNow;
            tm.elapsedMs = 0;
            tm.paused = false;
            tm.notifiedWin = false;
            tm.notifiedEnd = false;
            saveRampTimers();
            renderRampTimersList();
        });
    });

    container.querySelectorAll('[data-tm-del]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.rampTimers = state.rampTimers.filter(x => x.id !== btn.dataset.tmDel);
            saveRampTimers();
            renderRampTimersList();
        });
    });
}

function bindRampTimersAndLeakEvents() {
    state.rampTimers = loadRampTimers();

    const syncSoundBtn = () => {
        const btn = document.getElementById('tm-sound-btn');
        if (!btn) return;
        btn.textContent = state.rampSoundEnabled ? 'BEEP ON' : 'MUTE';
    };
    syncSoundBtn();
    document.getElementById('tm-sound-btn')?.addEventListener('click', () => {
        state.rampSoundEnabled = !state.rampSoundEnabled;
        syncSoundBtn();
        if (state.rampSoundEnabled) playRampBeep('window');
    });

    const presets = {
        engrun: { label: 'ENG RUN (5m)', wait: 5, win: 0 },
        oil: { label: L('Engine Oil Check (5→30m)', 'Engine Oil Check (5→30m)', 'Aceite Motor (5→30m)'), wait: 5, win: 25 },
        sump: { label: L('Fuel Water Drain Settle', 'Fuel Water Drain Settle', 'Reposado Drenaje Fuel'), wait: 15, win: 0 },
        leak: { label: L('Pressure Leak Check', 'Pressure Leak Check', 'Prueba de Fugas'), wait: 10, win: 0 },
        sealant: { label: 'Sealant B-1/2 Work-Life', wait: 30, win: 0 },
        cool: { label: L('Brake / Tire Cool-Down', 'Brake / Tire Cool-Down', 'Enfriamiento Frenos / Ruedas'), wait: 20, win: 0 },
    };

    document.querySelectorAll('[data-tm-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
            const p = presets[btn.dataset.tmPreset];
            if (!p) return;
            spawnRampTimer(p.label, p.wait, p.win);
            toast(`${p.label} ${L('avviato', 'started', 'iniciado')}`, 'ok');
        });
    });

    document.getElementById('tm-custom-form')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const label = (document.getElementById('tm-label')?.value || '').trim() || L('Timer da rampa', 'Ramp Timer', 'Temporizador');
        const mins = parseFloat(document.getElementById('tm-mins')?.value);
        const win = parseFloat(document.getElementById('tm-win')?.value) || 0;
        if (!Number.isFinite(mins) || mins <= 0) return;
        spawnRampTimer(label, mins, Math.max(0, win));
        const lblEl = document.getElementById('tm-label');
        if (lblEl) lblEl.value = '';
    });

    renderRampTimersList();
    state.rampTimerInterval = setInterval(() => {
        if (document.getElementById('tm-active-list')) {
            renderRampTimersList();
        }
    }, 1000);

    // Pressure Decay / Leak Rate Calculator
    const calcLeak = () => {
        const unit = document.getElementById('lk-unit')?.value || 'psi';
        const p1 = parseFloat(document.getElementById('lk-p1')?.value);
        const p2 = parseFloat(document.getElementById('lk-p2')?.value);
        const mins = parseFloat(document.getElementById('lk-mins')?.value);
        const limStr = (document.getElementById('lk-limit')?.value || '').trim();
        const lim = limStr === '' ? NaN : parseFloat(limStr);
        const box = document.getElementById('lk-result-box');
        const valEl = document.getElementById('lk-rate-val');
        const subEl = document.getElementById('lk-rate-sub');
        if (!box || !valEl || !subEl) return;

        if (!Number.isFinite(p1) || !Number.isFinite(p2) || !Number.isFinite(mins) || mins <= 0) {
            box.className = 'readout-box cyan';
            valEl.style.color = 'var(--label)';
            valEl.textContent = '—';
            subEl.textContent = L('Inserisci letture e durata (> 0 min).', 'Enter readings and duration (> 0 min).', 'Introduce lecturas y duración (> 0 min).');
            return;
        }

        const drop = p1 - p2; // positive = pressure/altitude drop (leak)
        const rateMin = drop / mins;
        const rateHr = rateMin * 60;
        const pctDrop = p1 !== 0 ? (drop / Math.abs(p1)) * 100 : 0;
        const uLbl = unit === 'psi' ? 'PSI' : (unit === 'bar' ? 'bar' : (unit === 'hpa' ? 'hPa' : (unit === 'inhg' ? 'inHg' : 'ft')));
        const decs = unit === 'bar' || unit === 'inhg' ? 3 : (unit === 'ft' ? 1 : 2);

        let equivStr = '';
        if (unit === 'psi') equivStr = ` · ${fmt(rateMin / 14.503773773, 3)} bar/min`;
        else if (unit === 'bar') equivStr = ` · ${fmt(rateMin * 14.503773773, 2)} PSI/min`;

        let statusHtml = '';
        if (Number.isFinite(lim) && lim >= 0) {
            if (Math.abs(rateMin) > lim) {
                box.className = 'readout-box crit';
                valEl.style.color = 'var(--crit)';
                statusHtml = ` · <strong class="text-crit">✕ ${L('FUORI LIMITE', 'EXCEEDS LIMIT', 'FUERA DE LÍMITE')} (&gt; ${fmt(lim, decs)} ${uLbl}/min)</strong>`;
            } else {
                box.className = 'readout-box ok';
                valEl.style.color = 'var(--ok)';
                statusHtml = ` · <strong class="text-ok">✓ ${L('ENTRO LIMITE', 'WITHIN LIMIT', 'DENTRO DE LÍMITE')} (≤ ${fmt(lim, decs)} ${uLbl}/min)</strong>`;
            }
        } else if (drop <= 0) {
            box.className = 'readout-box ok';
            valEl.style.color = 'var(--ok)';
            statusHtml = ` · <strong class="text-ok">${L('NESSUNA PERDITA', 'NO DROP', 'SIN CAÍDA')}</strong>`;
        } else {
            box.className = 'readout-box cyan';
            valEl.style.color = 'var(--label)';
        }

        valEl.textContent = `${fmt(rateMin, decs)} ${uLbl}/min`;
        subEl.innerHTML = `
            <div>${L('Caduta totale', 'Total drop', 'Caída total')}: <strong>${fmt(drop, decs)} ${uLbl}</strong> (${fmt(pctDrop, 2)}%) ${L('in', 'in', 'en')} ${fmt(mins, 1)} min${statusHtml}</div>
            <div>${L('Proiezione oraria', 'Hourly rate', 'Tasa por hora')}: <strong>${fmt(rateHr, decs)} ${uLbl}/h</strong>${equivStr}</div>
        `;
    };

    ['lk-unit', 'lk-p1', 'lk-p2', 'lk-mins', 'lk-limit'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', calcLeak);
        document.getElementById(id)?.addEventListener('change', calcLeak);
    });

    document.querySelectorAll('[data-lk-min]').forEach(btn => {
        btn.addEventListener('click', () => {
            const el = document.getElementById('lk-mins');
            if (el) el.value = btn.dataset.lkMin;
            document.querySelectorAll('[data-lk-min]').forEach(b => b.classList.toggle('active', b === btn));
            calcLeak();
        });
    });

    document.getElementById('lk-spawn-timer-btn')?.addEventListener('click', () => {
        const mins = parseFloat(document.getElementById('lk-mins')?.value) || 10;
        const unit = (document.getElementById('lk-unit')?.value || 'psi').toUpperCase();
        spawnRampTimer(`${L('Leak Check', 'Leak Check', 'Prueba Fugas')} (${unit})`, mins, 0);
        toast(`${L('Timer Leak Check avviato', 'Leak Check timer started', 'Timer Prueba de Fugas iniciado')} (${mins}m)`, 'ok');
    });

    calcLeak();
}

// ── 8. 2-Part Sealant / Epoxy Mixing Calculator (By Weight) ──
function bindSealantMixEvents() {
    state.mixMode = 'total';
    state.mixUnit = document.getElementById('mx-unit')?.value || 'g';

    const syncQtyLabel = () => {
        const lbl = document.getElementById('mx-qty-label');
        const u = document.getElementById('mx-unit')?.value || 'g';
        if (!lbl) return;
        lbl.textContent = state.mixMode === 'total'
            ? L(`PESO TOTALE DESIDERATO (${u})`, `TARGET TOTAL WEIGHT (${u})`, `PESO TOTAL DESEADO (${u})`)
            : L(`PESO BASE (PART A) GIÀ VERSATO (${u})`, `BASE (PART A) ALREADY POURED (${u})`, `PESO BASE (PART A) YA VERTIDO (${u})`);
    };

    const calcMix = () => {
        const rA = parseFloat(document.getElementById('mx-ra')?.value);
        const rB = parseFloat(document.getElementById('mx-rb')?.value);
        const qty = parseFloat(document.getElementById('mx-qty')?.value);
        const unit = document.getElementById('mx-unit')?.value || 'g';
        const box = document.getElementById('mx-result-box');
        if (!box) return;

        if (!Number.isFinite(rA) || rA <= 0 || !Number.isFinite(rB) || rB <= 0 || !Number.isFinite(qty) || qty <= 0) {
            box.className = 'readout-box cyan';
            box.innerHTML = `<div class="readout-sub">${L('Inserisci rapporto e peso validi (> 0).', 'Enter valid ratio and weight (> 0).', 'Introduce una proporción y peso válidos (> 0).')}</div>`;
            return;
        }

        let partA, partB, total;
        if (state.mixMode === 'total') {
            total = qty;
            partA = total * (rA / (rA + rB));
            partB = total * (rB / (rA + rB));
        } else {
            partA = qty;
            partB = partA * (rB / rA);
            total = partA + partB;
        }

        const decs = unit === 'oz' ? 2 : 1;
        const pctB = (rB / (rA + rB)) * 100;
        const bMin5 = partB * 0.95;
        const bMax5 = partB * 1.05;

        box.className = 'readout-box ok';
        box.innerHTML = `
            <div class="readout-label">${L('DOSAGGIO ESATTO SULLA BILANCIA', 'EXACT SCALE DOSING', 'DOSIFICACIÓN EXACTA EN BÁSCULA')} (${fmt(rA, 1)} : ${fmt(rB, 1)})</div>
            <div class="mix-result-grid tabular">
                <div class="mix-res-cell">
                    <span class="mix-res-k">${L('BASE (PART A)', 'BASE (PART A)', 'BASE (PART A)')}</span>
                    <strong class="mix-res-v text-label">${fmt(partA, decs)} ${unit}</strong>
                </div>
                <div class="mix-res-cell">
                    <span class="mix-res-k">${L('CATALIZZATORE (PART B)', 'ACCELERATOR (PART B)', 'CATALIZADOR (PART B)')}</span>
                    <strong class="mix-res-v text-warn">${fmt(partB, decs)} ${unit}</strong>
                </div>
                <div class="mix-res-cell">
                    <span class="mix-res-k">${L('TOTALE FINALE (A + B)', 'FINAL TOTAL (A + B)', 'TOTAL FINAL (A + B)')}</span>
                    <strong class="mix-res-v text-ok">${fmt(total, decs)} ${unit}</strong>
                </div>
            </div>
            <div class="readout-sub tabular" style="margin-top:8px; padding-top:8px; border-top:1px solid var(--line); line-height:1.55;">
                <div>${L('Sequenza bilancia (senza ritarare)', 'Cumulative scale reading (no re-tare)', 'Lectura acumulada en báscula (sin retarar)')}:
                    <strong>0</strong> → <strong class="text-label">${fmt(partA, decs)} ${unit}</strong> (A) → <strong class="text-ok">${fmt(total, decs)} ${unit}</strong> (A+B)
                </div>
                <div>${L('Fascia ±5% su Part B', '±5% Part B tolerance band', 'Margen ±5% en Part B')}:
                    <strong>${fmt(bMin5, decs)} – ${fmt(bMax5, decs)} ${unit}</strong> · Part B = ${fmt(pctB, 1)}% ${L('del totale', 'of total', 'del total')}
                </div>
            </div>
        `;
    };

    document.querySelectorAll('[data-mix-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
            const [a, b] = btn.dataset.mixPreset.split(':');
            const elA = document.getElementById('mx-ra');
            const elB = document.getElementById('mx-rb');
            if (elA) elA.value = a;
            if (elB) elB.value = b;
            document.querySelectorAll('[data-mix-preset]').forEach(x => x.classList.toggle('active', x === btn));
            calcMix();
        });
    });

    document.querySelectorAll('[data-mix-mode]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.mixMode = btn.dataset.mixMode;
            document.querySelectorAll('[data-mix-mode]').forEach(x => x.classList.toggle('active', x === btn));
            syncQtyLabel();
            calcMix();
        });
    });

    ['mx-ra', 'mx-rb', 'mx-qty', 'mx-unit'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', () => {
            if (id === 'mx-ra' || id === 'mx-rb') {
                document.querySelectorAll('[data-mix-preset]').forEach(x => x.classList.remove('active'));
            }
            syncQtyLabel();
            calcMix();
        });
        document.getElementById(id)?.addEventListener('change', () => {
            syncQtyLabel();
            calcMix();
        });
    });

    document.querySelectorAll('[data-mix-timer]').forEach(btn => {
        btn.addEventListener('click', () => {
            const mins = parseFloat(btn.dataset.mixTimer) || 30;
            const lbl = btn.dataset.mixTlabel || 'Sealant Work-Life';
            spawnRampTimer(lbl, mins, 0);
            state.activeTab = 'timers';
            applyActiveTab();
            toast(`${lbl} (${mins}m) ${L('avviato', 'started', 'iniciado')}`, 'ok');
        });
    });

    syncQtyLabel();
    calcMix();
}

// ── 9. Sheet Metal: Bend Allowance / Setback & Rivet Patch Layout (AC 43.13-1B) ──
function bindSheetMetalEvents() {
    const calcBA = () => {
        const t = parseFloat(document.getElementById('sm-thick')?.value);
        const r = parseFloat(document.getElementById('sm-rad')?.value);
        const ang = parseFloat(document.getElementById('sm-ang')?.value);
        const k = parseFloat(document.getElementById('sm-k')?.value) || 0.446;
        const unit = document.getElementById('sm-unit')?.value || 'mm';
        const out = document.getElementById('sm-ba-out');
        if (!out) return;

        if (!Number.isFinite(t) || t <= 0 || !Number.isFinite(r) || r < 0 || !Number.isFinite(ang) || ang <= 0 || ang >= 180) {
            out.innerHTML = `<div class="readout-sub">${L('Inserisci spessore > 0, raggio ≥ 0 e angolo tra 1° e 179°.', 'Enter thickness > 0, radius ≥ 0, and angle between 1° and 179°.', 'Introduce espesor > 0, radio ≥ 0 y ángulo entre 1° y 179°.')}</div>`;
            return;
        }

        const ba = (Math.PI / 180) * ang * (r + k * t);
        const halfRad = ((ang / 2) * Math.PI) / 180;
        const sb = Math.tan(halfRad) * (r + t);
        const bd = 2 * sb - ba;
        const decs = unit === 'in' ? 4 : 2;
        const altUnit = unit === 'in' ? 'mm' : 'in';
        const toAlt = (v) => unit === 'in' ? fmt(v * 25.4, 2) : fmt(v / 25.4, 4);

        out.innerHTML = `
            <div class="readout-label">${L('SVILUPPO PIEGA LAMIERA', 'FLAT PATTERN BEND VALUES', 'DESARROLLO DE PLIEGUE')} (${fmt(ang, 1)}° · K=${k})</div>
            <div class="readout-sub tabular" style="margin-top:4px; line-height:1.55;">
                <div><strong>BA (Bend Allowance):</strong> <strong class="text-ok" style="font-size:13px;">${fmt(ba, decs)} ${unit}</strong> <span class="dim">(${toAlt(ba)} ${altUnit})</span></div>
                <div><strong>SB (Setback):</strong> <strong class="text-label">${fmt(sb, decs)} ${unit}</strong> <span class="dim">(${toAlt(sb)} ${altUnit})</span> · <strong>BD:</strong> <strong class="text-warn">${fmt(bd, decs)} ${unit}</strong></div>
                <div class="dim-small">Flat = (L₁ − SB) + (L₂ − SB) + BA = L₁ + L₂ − BD</div>
            </div>
        `;
    };

    const calcPatch = () => {
        const len = parseFloat(document.getElementById('sm-patch-len')?.value);
        const unit = document.getElementById('sm-patch-unit')?.value || 'mm';
        const dash = document.getElementById('sm-patch-dash')?.value || '-4';
        const out = document.getElementById('sm-patch-out');
        if (!out) return;

        const rv = RIVET_REF.find(x => x.dash === dash) || RIVET_REF[1];
        const dia = unit === 'in' ? rv.diaDec : rv.diaMm;
        const decs = unit === 'in' ? 3 : 1;

        if (!Number.isFinite(len) || len <= 0) {
            out.innerHTML = `<div class="readout-sub">${L('Inserisci lunghezza bordo valida.', 'Enter a valid edge length.', 'Introduce una longitud de borde válida.')}</div>`;
            return;
        }

        const edge2D = 2 * dia;
        const usable = len - 2 * edge2D;
        if (usable <= 0) {
            out.innerHTML = `<div class="readout-sub text-warn">${L('Bordo troppo corto per 2× Edge Distance (min', 'Edge too short for 2× Edge Distance (min', 'Borde demasiado corto para 2× Edge Distance (mín.')} ${fmt(2 * edge2D, decs)} ${unit}).</div>`;
            return;
        }

        // Choose optimal rivet count N targeting ~5D pitch within 4D–6D standard band
        const targetPitch = 5 * dia;
        let spaces = Math.max(1, Math.round(usable / targetPitch));
        let pitch = usable / spaces;
        if (pitch > 6 * dia) {
            spaces = Math.ceil(usable / (6 * dia));
            pitch = usable / spaces;
        } else if (pitch < 4 * dia && spaces > 1) {
            spaces = Math.max(1, Math.floor(usable / (4 * dia)));
            pitch = usable / spaces;
        }
        const rivets = spaces + 1;
        const pitchRatio = pitch / dia;
        const transPitch = pitch * 0.75;
        const inSpec = pitchRatio >= 4 && pitchRatio <= 6;

        out.innerHTML = `
            <div class="readout-sub tabular" style="line-height:1.55;">
                <div><strong>Edge 2D:</strong> <strong class="text-label">${fmt(edge2D, decs)} ${unit}</strong> · <strong>${L('Rivetti', 'Rivets', 'Remaches')}:</strong> <strong class="text-ok">${rivets}</strong> (${spaces} ${L('spazi', 'spaces', 'espacios')})</div>
                <div><strong>${L('Passo (Pitch)', 'Pitch', 'Paso')}:</strong> <strong class="${inSpec ? 'text-ok' : 'text-warn'}">${fmt(pitch, decs)} ${unit} (${fmt(pitchRatio, 1)}D)</strong> · <strong>${L('Tra file (75%)', 'Transverse (75%)', 'Entre filas (75%)')}:</strong> ${fmt(transPitch, decs)} ${unit}</div>
            </div>
        `;
    };

    ['sm-thick', 'sm-rad', 'sm-ang', 'sm-k', 'sm-unit'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', calcBA);
        document.getElementById(id)?.addEventListener('change', calcBA);
    });
    ['sm-patch-len', 'sm-patch-unit', 'sm-patch-dash'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', calcPatch);
        document.getElementById(id)?.addEventListener('change', calcPatch);
    });

    calcBA();
    calcPatch();
}

// ── 10. B2 Avionics: ARINC 429 Decoder, 3-Phase 400Hz AC, RF VSWR ──
function reverseByte8(b) {
    let r = 0;
    for (let i = 0; i < 8; i++) {
        r = (r << 1) | ((b >>> i) & 1);
    }
    return r & 0xFF;
}

function popcount32(n) {
    let x = n >>> 0;
    let c = 0;
    while (x) {
        x &= (x - 1);
        c++;
    }
    return c;
}

function bindAvionicsB2Events() {
    // 1. ARINC 429 32-bit Word Decoder
    const decodeA429 = () => {
        const raw = (document.getElementById('a429-hex')?.value || '').trim().replace(/^0x/i, '').replace(/[\s_-]/g, '');
        const out = document.getElementById('a429-out');
        if (!out) return;

        if (!/^[0-9a-fA-F]{1,8}$/.test(raw)) {
            out.className = 'readout-box crit';
            out.innerHTML = `<div class="readout-sub text-crit">${L('Inserisci una word esadecimale valida (1–8 cifre hex, es. E13880C1).', 'Enter a valid 32-bit hex word (1–8 hex digits, e.g. E13880C1).', 'Introduce una palabra hexadecimal válida (1–8 dígitos hex, ej. E13880C1).')}</div>`;
            return;
        }

        const w = parseInt(raw, 16) >>> 0;
        const parityBit = (w >>> 31) & 1;
        const ones = popcount32(w);
        const oddOK = (ones % 2) === 1;
        const ssm = (w >>> 29) & 0x3;
        const data19 = (w >>> 10) & 0x7FFFF;
        const sdi = (w >>> 8) & 0x3;
        const rawLblByte = w & 0xFF;
        const lblVal = state.arincBitOrder === 'bus' ? reverseByte8(rawLblByte) : rawLblByte;
        const lblOct = lblVal.toString(8).padStart(3, '0');
        const altLblOct = (state.arincBitOrder === 'bus' ? rawLblByte : reverseByte8(rawLblByte)).toString(8).padStart(3, '0');

        const known = ARINC429_LABELS[lblOct];
        const ssmBNR = ['Failure Warning (00)', 'No Computed Data (01)', 'Functional Test (10)', 'Normal Operation (11)'][ssm];
        const ssmBCD = ['Plus / North / East (00)', 'No Computed Data (01)', 'Functional Test (10)', 'Minus / South / West (11)'][ssm];
        const ssmBin = ssm.toString(2).padStart(2, '0');
        const sdiBin = sdi.toString(2).padStart(2, '0');
        const dataBin = data19.toString(2).padStart(19, '0');
        const lblBin = rawLblByte.toString(2).padStart(8, '0');

        // Signed 19-bit BNR two's complement
        const bnrSigned = (data19 & 0x40000) ? (data19 - 0x80000) : data19;
        // BCD 5 digits: bits 29..27 (3b) + four 4-bit nibbles
        const d5 = (data19 >>> 16) & 0x7;
        const d4 = (data19 >>> 12) & 0xF;
        const d3 = (data19 >>> 8) & 0xF;
        const d2 = (data19 >>> 4) & 0xF;
        const d1 = data19 & 0xF;
        const bcdValid = d4 <= 9 && d3 <= 9 && d2 <= 9 && d1 <= 9;
        const bcdStr = bcdValid ? `${d5}${d4}${d3}${d2}${d1}` : 'N/A (non-BCD)';

        out.className = oddOK ? 'readout-box ok' : 'readout-box';
        out.innerHTML = `
            <div class="a429-bits-strip tabular">
                <span class="a429-seg is-par" title="Bit 32 Parity">P:${parityBit}</span>
                <span class="a429-seg is-ssm" title="Bits 31-30 SSM">SSM:${ssmBin}</span>
                <span class="a429-seg is-data" title="Bits 29-11 Data (19b)">${dataBin}</span>
                <span class="a429-seg is-sdi" title="Bits 10-9 SDI">SDI:${sdiBin}</span>
                <span class="a429-seg is-lbl" title="Bits 8-1 Label">${lblBin}</span>
            </div>
            <div class="readout-sub tabular" style="margin-top:8px; line-height:1.55;">
                <div>
                    <strong>LABEL (Oct):</strong> <strong class="text-warn" style="font-size:14px;">${lblOct}</strong>
                    ${known ? `<span class="badge badge-ok">${esc(known.type)}</span> <strong>${esc(known.name)}</strong>` : `<span class="dim">(${L('alt', 'alt', 'alt')}: ${altLblOct})</span>`}
                </div>
                <div>
                    <strong>PARITY (Bit 32):</strong> <strong class="${oddOK ? 'text-ok' : 'text-crit'}">${parityBit} · ${oddOK ? L('ODD OK', 'ODD OK', 'IMPAR OK') : L('PARITY ERR (EVEN!)', 'PARITY ERR (EVEN!)', 'ERROR PARIDAD (PAR!)')}</strong> (${ones} ${L('bit a 1', 'set bits', 'bits en 1')})
                    · <strong>SDI:</strong> <code>${sdiBin}</code> (${sdi})
                </div>
                <div><strong>SSM:</strong> <code>${ssmBin}</code> · BNR: <strong>${ssmBNR}</strong> · BCD: <span class="dim">${ssmBCD}</span></div>
                <div><strong>DATA (19-bit):</strong> <code>0x${data19.toString(16).toUpperCase().padStart(5, '0')}</code> · BNR: <strong>${bnrSigned}</strong> · BCD: <strong>${bcdStr}</strong></div>
            </div>
        `;
    };

    document.getElementById('a429-hex')?.addEventListener('input', decodeA429);
    document.querySelectorAll('[data-a429-ord]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.arincBitOrder = btn.dataset.a429Ord;
            document.querySelectorAll('[data-a429-ord]').forEach(b => b.classList.toggle('active', b === btn));
            decodeA429();
        });
    });
    document.querySelectorAll('[data-a429-sample]').forEach(btn => {
        btn.addEventListener('click', () => {
            const el = document.getElementById('a429-hex');
            if (el) el.value = btn.dataset.a429Sample;
            state.arincBitOrder = 'bus';
            document.querySelectorAll('[data-a429-ord]').forEach(b => b.classList.toggle('active', b.dataset.a429Ord === 'bus'));
            decodeA429();
        });
    });

    // 2. 3-Phase 115/200V 400Hz AC Power
    const calcAC3 = () => {
        const vll = parseFloat(document.getElementById('ac3-vll')?.value);
        const amp = parseFloat(document.getElementById('ac3-amp')?.value);
        const pf = parseFloat(document.getElementById('ac3-pf')?.value);
        const out = document.getElementById('ac3-out');
        if (!out) return;

        if (!Number.isFinite(vll) || vll <= 0 || !Number.isFinite(amp) || amp < 0 || !Number.isFinite(pf) || pf <= 0 || pf > 1) {
            out.innerHTML = `<div class="readout-sub">${L('Inserisci V > 0, A ≥ 0 e cos φ tra 0.1 e 1.', 'Enter V > 0, A ≥ 0, and PF between 0.1 and 1.', 'Introduce V > 0, A ≥ 0 y cos φ entre 0.1 y 1.')}</div>`;
            return;
        }

        const sqrt3 = Math.sqrt(3);
        const vln = vll / sqrt3;
        const sKva = (sqrt3 * vll * amp) / 1000;
        const pKw = sKva * pf;
        const qKvar = sKva * Math.sqrt(Math.max(0, 1 - pf * pf));

        out.innerHTML = `
            <div class="readout-sub tabular" style="line-height:1.55;">
                <div><strong>${L('Apparente', 'Apparent', 'Aparente')} (S):</strong> <strong class="text-ok" style="font-size:13.5px;">${fmt(sKva, 2)} kVA</strong> · <strong>${L('Attiva', 'Real', 'Activa')} (P):</strong> <strong class="text-label">${fmt(pKw, 2)} kW</strong></div>
                <div><strong>${L('Reattiva', 'Reactive', 'Reactiva')} (Q):</strong> ${fmt(qKvar, 2)} kVAR · <strong>V<sub>L-N</sub>:</strong> ${fmt(vln, 1)} V</div>
            </div>
        `;
    };
    ['ac3-vll', 'ac3-amp', 'ac3-pf'].forEach(id => document.getElementById(id)?.addEventListener('input', calcAC3));

    // 3. RF / Coax VSWR <-> Return Loss
    const renderVSWR = (vswr) => {
        const out = document.getElementById('rf-vswr-out');
        if (!out) return;
        if (!Number.isFinite(vswr) || vswr < 1) {
            out.className = 'readout-box crit';
            out.innerHTML = `<div class="readout-sub text-crit">VSWR ≥ 1.00</div>`;
            return;
        }
        const gamma = (vswr - 1) / (vswr + 1);
        const rl = gamma > 0 ? -20 * Math.log10(gamma) : 99.9;
        const refPct = gamma * gamma * 100;
        const fwdPct = 100 - refPct;

        let badgeCls = 'text-ok';
        let badgeTxt = L('OTTIMO (≤ 1.5:1)', 'EXCELLENT (≤ 1.5:1)', 'EXCELENTE (≤ 1.5:1)');
        out.className = 'readout-box ok';
        if (vswr > 2.0) {
            out.className = 'readout-box crit';
            badgeCls = 'text-crit';
            badgeTxt = L('ALTO · VERIFICA COAX / ANTENNA (> 2.0:1)', 'HIGH · CHECK COAX / ANTENNA (> 2.0:1)', 'ALTO · REVISAR COAX / ANTENA (> 2.0:1)');
        } else if (vswr > 1.5) {
            out.className = 'readout-box';
            badgeCls = 'text-warn';
            badgeTxt = L('ACCETTABILE (1.5–2.0:1)', 'ACCEPTABLE (1.5–2.0:1)', 'ACEPTABLE (1.5–2.0:1)');
        }

        out.innerHTML = `
            <div class="readout-sub tabular" style="line-height:1.55;">
                <div><strong>VSWR ${fmt(vswr, 2)}:1</strong> · RL: <strong>${rl >= 99 ? '∞' : `${fmt(rl, 2)} dB`}</strong> · <strong class="${badgeCls}">${badgeTxt}</strong></div>
                <div>${L('Potenza trasmessa', 'Transmitted power', 'Potencia transmitida')}: <strong class="text-ok">${fmt(fwdPct, 1)}%</strong> · ${L('Riflessa', 'Reflected', 'Reflejada')}: <strong class="${refPct > 11 ? 'text-crit' : 'text-warn'}">${fmt(refPct, 1)}%</strong> (|Γ|=${fmt(gamma, 3)})</div>
            </div>
        `;
    };

    const vswrEl = document.getElementById('rf-vswr');
    const rlEl = document.getElementById('rf-rl');
    vswrEl?.addEventListener('input', () => {
        const v = parseFloat(vswrEl.value);
        if (Number.isFinite(v) && v >= 1) {
            const g = (v - 1) / (v + 1);
            if (rlEl) rlEl.value = g > 0 ? fmt(-20 * Math.log10(g), 2) : '60';
        }
        renderVSWR(v);
    });
    rlEl?.addEventListener('input', () => {
        const rl = parseFloat(rlEl.value);
        if (!Number.isFinite(rl) || rl <= 0) {
            renderVSWR(NaN);
            return;
        }
        const g = Math.pow(10, -rl / 20);
        const v = g < 0.9999 ? (1 + g) / (1 - g) : 999;
        if (vswrEl) vswrEl.value = fmt(v, 2);
        renderVSWR(v);
    });

    decodeA429();
    calcAC3();
    renderVSWR(parseFloat(vswrEl?.value) || 1.5);
}

// ── 11. Air Data / Altimetry, Speed / Mach & Maintenance Acronyms ──
function bindAirDataAndRefEvents() {
    // 1. Baro (hPa / inHg / mmHg)
    const updateBaro = (src) => {
        const val = parseFloat(document.querySelector(`[data-ad-baro="${src}"]`)?.value);
        if (!Number.isFinite(val)) return;
        let hpa = val;
        if (src === 'inhg') hpa = val * 33.8638866667;
        else if (src === 'mmhg') hpa = val * 1.3332236842;

        if (src !== 'hpa') document.getElementById('ad-hpa').value = fmt(hpa, 2);
        if (src !== 'inhg') document.getElementById('ad-inhg').value = fmt(hpa / 33.8638866667, 2);
        if (src !== 'mmhg') document.getElementById('ad-mmhg').value = fmt(hpa / 1.3332236842, 1);
    };
    document.querySelectorAll('[data-ad-baro]').forEach(el => {
        el.addEventListener('input', () => updateBaro(el.dataset.adBaro));
    });
    document.getElementById('ad-std-btn')?.addEventListener('click', () => {
        document.getElementById('ad-hpa').value = '1013.25';
        updateBaro('hpa');
    });

    // 2. Altitude (ft / m / FL)
    const updateAlt = (src) => {
        const val = parseFloat(document.querySelector(`[data-ad-alt="${src}"]`)?.value);
        if (!Number.isFinite(val)) return;
        let ft = val;
        if (src === 'm') ft = val / 0.3048;
        else if (src === 'fl') ft = val * 100;

        if (src !== 'ft') document.getElementById('ad-ft').value = fmt(ft, 0);
        if (src !== 'm') document.getElementById('ad-m').value = fmt(ft * 0.3048, 1);
        if (src !== 'fl') document.getElementById('ad-fl').value = fmt(ft / 100, 0);
    };
    document.querySelectorAll('[data-ad-alt]').forEach(el => {
        el.addEventListener('input', () => updateAlt(el.dataset.adAlt));
    });

    // 3. Speed & Mach (exact speed of sound a = 38.967854 * sqrt(T_K) kt)
    let lastSpdSrc = 'kt';
    const updateSpeed = (src) => {
        lastSpdSrc = src || lastSpdSrc;
        const oat = parseFloat(document.getElementById('ad-oat')?.value);
        const tK = (Number.isFinite(oat) ? oat : 15) + 273.15;
        const sosKt = tK > 0 ? 38.967854 * Math.sqrt(tK) : 661.47;
        const noteEl = document.getElementById('ad-sos-note');
        if (noteEl) {
            noteEl.textContent = `${L('Velocità del suono (a)', 'Speed of sound (a)', 'Velocidad del sonido (a)')}: ${fmt(sosKt, 1)} kt (${fmt(sosKt * 1.852, 0)} km/h) @ ${fmt(tK - 273.15, 0)} °C`;
        }

        const val = parseFloat(document.querySelector(`[data-ad-spd="${lastSpdSrc}"]`)?.value);
        if (!Number.isFinite(val)) return;
        let kt = val;
        if (lastSpdSrc === 'kmh') kt = val / 1.852;
        else if (lastSpdSrc === 'mach') kt = val * sosKt;

        if (lastSpdSrc !== 'kt') document.getElementById('ad-kt').value = fmt(kt, 1);
        if (lastSpdSrc !== 'kmh') document.getElementById('ad-kmh').value = fmt(kt * 1.852, 1);
        if (lastSpdSrc !== 'mach') document.getElementById('ad-mach').value = fmt(kt / sosKt, 3);
    };
    document.querySelectorAll('[data-ad-spd]').forEach(el => {
        el.addEventListener('input', () => updateSpeed(el.dataset.adSpd));
    });
    document.getElementById('ad-oat')?.addEventListener('input', () => updateSpeed(lastSpdSrc));

    // 4. Searchable Acronyms Glossary
    const renderAcronyms = () => {
        const tbody = document.getElementById('ad-acro-tbody');
        const cntEl = document.getElementById('ad-acro-count');
        if (!tbody) return;
        const q = (state.acronymQuery || '').trim().toLowerCase();
        const rows = q
            ? AVIATION_ACRONYMS.filter(a => `${a.code} ${a.full} ${a.cat}`.toLowerCase().includes(q))
            : AVIATION_ACRONYMS;
        if (cntEl) cntEl.textContent = `${rows.length}/${AVIATION_ACRONYMS.length} ${L('VOCI', 'ENTRIES', 'ENTRADAS')}`;
        if (rows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="3" class="dim" style="text-align:center; padding:14px;">${L('Nessun acronimo trovato.', 'No matching acronym.', 'Ningún acrónimo encontrado.')}</td></tr>`;
            return;
        }
        tbody.innerHTML = rows.map(a => `
            <tr>
                <td class="mono text-warn"><strong>${esc(a.code)}</strong></td>
                <td><span class="badge badge-dim">${esc(a.cat)}</span></td>
                <td>${esc(a.full)}</td>
            </tr>
        `).join('');
    };
    const acroInput = document.getElementById('ad-acro-search');
    if (acroInput) {
        acroInput.value = state.acronymQuery;
        acroInput.addEventListener('input', () => {
            state.acronymQuery = acroInput.value;
            renderAcronyms();
        });
    }

    updateBaro('hpa');
    updateAlt('ft');
    updateSpeed('kt');
    renderAcronyms();
}
