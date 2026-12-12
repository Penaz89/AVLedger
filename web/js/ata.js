// Standard EASA / ATA 100 Chapter Directory
export const ATA_CHAPTERS = [
    { code: '05', title: 'Time Limits / Maintenance Checks', group: 'AIRCRAFT GENERAL' },
    { code: '06', title: 'Dimensions and Areas', group: 'AIRCRAFT GENERAL' },
    { code: '07', title: 'Lifting and Shoring', group: 'AIRCRAFT GENERAL' },
    { code: '08', title: 'Leveling and Weighing', group: 'AIRCRAFT GENERAL' },
    { code: '09', title: 'Towing and Taxiing', group: 'AIRCRAFT GENERAL' },
    { code: '10', title: 'Parking, Mooring, Storage & RTS', group: 'AIRCRAFT GENERAL' },
    { code: '11', title: 'Placards and Markings', group: 'AIRCRAFT GENERAL' },
    { code: '12', title: 'Servicing', group: 'AIRCRAFT GENERAL' },
    { code: '20', title: 'Standard Practices — Airframe', group: 'AIRCRAFT GENERAL' },

    { code: '21', title: 'Air Conditioning & Pressurization', group: 'AIRFRAME SYSTEMS' },
    { code: '22', title: 'Auto Flight', group: 'AIRFRAME SYSTEMS' },
    { code: '23', title: 'Communications', group: 'AIRFRAME SYSTEMS' },
    { code: '24', title: 'Electrical Power', group: 'AIRFRAME SYSTEMS' },
    { code: '25', title: 'Equipment / Furnishings', group: 'AIRFRAME SYSTEMS' },
    { code: '26', title: 'Fire Protection', group: 'AIRFRAME SYSTEMS' },
    { code: '27', title: 'Flight Controls', group: 'AIRFRAME SYSTEMS' },
    { code: '28', title: 'Fuel', group: 'AIRFRAME SYSTEMS' },
    { code: '29', title: 'Hydraulic Power', group: 'AIRFRAME SYSTEMS' },
    { code: '30', title: 'Ice and Rain Protection', group: 'AIRFRAME SYSTEMS' },
    { code: '31', title: 'Indicating / Recording Systems', group: 'AIRFRAME SYSTEMS' },
    { code: '32', title: 'Landing Gear', group: 'AIRFRAME SYSTEMS' },
    { code: '33', title: 'Lights', group: 'AIRFRAME SYSTEMS' },
    { code: '34', title: 'Navigation', group: 'AIRFRAME SYSTEMS' },
    { code: '35', title: 'Oxygen', group: 'AIRFRAME SYSTEMS' },
    { code: '36', title: 'Pneumatic', group: 'AIRFRAME SYSTEMS' },
    { code: '38', title: 'Water / Waste', group: 'AIRFRAME SYSTEMS' },
    { code: '45', title: 'Central Maintenance System (CMS)', group: 'AIRFRAME SYSTEMS' },
    { code: '46', title: 'Information Systems', group: 'AIRFRAME SYSTEMS' },
    { code: '47', title: 'Inert Gas System', group: 'AIRFRAME SYSTEMS' },
    { code: '49', title: 'Airborne Auxiliary Power (APU)', group: 'AIRFRAME SYSTEMS' },

    { code: '51', title: 'Standard Practices & Structures', group: 'STRUCTURES' },
    { code: '52', title: 'Doors', group: 'STRUCTURES' },
    { code: '53', title: 'Fuselage', group: 'STRUCTURES' },
    { code: '54', title: 'Nacelles / Pylons', group: 'STRUCTURES' },
    { code: '55', title: 'Stabilizers', group: 'STRUCTURES' },
    { code: '56', title: 'Windows', group: 'STRUCTURES' },
    { code: '57', title: 'Wings', group: 'STRUCTURES' },

    { code: '70', title: 'Standard Practices — Engine', group: 'POWERPLANT' },
    { code: '71', title: 'Power Plant', group: 'POWERPLANT' },
    { code: '72', title: 'Engine (Turbine / Fan)', group: 'POWERPLANT' },
    { code: '73', title: 'Engine Fuel and Control', group: 'POWERPLANT' },
    { code: '74', title: 'Ignition', group: 'POWERPLANT' },
    { code: '75', title: 'Air (Engine Bleed / Cooling)', group: 'POWERPLANT' },
    { code: '76', title: 'Engine Controls', group: 'POWERPLANT' },
    { code: '77', title: 'Engine Indicating', group: 'POWERPLANT' },
    { code: '78', title: 'Exhaust / Thrust Reverser', group: 'POWERPLANT' },
    { code: '79', title: 'Oil', group: 'POWERPLANT' },
    { code: '80', title: 'Starting', group: 'POWERPLANT' },
];

export const EASA_CATEGORIES = ['Mech', 'A', 'A1', 'B1.1', 'B1.2', 'B1.3', 'B1.4', 'B2', 'B2L', 'B3', 'C'];
export const JOB_TYPES = ['Line', 'Base', 'Workshop', 'Hangar', 'AOG', 'Shop'];
export const TASK_TYPES = ['INS', 'FOT', 'SGH', 'R/I', 'MEL', 'TS', 'MOD', 'REP'];
export const PRIVILEGES = ['Performed', 'Supervised', 'Inspected', 'CRS'];

export const COMMON_AIRCRAFT = [
    'A319-100 (CFM56)',
    'A320-200 (CFM56)',
    'A320-200 (V2500)',
    'A320neo (LEAP-1A)',
    'A320neo (PW1100G)',
    'A321-200 (CFM56)',
    'A321neo (LEAP-1A)',
    'B737-800 (CFM56)',
    'B737 MAX 8 (LEAP-1B)',
    'ATR 72-600 (PW127M)',
    'ERJ-190 (CF34)',
];

export function lookupATA(code) {
    if (!code) return null;
    const ch = String(code).trim().slice(0, 2).padStart(2, '0');
    return ATA_CHAPTERS.find(a => a.code === ch) || null;
}
