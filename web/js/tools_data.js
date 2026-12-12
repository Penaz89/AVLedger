// Verified aerospace reference datasets (FAA AC 43.13-1B, AS50881, MS/AN/NAS, M39029)

export const AN_BOLTS = [
    { dash: 'AN3',  size: '3/16"', mm: 4.76,  thread: '10-32',   wrench: '3/8"',            wrenchMm: '9.5',         drill: '#10 (0.1935")', tqInLb: '20–25',     tqNm: '2.3–2.8' },
    { dash: 'AN4',  size: '1/4"',  mm: 6.35,  thread: '1/4-28',  wrench: '7/16"',           wrenchMm: '11.1',        drill: 'F (0.2570")',   tqInLb: '50–70',     tqNm: '5.6–7.9' },
    { dash: 'AN5',  size: '5/16"', mm: 7.94,  thread: '5/16-24', wrench: '1/2"',            wrenchMm: '12.7',        drill: 'O (0.3160")',   tqInLb: '100–140',   tqNm: '11.3–15.8' },
    { dash: 'AN6',  size: '3/8"',  mm: 9.53,  thread: '3/8-24',  wrench: '9/16"',           wrenchMm: '14.3',        drill: 'W (0.3860")',   tqInLb: '160–190',   tqNm: '18.1–21.5' },
    { dash: 'AN7',  size: '7/16"', mm: 11.11, thread: '7/16-20', wrench: '5/8" / 11/16"',   wrenchMm: '15.9 / 17.5', drill: '29/64"',        tqInLb: '450–500',   tqNm: '50.8–56.5' },
    { dash: 'AN8',  size: '1/2"',  mm: 12.70, thread: '1/2-20',  wrench: '3/4"',            wrenchMm: '19.1',        drill: '33/64"',        tqInLb: '480–690',   tqNm: '54.2–78.0' },
    { dash: 'AN9',  size: '9/16"', mm: 14.29, thread: '9/16-18', wrench: '7/8"',            wrenchMm: '22.2',        drill: '37/64"',        tqInLb: '800–1000',  tqNm: '90.4–113' },
    { dash: 'AN10', size: '5/8"',  mm: 15.88, thread: '5/8-18',  wrench: '15/16"',          wrenchMm: '23.8',        drill: '41/64"',        tqInLb: '1100–1300', tqNm: '124–147' },
    { dash: 'AN12', size: '3/4"',  mm: 19.05, thread: '3/4-16',  wrench: '1-1/16" / 1-1/8"', wrenchMm: '27.0 / 28.6', drill: '49/64"',       tqInLb: '2300–2500', tqNm: '260–282' },
];

export const RIVET_REF = [
    { dash: '-3', diaIn: '3/32"', diaDec: 0.09375, diaMm: 2.38, drill: '#40 (0.0980")', shopDia: '0.141" (3.6mm)', shopH: '0.047" (1.2mm)', edge2D: '0.188" (4.8mm)' },
    { dash: '-4', diaIn: '1/8"',  diaDec: 0.125,   diaMm: 3.18, drill: '#30 (0.1285")', shopDia: '0.188" (4.8mm)', shopH: '0.063" (1.6mm)', edge2D: '0.250" (6.4mm)' },
    { dash: '-5', diaIn: '5/32"', diaDec: 0.15625, diaMm: 3.97, drill: '#21 (0.1590")', shopDia: '0.234" (6.0mm)', shopH: '0.078" (2.0mm)', edge2D: '0.313" (7.9mm)' },
    { dash: '-6', diaIn: '3/16"', diaDec: 0.1875,  diaMm: 4.76, drill: '#11 (0.1910")', shopDia: '0.281" (7.1mm)', shopH: '0.094" (2.4mm)', edge2D: '0.375" (9.5mm)' },
    { dash: '-8', diaIn: '1/4"',  diaDec: 0.250,   diaMm: 6.35, drill: 'F (0.2570")',   shopDia: '0.375" (9.5mm)', shopH: '0.125" (3.2mm)', edge2D: '0.500" (12.7mm)' },
];

// Standard aviation drill sizes: Number (#60-#1), Letter (A-Z), Fractional (1/16" - 1/2")
const NUMBER_DRILLS = [
    ['#60', 0.0400], ['#59', 0.0410], ['#58', 0.0420], ['#57', 0.0430], ['#56', 0.0465],
    ['#55', 0.0520], ['#54', 0.0550], ['#53', 0.0595], ['#52', 0.0635], ['#51', 0.0670],
    ['#50', 0.0700, '3/32" pilot'], ['#49', 0.0730], ['#48', 0.0760], ['#47', 0.0785], ['#46', 0.0810],
    ['#45', 0.0820], ['#44', 0.0860], ['#43', 0.0890, '4-40 tap'], ['#42', 0.0935], ['#41', 0.0960],
    ['#40', 0.0980, '-3 Rivet (3/32")', true], ['#39', 0.0995], ['#38', 0.1015], ['#37', 0.1040], ['#36', 0.1065, '6-32 tap'],
    ['#35', 0.1100], ['#34', 0.1110], ['#33', 0.1130], ['#32', 0.1160], ['#31', 0.1200],
    ['#30', 0.1285, '-4 Rivet (1/8")', true], ['#29', 0.1360, '8-32 tap', true], ['#28', 0.1405, '#6 clear'], ['#27', 0.1440], ['#26', 0.1470],
    ['#25', 0.1495, '10-24 tap'], ['#24', 0.1520], ['#23', 0.1540], ['#22', 0.1570], ['#21', 0.1590, '-5 Rivet / 10-32 tap', true],
    ['#20', 0.1610, '5/32" Hi-Lok'], ['#19', 0.1660, '#8 clear'], ['#18', 0.1695], ['#17', 0.1730], ['#16', 0.1770],
    ['#15', 0.1800], ['#14', 0.1820], ['#13', 0.1850], ['#12', 0.1890, '-6 Hi-Lok'], ['#11', 0.1910, '-6 Rivet (3/16")', true],
    ['#10', 0.1935, 'AN3 (#10) clear', true], ['#9', 0.1960], ['#8', 0.1990], ['#7', 0.2010, '1/4-20 tap'], ['#6', 0.2040],
    ['#5', 0.2055], ['#4', 0.2090], ['#3', 0.2130, '1/4-28 tap', true], ['#2', 0.2210], ['#1', 0.2280],
];

const LETTER_DRILLS = [
    ['A', 0.2340], ['B', 0.2380], ['C', 0.2420], ['D', 0.2460], ['E', 0.2500, '1/4" exact', true],
    ['F', 0.2570, 'AN4 / -8 Rivet', true], ['G', 0.2610], ['H', 0.2660], ['I', 0.2720, '5/16-24 tap', true], ['J', 0.2770],
    ['K', 0.2810], ['L', 0.2900], ['M', 0.2950], ['N', 0.3020], ['O', 0.3160, 'AN5 clear', true],
    ['P', 0.3230], ['Q', 0.3320, '3/8-24 tap', true], ['R', 0.3390], ['S', 0.3480], ['T', 0.3580],
    ['U', 0.3680], ['V', 0.3770], ['W', 0.3860, 'AN6 clear', true], ['X', 0.3970], ['Y', 0.4040], ['Z', 0.4130],
];

const FRACTION_DRILLS = [
    ['1/16"', 1 / 16, '', true], ['3/32"', 3 / 32, '-3 nominal', true], ['1/8"', 1 / 8, '-4 nominal', true],
    ['5/32"', 5 / 32, '-5 nominal', true], ['3/16"', 3 / 16, 'AN3 / -6 nominal', true], ['7/32"', 7 / 32, ''],
    ['1/4"', 1 / 4, 'AN4 / -8 nominal', true], ['9/32"', 9 / 32, ''], ['5/16"', 5 / 16, 'AN5 nominal', true],
    ['11/32"', 11 / 32, ''], ['3/8"', 3 / 8, 'AN6 nominal', true], ['13/32"', 13 / 32, ''],
    ['7/16"', 7 / 16, 'AN7 nominal', true], ['15/32"', 15 / 32, ''], ['1/2"', 1 / 2, 'AN8 nominal', true],
];

export const ALL_DRILLS = [
    ...NUMBER_DRILLS.map(([name, dec, note = '', common = false]) => ({ name, kind: 'NUM', dec, mm: dec * 25.4, note, common })),
    ...LETTER_DRILLS.map(([name, dec, note = '', common = false]) => ({ name, kind: 'LET', dec, mm: dec * 25.4, note, common })),
    ...FRACTION_DRILLS.map(([name, dec, note = '', common = false]) => ({ name, kind: 'FRAC', dec, mm: dec * 25.4, note, common })),
].sort((a, b) => a.dec - b.dec);

// Standard aircraft copper wire (AS22759 / AS50881 / AC 43.13-1B bundle rating, 20°C nominal DC resistance)
export const AWG_TABLE = [
    { awg: '24', areaMm2: 0.205, diaMm: 0.51, resOhmKm: 84.2,  maxAmp: 3.5,  crimp: '22D',         crimpColor: '#38D94A' },
    { awg: '22', areaMm2: 0.326, diaMm: 0.64, resOhmKm: 52.7,  maxAmp: 5.0,  crimp: 'Red',         crimpColor: '#FF4D3D' },
    { awg: '20', areaMm2: 0.518, diaMm: 0.81, resOhmKm: 33.3,  maxAmp: 7.5,  crimp: 'Red',         crimpColor: '#FF4D3D' },
    { awg: '18', areaMm2: 0.823, diaMm: 1.02, resOhmKm: 21.0,  maxAmp: 10.0, crimp: 'Red',         crimpColor: '#FF4D3D' },
    { awg: '16', areaMm2: 1.31,  diaMm: 1.29, resOhmKm: 13.2,  maxAmp: 13.0, crimp: 'Red / Blue',  crimpColor: '#38C5DC' },
    { awg: '14', areaMm2: 2.08,  diaMm: 1.63, resOhmKm: 8.29,  maxAmp: 17.0, crimp: 'Blue',        crimpColor: '#38C5DC' },
    { awg: '12', areaMm2: 3.31,  diaMm: 2.05, resOhmKm: 5.21,  maxAmp: 23.0, crimp: 'Yellow',      crimpColor: '#FFA51F' },
    { awg: '10', areaMm2: 5.26,  diaMm: 2.59, resOhmKm: 3.28,  maxAmp: 33.0, crimp: 'Yellow',      crimpColor: '#FFA51F' },
    { awg: '8',  areaMm2: 8.37,  diaMm: 3.26, resOhmKm: 2.06,  maxAmp: 46.0, crimp: 'Red (HD)',    crimpColor: '#FF4D3D' },
    { awg: '6',  areaMm2: 13.3,  diaMm: 4.11, resOhmKm: 1.30,  maxAmp: 60.0, crimp: 'Blue (HD)',   crimpColor: '#38C5DC' },
    { awg: '4',  areaMm2: 21.2,  diaMm: 5.19, resOhmKm: 0.815, maxAmp: 80.0, crimp: 'Yellow (HD)', crimpColor: '#FFA51F' },
    { awg: '2',  areaMm2: 33.6,  diaMm: 6.54, resOhmKm: 0.513, maxAmp: 100,  crimp: 'Red (HD)',    crimpColor: '#FF4D3D' },
    { awg: '0',  areaMm2: 53.5,  diaMm: 8.25, resOhmKm: 0.323, maxAmp: 150,  crimp: 'Yellow (HD)', crimpColor: '#FFA51F' },
    { awg: '00', areaMm2: 67.4,  diaMm: 9.27, resOhmKm: 0.256, maxAmp: 175,  crimp: 'HD Lug',      crimpColor: '#9AAAB3' },
];

export const M39029_CONTACTS = [
    { size: '22D', awg: '22–28 AWG', tool: 'M81969/14-01',          insColor: '#38D94A', extColor: '#E8EEF2', labelIT: 'Verde / Bianco',  labelEN: 'Green / White',  labelES: 'Verde / Blanco',    crimpTool: 'M22520/2-01' },
    { size: '20',  awg: '20–24 AWG', tool: 'M81969/14-11 (/14-10)', insColor: '#FF4D3D', extColor: '#E8EEF2', labelIT: 'Rosso / Bianco',  labelEN: 'Red / White',    labelES: 'Rojo / Blanco',     crimpTool: 'M22520/1-01 · /2-01' },
    { size: '16',  awg: '16–20 AWG', tool: 'M81969/14-03',          insColor: '#38C5DC', extColor: '#E8EEF2', labelIT: 'Blu / Bianco',    labelEN: 'Blue / White',   labelES: 'Azul / Blanco',     crimpTool: 'M22520/1-01' },
    { size: '12',  awg: '12–14 AWG', tool: 'M81969/14-04',          insColor: '#FFA51F', extColor: '#E8EEF2', labelIT: 'Giallo / Bianco', labelEN: 'Yellow / White', labelES: 'Amarillo / Blanco', crimpTool: 'M22520/1-01' },
];

export const PIDG_TERMINALS = [
    { name: 'RED',    awg: '22–16 AWG', mm2: '0.3–1.5 mm²',  color: '#FF4D3D' },
    { name: 'BLUE',   awg: '16–14 AWG', mm2: '1.5–2.5 mm²',  color: '#38C5DC' },
    { name: 'YELLOW', awg: '12–10 AWG', mm2: '3.0–6.0 mm²',  color: '#FFA51F' },
];
