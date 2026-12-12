import { esc, toast } from '../api.js';
import { L } from '../i18n.js';
import { AN_BOLTS, RIVET_REF, ALL_DRILLS, AWG_TABLE, M39029_CONTACTS, PIDG_TERMINALS } from '../tools_data.js';

const M39029_LABEL_ES = {
    '22D': 'Verde / Blanco',
    '20': 'Rojo / Blanco',
    '16': 'Azul / Blanco',
    '12': 'Amarillo / Blanco',
};

const state = {
    activeTab: 'torque', // 'torque' | 'conv' | 'tires' | 'hardware' | 'avionics'
    fuelDensity: 0.80,
    drillFilter: 'COMMON', // 'COMMON' | 'NUM' | 'LET' | 'FRAC' | 'ALL'
    drillQuery: '',
    boltQuery: '',
    ohmHistory: ['v', 'i'],
    wireReturn: '2wire', // '2wire' | 'ground'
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
    { frac: '3/32"', dec: 3 / 32, dash: '' },
    { frac: '1/8"', dec: 1 / 8, dash: '-2' },
    { frac: '5/32"', dec: 5 / 32, dash: '' },
    { frac: '3/16"', dec: 3 / 16, dash: '-3 (AN3)' },
    { frac: '7/32"', dec: 7 / 32, dash: '' },
    { frac: '1/4"', dec: 1 / 4, dash: '-4 (AN4)' },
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

export function destroyTools() {}

export function renderTools(root, _ctx, params = {}) {
    destroyTools();
    if (params && ['torque', 'conv', 'tires', 'hardware', 'avionics'].includes(params.tab)) {
        state.activeTab = params.tab;
    }

    root.innerHTML = `
        <div class="header-bar">
            <div>
                <div class="header-title">UTILITIES</div>
                <div class="header-sub">${L('CALCOLATORI DA RAMPA AME · TORQUE · CONVERTER · N₂ · HARDWARE · AVIONICS', 'AME FIELD CALCULATORS · TORQUE · CONVERTERS · N₂ · HARDWARE · AVIONICS', 'CALCULADORAS DE LÍNEA TMA/AME · TORQUE · CONVERSORES · N₂ · HARDWARE · AVIONICS')}</div>
            </div>
        </div>

        <div class="subtabs-bar" role="tablist">
            <button type="button" class="subtab-btn" data-tool-tab="torque"><span>⚙ TORQUE &amp; CROWFOOT</span></button>
            <button type="button" class="subtab-btn" data-tool-tab="conv"><span>⇄ CONVERTER</span></button>
            <button type="button" class="subtab-btn" data-tool-tab="tires"><span>◎ TIRES / N₂</span></button>
            <button type="button" class="subtab-btn" data-tool-tab="hardware"><span>🔩 HARDWARE &amp; DRILL</span></button>
            <button type="button" class="subtab-btn" data-tool-tab="avionics"><span>⚡ AVIONICS / ELEC</span></button>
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

                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="tq-ta">${L('COPPIA AMM (Ta)', 'AMM TORQUE (Ta)', 'PAR DE APRIETE AMM (Ta)')}</label>
                            <input type="number" id="tq-ta" class="field-input" step="any" min="0" value="100">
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
                            <label class="field-label" for="tq-l">${L('CHIAVE (L)', 'WRENCH (L)', 'LLAVE (L)')}</label>
                            <input type="number" id="tq-l" class="field-input" step="any" min="0.1" value="300">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="tq-e">${L('PROLUNGA (E)', 'EXTENSION (E)', 'EXTENSIÓN (E)')}</label>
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
                        <div class="form-grid-3">
                            <div class="field-group">
                                <label class="field-label" for="tr-min">MIN</label>
                                <input type="number" id="tr-min" class="field-input" step="any" value="100">
                            </div>
                            <div class="field-group">
                                <label class="field-label" for="tr-max">MAX</label>
                                <input type="number" id="tr-max" class="field-input" step="any" value="120">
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
                                    <th>DASH / AN</th>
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

                <div class="readout-box ok" id="n2-result-box">
                    <div class="readout-label">${L('PRESSIONE COMPENSATA ATTESA (P₂)', 'EXPECTED COMPENSATED PRESSURE (P₂)', 'PRESIÓN COMPENSADA ESPERADA (P₂)')}</div>
                    <div class="readout-big" id="n2-p2-val" style="color:var(--ok);">—</div>
                    <div class="readout-sub" id="n2-p2-sub">—</div>
                </div>

                <div class="disclaimer-note">
                    ${L(
                        "Calcolo basato su P₂_abs = P₁_abs · (T₂_K / T₁_K) con P_atm = 14.7 PSI (1.013 bar). Per pneumatici caldi post-atterraggio o ammortizzatori, fare sempre riferimento alle curve e tolleranze specifiche dell'AMM (ATA 12 / ATA 32).",
                        "Calculated via P₂_abs = P₁_abs · (T₂_K / T₁_K) using P_atm = 14.7 PSI (1.013 bar). For hot post-landing tires or shock struts, always consult the aircraft AMM charts and limits (ATA 12 / ATA 32).",
                        "Calculado mediante P₂_abs = P₁_abs · (T₂_K / T₁_K) usando P_atm = 14.7 PSI (1.013 bar). Para neumáticos calientes tras el aterrizaje o amortiguadores oleoneumáticos, consulta siempre las tablas y límites del AMM (ATA 12 / ATA 32)."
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
                                        <th>${L('CHIAVE', 'SOCKET', 'VASO')}</th>
                                        <th>DRILL</th>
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
                                    <option value="${w.awg}" ${w.awg === '18' ? 'selected' : ''}>AWG ${w.awg} (${w.areaMm2} mm² · max ${w.maxAmp}A)</option>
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
                            'Limiti tipici AS50881 servizio continuo: ≤ 1.0V (3.5%) su 28V DC · ≤ 4.0V (3.5%) su 115V AC. Calcolo su rame stagnato a 20°C — verificare sempre SWPM / WDM.',
                            'Typical AS50881 continuous-duty limits: ≤ 1.0V (3.5%) on 28V DC · ≤ 4.0V (3.5%) on 115V AC. Based on 20°C copper — always verify against SWPM / WDM.',
                            'Límites típicos AS50881 en servicio continuo: ≤ 1.0V (3.5%) en 28V DC · ≤ 4.0V (3.5%) en 115V AC. Basado en cobre a 20°C — verificar siempre en SWPM / WDM.'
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
                            <button type="button" class="toggle-btn" data-ohm-v="200">200V 3Φ</button>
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
                            ${L('Modifica 2 campi qualsiasi: gli altri 2 vengono calcolati automaticamente.', 'Edit any 2 fields: the remaining 2 are calculated automatically.', 'Modifica 2 campos cualesquiera: los otros 2 se calculan automáticamente.')}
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
                                        <th>TOOL</th>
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
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        </div>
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
                                <th>MAX A (FREE AIR)</th>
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
    `;

    bindTabEvents(root);
    bindTorqueEvents();
    bindConverterEvents();
    bindN2Events();
    bindHardwareEvents();
    bindAvionicsEvents();

    applyActiveTab();
}

function applyActiveTab() {
    document.querySelectorAll('[data-tool-tab]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.toolTab === state.activeTab);
    });
    ['torque', 'conv', 'tires', 'hardware', 'avionics'].forEach(id => {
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

        const tw = (ta * l) / denom;
        const ratio = l / denom;
        const twNm = tw * TORQUE_TO_NM[unitKey];
        const uncorrectedActual = ta * (denom / l);

        box.className = 'readout-box';
        valEl.style.color = 'var(--warn)';
        valEl.textContent = `${fmt(tw, 2)} ${uLbl}`;
        valEl.dataset.copyVal = `${fmt(tw, 2)} ${uLbl}`;

        const altUnit = unitKey === 'nm'
            ? `${fmt(twNm / TORQUE_TO_NM.lbfin, 1)} lbf·in · ${fmt(twNm / TORQUE_TO_NM.danm, 2)} daN·m`
            : `${fmt(twNm, 2)} N·m · ${fmt(twNm / TORQUE_TO_NM.danm, 2)} daN·m`;

        subEl.innerHTML = `
            <div>${L('Fattore correzione', 'Correction factor', 'Factor de corrección')}: <strong class="text-label">×${ratio.toFixed(4)}</strong> · Equiv: ${altUnit}</div>
            <div>${L(
                `Senza correzione (impostando ${fmt(ta, 1)} ${uLbl}) applicheresti <strong class="${Math.abs(uncorrectedActual - ta) / ta > 0.05 ? 'text-warn' : 'text-ok'}">${fmt(uncorrectedActual, 2)} ${uLbl}</strong> sul dado.`,
                `Without correction (setting ${fmt(ta, 1)} ${uLbl}) you would apply <strong class="${Math.abs(uncorrectedActual - ta) / ta > 0.05 ? 'text-warn' : 'text-ok'}">${fmt(uncorrectedActual, 2)} ${uLbl}</strong> at the fastener.`,
                `Sin corrección (ajustando ${fmt(ta, 1)} ${uLbl}) aplicarías <strong class="${Math.abs(uncorrectedActual - ta) / ta > 0.05 ? 'text-warn' : 'text-ok'}">${fmt(uncorrectedActual, 2)} ${uLbl}</strong> en el perno / tuerca.`
            )}</div>
        `;
    };

    ['tq-ta', 'tq-l', 'tq-e', 'tq-angle'].forEach(id => {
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

    // AMM Min-Max Range helper
    const calcRange = () => {
        const mn = parseFloat(document.getElementById('tr-min').value);
        const mx = parseFloat(document.getElementById('tr-max').value);
        const u = document.getElementById('tr-unit').value;
        const out = document.getElementById('tr-result');
        if (!Number.isFinite(mn) || !Number.isFinite(mx)) {
            out.innerHTML = `<div class="readout-sub">${L('Inserisci Min e Max AMM.', 'Enter AMM Min and Max values.', 'Introduce los valores Mín y Máx del AMM.')}</div>`;
            return;
        }
        const mid = (mn + mx) / 2;
        const minNm = mn * TORQUE_TO_NM[u];
        const midNm = mid * TORQUE_TO_NM[u];
        const maxNm = mx * TORQUE_TO_NM[u];
        const midLbl = L('medio', 'mid', 'medio');
        out.innerHTML = `
            <div class="readout-label">${L('TARGET MEDIO & EQUIVALENTI', 'MID TARGET & EQUIVALENTS', 'OBJETIVO MEDIO Y EQUIVALENTES')}</div>
            <div style="font-family:var(--mono); font-size:13px; margin-top:6px; line-height:1.7;" class="tabular">
                <div><span class="dim">N·m:</span> <strong class="text-label">${fmt(minNm, 2)} – ${fmt(maxNm, 2)}</strong> (${midLbl} <strong class="text-warn">${fmt(midNm, 2)} N·m</strong>)</div>
                <div><span class="dim">daN·m:</span> <strong>${fmt(minNm / 10, 2)} – ${fmt(maxNm / 10, 2)}</strong> (${midLbl} <strong>${fmt(midNm / 10, 2)} daN·m</strong>)</div>
                <div><span class="dim">lbf·in:</span> <strong>${fmt(minNm / TORQUE_TO_NM.lbfin, 1)} – ${fmt(maxNm / TORQUE_TO_NM.lbfin, 1)}</strong> (${midLbl} <strong>${fmt(midNm / TORQUE_TO_NM.lbfin, 1)} lbf·in</strong>)</div>
                <div><span class="dim">lbf·ft:</span> <strong>${fmt(minNm / TORQUE_TO_NM.lbfft, 2)} – ${fmt(maxNm / TORQUE_TO_NM.lbfft, 2)}</strong> (${midLbl} <strong>${fmt(midNm / TORQUE_TO_NM.lbfft, 2)} lbf·ft</strong>)</div>
            </div>
        `;
    };
    ['tr-min', 'tr-max'].forEach(id => document.getElementById(id).addEventListener('input', calcRange));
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
            <rect x="26" y="${yBase - 7}" width="44" height="14" rx="2" fill="#1E2C34" stroke="#38C5DC" stroke-width="1.5"/>
            <line x1="70" y1="${yBase}" x2="${xDrive}" y2="${yBase}" stroke="#DCE7EC" stroke-width="4"/>
            <circle cx="${xDrive}" cy="${yBase}" r="7" fill="#0E1519" stroke="#38C5DC" stroke-width="2"/>
            ${e > 0 ? `
                <line x1="${xDrive}" y1="${yBase}" x2="${xBolt.toFixed(1)}" y2="${yBolt.toFixed(1)}" stroke="#FFA51F" stroke-width="3.5" stroke-dasharray="5 2"/>
                <circle cx="${xBolt.toFixed(1)}" cy="${yBolt.toFixed(1)}" r="6" fill="#FFA51F"/>
                <text x="${((xDrive + xBolt) / 2).toFixed(1)}" y="${((yBase + yBolt) / 2 - 10).toFixed(1)}" text-anchor="middle" fill="#FFA51F" font-family="monospace" font-size="10">E=${fmt(e, 1)}${esc(unit)}</text>
            ` : ''}
            <line x1="${xHandle}" y1="${yBase + 22}" x2="${xDrive}" y2="${yBase + 22}" stroke="#6F868F" stroke-width="1"/>
            <line x1="${xHandle}" y1="${yBase + 17}" x2="${xHandle}" y2="${yBase + 27}" stroke="#6F868F" stroke-width="1"/>
            <line x1="${xDrive}" y1="${yBase + 17}" x2="${xDrive}" y2="${yBase + 27}" stroke="#6F868F" stroke-width="1"/>
            <text x="${(xHandle + xDrive) / 2}" y="${yBase + 35}" text-anchor="middle" fill="#38C5DC" font-family="monospace" font-size="10.5">L = ${fmt(l, 1)} ${esc(unit)}   (θ = ${fmt(angleDeg, 0)}°)</text>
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
}

// ── 4. Nitrogen / Tire Pressure Temperature Compensation ──
function bindN2Events() {
    const calcN2 = () => {
        const p1 = parseFloat(document.getElementById('n2-p1').value);
        const t1 = parseFloat(document.getElementById('n2-t1').value);
        const t2 = parseFloat(document.getElementById('n2-t2').value);
        const unit = document.getElementById('n2-unit').value;
        const valEl = document.getElementById('n2-p2-val');
        const subEl = document.getElementById('n2-p2-sub');

        if (!Number.isFinite(p1) || !Number.isFinite(t1) || !Number.isFinite(t2)) {
            valEl.textContent = '—';
            return;
        }

        const pAtm = unit === 'bar' ? 1.01325 : 14.6959;
        const p2 = (p1 + pAtm) * ((t2 + 273.15) / (t1 + 273.15)) - pAtm;
        const delta = p2 - p1;
        const sign = delta >= 0 ? '+' : '';
        const equiv = unit === 'psi'
            ? `${fmt(p2 / 14.503773773, 2)} bar`
            : `${fmt(p2 * 14.503773773, 1)} PSI`;
        const uLbl = unit === 'bar' ? 'bar' : 'PSI';

        valEl.textContent = `${fmt(p2, unit === 'bar' ? 2 : 1)} ${uLbl}`;
        subEl.innerHTML = `
            <div>${L('Variazione ΔP', 'Delta ΔP', 'Variación ΔP')}: <strong class="${delta >= 0 ? 'text-warn' : 'text-label'}">${sign}${fmt(delta, unit === 'bar' ? 2 : 1)} ${uLbl}</strong> · Equiv: <strong>${equiv}</strong></div>
            <div>${L('Fascia ±5% di riferimento', 'Reference ±5% band', 'Banda de referencia ±5%')}: ${fmt(p2 * 0.95, 1)} – ${fmt(p2 * 1.05, 1)} ${uLbl}</div>
        `;
    };

    ['n2-p1', 'n2-t1', 'n2-t2'].forEach(id => document.getElementById(id).addEventListener('input', calcN2));
    document.getElementById('n2-unit').addEventListener('change', calcN2);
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
                <div><strong>${L('Hi-Lok / Bolt Grip', 'Hi-Lok / Bolt Grip', 'Grip Hi-Lok / Perno')}:</strong> <span class="text-label">-${hiLokGrip}</span> (${hiLokGrip}/16" = ${fmt(hiLokGrip / 16, 4)}" · ${fmt((hiLokGrip / 16) * 25.4, 2)} mm)</div>
                <div><strong>${L('Rivetto solido', 'Solid Rivet', 'Remache sólido')} (${riv.dash}):</strong> <span class="text-ok">${riv.dash}-${rivetLenDash}</span> (${L('totale', 'total', 'total')} ≈ ${fmt(rivetTotalIn, 3)}" · ${fmt(rivetTotalIn * 25.4, 1)} mm · ${L('punta', 'drill', 'broca')} ${riv.drill})</div>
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
            <div>AWG ${wire.awg} (${wire.areaMm2} mm² · max ${wire.maxAmp}A) · ${L('Consigliato min.', 'Recommended min.', 'Mín. recomendado')}: <strong class="text-label">${recWire ? `AWG ${recWire.awg}` : '> AWG 00'}</strong></div>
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
