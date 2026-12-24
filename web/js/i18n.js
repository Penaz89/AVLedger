const DICT = {
    it: {
        auth_subtitle: 'AME OPERATIONS HUB',
        auth_demo_desc: "Puoi provare liberamente l'app con l'account demo:",
        auth_demo_fill: 'Clicca per compilare le credenziali demo',
        lbl_username: 'USERNAME',
        lbl_password: 'PASSWORD',
        btn_login: 'ACCEDI',
        tab_login: 'ACCEDI',
        tab_register: 'REGISTRATI',
        btn_register: 'CREA ACCOUNT',
        lbl_invite_code: 'CODICE INVITO *',
        lbl_fullname_opt: 'NOME COMPLETO (OPZ.)',
        lbl_org_opt: 'COMPAGNIA / BASE (OPZ.)',
        ph_min6: 'Min. 6 caratteri',
        reg_approval_note: "Il tuo account verrà attivato dopo l'approvazione dell'amministratore.",
        reg_privacy_prefix: "Ho letto l'",
        reg_privacy_link: 'Informativa Privacy',
        reg_privacy_suffix: ' e confermo di avere almeno 18 anni.',
        auth_privacy_btn: 'Informativa Privacy & Dati (GDPR)',
        lbl_totp_code: 'CODICE 2FA (6 CIFRE)',
        btn_verify_2fa: 'VERIFICA E ACCEDI',
        btn_back_login: '← Torna al login',
        totp_use_recovery: 'Usa un codice di recupero',
        totp_login_hint: 'Inserisci il codice a 6 cifre generato dalla tua app Authenticator.',
        cpw_title: 'CAMBIO PASSWORD',
        cpw_subtitle: 'AGGIORNA LA PASSWORD AL PRIMO ACCESSO',
        lbl_old_pw: 'PASSWORD ATTUALE',
        lbl_new_pw: 'NUOVA PASSWORD',
        lbl_conf_pw: 'CONFERMA PASSWORD',
        ph_min4: 'Min. 4 caratteri',
        btn_update_pw: 'AGGIORNA PASSWORD',
        nav_system: 'SISTEMA',
        nav_hub: 'HUB OVERVIEW',
        nav_apps: 'APPLICAZIONI',
        nav_logbook: 'LOGBOOK',
        nav_tools: 'UTILITIES',
        nav_mel: 'MEL & DD',
        nav_notes: 'NOTES & REF',
        nav_certs: 'CERTS & CURRENCY',
        nav_tooling: 'TOOLING',
        nav_roster: 'ROSTER',
        nav_orgs: 'ORG / TEAM',
        nav_ata: 'ATA 100 REF',
        nav_config: 'ACCOUNT',
        nav_profile: 'IMPOSTAZIONI',
        nav_admin: 'ADMIN',
        mob_profile: 'IMPOSTAZIONI',
        mob_more: 'ALTRO',
        mob_more_title: 'ALTRI MODULI',
        btn_logout: 'ESCI',
        btn_global_search: 'CERCA...',
        ttl_global_search: 'Ricerca globale (Ctrl+K)',
        ttl_open_mel: 'Apri MEL & DD',
        ttl_new_task: 'Nuova Task',
        ttl_profile: 'Impostazioni',

        hub_title: 'AVLEDGER HUB',
        hub_sub: 'CENTRO OPERATIVO INTEGRATO · AIRCRAFT MAINTENANCE ENGINEER',
        hub_apps_lbl: 'APPLICAZIONI ATTIVE',
        hub_recent_lbl: 'ULTIME ATTIVITÀ LOGBOOK',
        hub_open_app: 'APRI MODULO →',
        hub_slot_title: 'MODULO ESTENSIBILE',
        hub_slot_desc: 'Architettura modulare pronta per nuovi tool quotidiani (OJT Tracker, Roster / Turni, AD/SB Tracker, Part-145 Checklists).',
        hub_slot_badge: 'SLOT PRONTO',
        hub_no_recent: 'Nessuna task registrata nel Logbook. Aggiungi la prima attività di manutenzione!',

        kpi_tasks: 'TASK REGISTRATE',
        kpi_hours: 'ORE TOTALI',
        kpi_atas: 'CAPITOLI ATA',
        kpi_fleet: 'AEROMOBILI / REG',

        lb_title: 'LOGBOOK',
        lb_sub: 'MAINTENANCE EXPERIENCE RECORD · PART-66',
        lb_tab_entries: 'REGISTRO TASK',
        lb_tab_ata: 'ATA 100 REF',
        lb_tab_aircraft: 'AEROMOBILI',
        lb_tab_assessors: 'ASSESSORS',
        lb_new_task: '+ NUOVA TASK',
        lb_export_pdf: 'ESPORTA PDF',
        lb_export_csv: 'CSV ↓',
        lb_import_csv: 'AMOS / CSV ↑',
        lb_telemetry: 'TELEMETRIA ESPERIENZA',
        lb_ata_cov: 'COPERTURA ATA REGISTRATA',
        lb_search_ph: 'Cerca task detail, work order, reg, aeromobile, verified by, ATA...',
        lb_from: 'DA DATA',
        lb_to: 'A DATA',
        lb_sort: 'ORDINE',
        lb_sort_newest: 'Più recenti',
        lb_sort_oldest: 'Cronologico (EASA)',
        lb_sort_ata: 'Capitolo ATA',
        lb_sort_dur: 'Durata (ore)',
        lb_all: 'TUTTE',
        lb_reset_filters: 'RESET FILTRI',
        lb_visible: 'task visibili',
        lb_selected_msg: 'task selezionate',
        lb_export_selected: 'ESPORTA SELEZIONATE PDF',
        lb_clear_sel: 'DESELEZIONA',
        lb_empty: 'Nessuna task trovata. Clicca "+ NUOVA TASK" per registrare un\'attività di manutenzione EASA.',

        modal_new_title: 'NUOVA TASK LOGBOOK',
        modal_edit_title: 'MODIFICA TASK LOGBOOK',
        modal_clone_title: 'DUPLICA TASK LOGBOOK',
        btn_save: 'SALVA TASK',
        btn_cancel: 'ANNULLA',
        btn_delete: 'ELIMINA',
        confirm_delete_title: 'CONFERMA ELIMINAZIONE',
        confirm_delete_msg: 'Vuoi eliminare definitivamente questa task dal logbook? L\'operazione non è reversibile.',

        pdf_modal_title: 'ESPORTA LOGBOOK PDF',
        pdf_scope: 'AMBITO ESPORTAZIONE',
        pdf_scope_all: 'Tutte le task nel logbook',
        pdf_scope_filtered: 'Solo task filtrate correnti',
        pdf_scope_selected: 'Solo task selezionate',
        pdf_order: 'ORDINAMENTO PAGINE',
        pdf_order_asc: 'Cronologico (più vecchie prima)',
        pdf_order_desc: 'Decrescente (più recenti prima)',
        pdf_pad: 'Completa ogni pagina con righe vuote fino a 10 righe (formato foglio ufficiale)',
        pdf_preview: 'ANTEPRIMA',
        pdf_download: 'SCARICA PDF',

        ata_title: 'ATA 100 QUICK REF',
        ata_sub: 'INDICE CAPITOLI ATA · COPERTURA LIVE DAL LOGBOOK',
        ata_search_ph: 'Filtra per numero ATA, sistema o gruppo (es. 23, Hydraulics, Fuel)...',
        ata_only_covered: 'SOLO COPERTI',

        prof_title: 'IMPOSTAZIONI',
        prof_sub: 'DATI TECNICO PRECOMPILATI PER EXPORT PDF E NUOVE TASK',
        prof_save: 'SALVA IMPOSTAZIONI',
        prof_saved: 'Impostazioni salvate',
        admin_title: 'GESTIONE UTENTI (ADMIN)',
        admin_create: 'CREA UTENTE',
    },
    en: {
        auth_subtitle: 'AME OPERATIONS HUB',
        auth_demo_desc: 'Try the app freely using the demo account:',
        auth_demo_fill: 'Click to fill demo credentials',
        lbl_username: 'USERNAME',
        lbl_password: 'PASSWORD',
        btn_login: 'SIGN IN',
        tab_login: 'SIGN IN',
        tab_register: 'SIGN UP',
        btn_register: 'CREATE ACCOUNT',
        lbl_invite_code: 'INVITE CODE *',
        lbl_fullname_opt: 'FULL NAME (OPT.)',
        lbl_org_opt: 'AIRLINE / BASE (OPT.)',
        ph_min6: 'Min. 6 characters',
        reg_approval_note: 'Your account will be activated after administrator approval.',
        reg_privacy_prefix: 'I have read the ',
        reg_privacy_link: 'Privacy Notice',
        reg_privacy_suffix: ' and confirm I am at least 18 years old.',
        auth_privacy_btn: 'Privacy & Data Notice (GDPR)',
        lbl_totp_code: '2FA CODE (6 DIGITS)',
        btn_verify_2fa: 'VERIFY & SIGN IN',
        btn_back_login: '← Back to sign in',
        totp_use_recovery: 'Use a recovery code',
        totp_login_hint: 'Enter the 6-digit code from your Authenticator app.',
        cpw_title: 'CHANGE PASSWORD',
        cpw_subtitle: 'UPDATE YOUR PASSWORD ON FIRST LOGIN',
        lbl_old_pw: 'CURRENT PASSWORD',
        lbl_new_pw: 'NEW PASSWORD',
        lbl_conf_pw: 'CONFIRM PASSWORD',
        ph_min4: 'Min. 4 characters',
        btn_update_pw: 'UPDATE PASSWORD',
        nav_system: 'SYSTEM',
        nav_hub: 'HUB OVERVIEW',
        nav_apps: 'APPLICATIONS',
        nav_logbook: 'LOGBOOK',
        nav_tools: 'UTILITIES',
        nav_mel: 'MEL & DD',
        nav_notes: 'NOTES & REF',
        nav_certs: 'CERTS & CURRENCY',
        nav_tooling: 'TOOLING',
        nav_roster: 'ROSTER',
        nav_orgs: 'ORG / TEAM',
        nav_ata: 'ATA 100 REF',
        nav_config: 'ACCOUNT',
        nav_profile: 'SETTINGS',
        nav_admin: 'ADMIN',
        mob_profile: 'SETTINGS',
        mob_more: 'MORE',
        mob_more_title: 'MORE MODULES',
        btn_logout: 'LOGOUT',
        btn_global_search: 'SEARCH...',
        ttl_global_search: 'Global search (Ctrl+K)',
        ttl_open_mel: 'Open MEL & DD',
        ttl_new_task: 'New Task',
        ttl_profile: 'Settings',

        hub_title: 'AVLEDGER HUB',
        hub_sub: 'INTEGRATED OPERATIONS HUB · AIRCRAFT MAINTENANCE ENGINEER',
        hub_apps_lbl: 'ACTIVE APPLICATIONS',
        hub_recent_lbl: 'RECENT LOGBOOK ACTIVITY',
        hub_open_app: 'OPEN MODULE →',
        hub_slot_title: 'EXTENSIBLE MODULE SLOT',
        hub_slot_desc: 'Modular architecture ready for future daily tools (OJT Tracker, Shift Roster, AD/SB Tracker, Part-145 Checklists).',
        hub_slot_badge: 'SLOT READY',
        hub_no_recent: 'No logbook tasks yet. Add your first maintenance experience entry!',

        kpi_tasks: 'LOGGED TASKS',
        kpi_hours: 'TOTAL HOURS',
        kpi_atas: 'ATA CHAPTERS',
        kpi_fleet: 'AIRCRAFT / REGS',

        lb_title: 'LOGBOOK',
        lb_sub: 'MAINTENANCE EXPERIENCE RECORD · PART-66',
        lb_tab_entries: 'TASK REGISTER',
        lb_tab_ata: 'ATA 100 REF',
        lb_tab_aircraft: 'AIRCRAFT',
        lb_tab_assessors: 'ASSESSORS',
        lb_new_task: '+ NEW TASK',
        lb_export_pdf: 'EXPORT PDF',
        lb_export_csv: 'CSV ↓',
        lb_import_csv: 'AMOS / CSV ↑',
        lb_telemetry: 'EXPERIENCE TELEMETRY',
        lb_ata_cov: 'RECORDED ATA COVERAGE',
        lb_search_ph: 'Search task detail, work order, reg, aircraft, verified by, ATA...',
        lb_from: 'DATE FROM',
        lb_to: 'DATE TO',
        lb_sort: 'SORT',
        lb_sort_newest: 'Newest first',
        lb_sort_oldest: 'Chronological (EASA)',
        lb_sort_ata: 'ATA Chapter',
        lb_sort_dur: 'Duration (hours)',
        lb_all: 'ALL',
        lb_reset_filters: 'RESET FILTERS',
        lb_visible: 'visible tasks',
        lb_selected_msg: 'selected tasks',
        lb_export_selected: 'EXPORT SELECTED PDF',
        lb_clear_sel: 'CLEAR',
        lb_empty: 'No tasks found. Click "+ NEW TASK" to log an EASA maintenance activity.',

        modal_new_title: 'NEW LOGBOOK TASK',
        modal_edit_title: 'EDIT LOGBOOK TASK',
        modal_clone_title: 'DUPLICATE LOGBOOK TASK',
        btn_save: 'SAVE TASK',
        btn_cancel: 'CANCEL',
        btn_delete: 'DELETE',
        confirm_delete_title: 'CONFIRM DELETION',
        confirm_delete_msg: 'Permanently delete this task from your logbook? This action cannot be undone.',

        pdf_modal_title: 'EXPORT LOGBOOK PDF',
        pdf_scope: 'EXPORT SCOPE',
        pdf_scope_all: 'All logbook tasks',
        pdf_scope_filtered: 'Current filtered tasks only',
        pdf_scope_selected: 'Selected tasks only',
        pdf_order: 'PAGE ORDER',
        pdf_order_asc: 'Chronological (oldest first)',
        pdf_order_desc: 'Reverse chronological (newest first)',
        pdf_pad: 'Pad each page with blank rows up to 10 rows (official sheet layout)',
        pdf_preview: 'PREVIEW',
        pdf_download: 'DOWNLOAD PDF',

        ata_title: 'ATA 100 QUICK REF',
        ata_sub: 'ATA CHAPTER DIRECTORY · LIVE COVERAGE FROM LOGBOOK',
        ata_search_ph: 'Filter by ATA number, system or group (e.g. 23, Hydraulics, Fuel)...',
        ata_only_covered: 'COVERED ONLY',

        prof_title: 'SETTINGS',
        prof_sub: 'ENGINEER DEFAULTS FOR PDF EXPORTS AND NEW LOGBOOK TASKS',
        prof_save: 'SAVE SETTINGS',
        prof_saved: 'Settings saved',
        admin_title: 'USER MANAGEMENT (ADMIN)',
        admin_create: 'CREATE USER',
    },
    es: {
        auth_subtitle: 'AME OPERATIONS HUB',
        auth_demo_desc: 'Puedes probar la app libremente con la cuenta demo:',
        auth_demo_fill: 'Haz clic para rellenar las credenciales demo',
        lbl_username: 'USUARIO',
        lbl_password: 'CONTRASEÑA',
        btn_login: 'ENTRAR',
        tab_login: 'ENTRAR',
        tab_register: 'REGISTRARSE',
        btn_register: 'CREAR CUENTA',
        lbl_invite_code: 'CÓDIGO DE INVITACIÓN *',
        lbl_fullname_opt: 'NOMBRE COMPLETO (OPC.)',
        lbl_org_opt: 'AEROLÍNEA / BASE (OPC.)',
        ph_min6: 'Mín. 6 caracteres',
        reg_approval_note: 'Tu cuenta se activará tras la aprobación del administrador.',
        reg_privacy_prefix: 'He leído el ',
        reg_privacy_link: 'Aviso de Privacidad',
        reg_privacy_suffix: ' y confirmo que tengo al menos 18 años.',
        auth_privacy_btn: 'Aviso de Privacidad y Datos (RGPD)',
        lbl_totp_code: 'CÓDIGO 2FA (6 DÍGITOS)',
        btn_verify_2fa: 'VERIFICAR Y ENTRAR',
        btn_back_login: '← Volver al inicio',
        totp_use_recovery: 'Usar un código de recuperación',
        totp_login_hint: 'Introduce el código de 6 dígitos de tu app Authenticator.',
        cpw_title: 'CAMBIAR CONTRASEÑA',
        cpw_subtitle: 'ACTUALIZA TU CONTRASEÑA EN EL PRIMER ACCESO',
        lbl_old_pw: 'CONTRASEÑA ACTUAL',
        lbl_new_pw: 'NUEVA CONTRASEÑA',
        lbl_conf_pw: 'CONFIRMAR CONTRASEÑA',
        ph_min4: 'Mín. 4 caracteres',
        btn_update_pw: 'ACTUALIZAR CONTRASEÑA',
        nav_system: 'SISTEMA',
        nav_hub: 'HUB OVERVIEW',
        nav_apps: 'APLICACIONES',
        nav_logbook: 'LOGBOOK',
        nav_tools: 'UTILITIES',
        nav_mel: 'MEL & DD',
        nav_notes: 'NOTES & REF',
        nav_certs: 'CERTS & CURRENCY',
        nav_tooling: 'TOOLING',
        nav_roster: 'ROSTER',
        nav_orgs: 'ORG / TEAM',
        nav_ata: 'ATA 100 REF',
        nav_config: 'CUENTA',
        nav_profile: 'AJUSTES',
        nav_admin: 'ADMIN',
        mob_profile: 'AJUSTES',
        mob_more: 'MÁS',
        mob_more_title: 'MÁS MÓDULOS',
        btn_logout: 'SALIR',
        btn_global_search: 'BUSCAR...',
        ttl_global_search: 'Búsqueda global (Ctrl+K)',
        ttl_open_mel: 'Abrir MEL & DD',
        ttl_new_task: 'Nueva tarea',
        ttl_profile: 'Ajustes',

        hub_title: 'AVLEDGER HUB',
        hub_sub: 'CENTRO OPERATIVO INTEGRADO · TÉCNICO DE MANTENIMIENTO DE AERONAVES',
        hub_apps_lbl: 'APLICACIONES ACTIVAS',
        hub_recent_lbl: 'ACTIVIDAD RECIENTE EN LOGBOOK',
        hub_open_app: 'ABRIR MÓDULO →',
        hub_slot_title: 'MÓDULO EXTENSIBLE',
        hub_slot_desc: 'Arquitectura modular lista para nuevas herramientas diarias (OJT Tracker, Turnos, AD/SB Tracker, Checklists Part-145).',
        hub_slot_badge: 'ESPACIO LISTO',
        hub_no_recent: 'Aún no hay tareas en el Logbook. ¡Añade tu primera actividad de mantenimiento!',

        kpi_tasks: 'TAREAS REGISTRADAS',
        kpi_hours: 'HORAS TOTALES',
        kpi_atas: 'CAPÍTULOS ATA',
        kpi_fleet: 'AERONAVES / MATR.',

        lb_title: 'LOGBOOK',
        lb_sub: 'REGISTRO DE EXPERIENCIA DE MANTENIMIENTO · PART-66',
        lb_tab_entries: 'REGISTRO TAREAS',
        lb_tab_ata: 'ATA 100 REF',
        lb_tab_aircraft: 'AERONAVES',
        lb_tab_assessors: 'ASSESSORS',
        lb_new_task: '+ NUEVA TAREA',
        lb_export_pdf: 'EXPORTAR PDF',
        lb_export_csv: 'CSV ↓',
        lb_import_csv: 'AMOS / CSV ↑',
        lb_telemetry: 'TELEMETRÍA DE EXPERIENCIA',
        lb_ata_cov: 'COBERTURA ATA REGISTRADA',
        lb_search_ph: 'Buscar detalle, work order, matrícula, aeronave, verificado por, ATA...',
        lb_from: 'DESDE FECHA',
        lb_to: 'HASTA FECHA',
        lb_sort: 'ORDENAR',
        lb_sort_newest: 'Más recientes',
        lb_sort_oldest: 'Cronológico (EASA)',
        lb_sort_ata: 'Capítulo ATA',
        lb_sort_dur: 'Duración (horas)',
        lb_all: 'TODAS',
        lb_reset_filters: 'LIMPIAR FILTROS',
        lb_visible: 'tareas visibles',
        lb_selected_msg: 'tareas seleccionadas',
        lb_export_selected: 'EXPORTAR PDF SELECCIONADAS',
        lb_clear_sel: 'DESELECCIONAR',
        lb_empty: 'No se encontraron tareas. Pulsa "+ NUEVA TAREA" para registrar una actividad EASA.',

        modal_new_title: 'NUEVA TAREA LOGBOOK',
        modal_edit_title: 'EDITAR TAREA LOGBOOK',
        modal_clone_title: 'DUPLICAR TAREA LOGBOOK',
        btn_save: 'GUARDAR TAREA',
        btn_cancel: 'CANCELAR',
        btn_delete: 'ELIMINAR',
        confirm_delete_title: 'CONFIRMAR ELIMINACIÓN',
        confirm_delete_msg: '¿Deseas eliminar definitivamente esta tarea del logbook? Esta acción no se puede deshacer.',

        pdf_modal_title: 'EXPORTAR LOGBOOK PDF',
        pdf_scope: 'ALCANCE DE EXPORTACIÓN',
        pdf_scope_all: 'Todas las tareas del logbook',
        pdf_scope_filtered: 'Solo tareas filtradas actuales',
        pdf_scope_selected: 'Solo tareas seleccionadas',
        pdf_order: 'ORDEN DE PÁGINAS',
        pdf_order_asc: 'Cronológico (más antiguas primero)',
        pdf_order_desc: 'Descendente (más recientes primero)',
        pdf_pad: 'Rellenar cada página con filas vacías hasta 10 filas (formato oficial)',
        pdf_preview: 'VISTA PREVIA',
        pdf_download: 'DESCARGAR PDF',

        ata_title: 'ATA 100 QUICK REF',
        ata_sub: 'DIRECTORIO DE CAPÍTULOS ATA · COBERTURA EN VIVO DEL LOGBOOK',
        ata_search_ph: 'Filtrar por número ATA, sistema o grupo (ej. 23, Hydraulics, Fuel)...',
        ata_only_covered: 'SOLO CUBIERTOS',

        prof_title: 'AJUSTES',
        prof_sub: 'DATOS DEL TÉCNICO PRECARGADOS PARA PDF Y NUEVAS TAREAS',
        prof_save: 'GUARDAR AJUSTES',
        prof_saved: 'Ajustes guardados',
        admin_title: 'GESTIÓN DE USUARIOS (ADMIN)',
        admin_create: 'CREAR USUARIO',
    },
};

export const SUPPORTED_LANGS = ['it', 'en', 'es'];

function normalizeLang(lang) {
    return SUPPORTED_LANGS.includes(lang) ? lang : 'it';
}

let currentLang = normalizeLang(localStorage.getItem('avledger_lang') || 'it');

export function getLang() {
    return currentLang;
}

export function setLang(lang) {
    currentLang = normalizeLang(lang);
    localStorage.setItem('avledger_lang', currentLang);
    document.documentElement.lang = currentLang;
    return currentLang;
}

export function toggleLang() {
    const idx = SUPPORTED_LANGS.indexOf(currentLang);
    const next = SUPPORTED_LANGS[(idx + 1) % SUPPORTED_LANGS.length];
    return setLang(next);
}

export function t(key) {
    return (DICT[currentLang] && DICT[currentLang][key]) || DICT.en[key] || DICT.it[key] || key;
}

// Inline trilingual helper: L('Italiano', 'English', 'Español')
export function L(it, en, es) {
    if (currentLang === 'es') return es !== undefined ? es : en;
    if (currentLang === 'en') return en;
    return it;
}

const DEFAULT_SHIFT_NAMES = {
    'mattina / early': { it: 'Mattina', en: 'Early', es: 'Mañana' },
    'pomeriggio / late': { it: 'Pomeriggio', en: 'Late', es: 'Tarde' },
    'notte / night': { it: 'Notte', en: 'Night', es: 'Noche' },
    'day 12h': { it: 'Diurno 12h', en: 'Day 12h', es: 'Diurno 12h' },
    'night 12h': { it: 'Notturno 12h', en: 'Night 12h', es: 'Nocturno 12h' },
    'riposo / off': { it: 'Riposo', en: 'Off', es: 'Libre / Off' },
    'ferie / leave': { it: 'Ferie', en: 'Leave', es: 'Vacaciones' },
    'malattia / sick': { it: 'Malattia', en: 'Sick', es: 'Baja médica' },
    'corso / training': { it: 'Corso / Training', en: 'Training', es: 'Curso / Formación' },
    'reperibilità / standby': { it: 'Reperibilità', en: 'Standby', es: 'Guardia / Standby' },
    'aog mission': { it: 'Missione AOG', en: 'AOG Mission', es: 'Misión AOG' },
    'travelling / trasferta': { it: 'Trasferta', en: 'Travelling', es: 'Desplazamiento' },
    'straordinario / overtime': { it: 'Straordinario (OT)', en: 'Overtime (OT)', es: 'Horas extra (OT)' },
};

const SHIFT_CATEGORY_LABELS = {
    WORK: { it: 'Lavoro', en: 'Work', es: 'Trabajo' },
    NIGHT: { it: 'Notturno', en: 'Night', es: 'Nocturno' },
    OFF: { it: 'Riposo (OFF)', en: 'Off / Rest', es: 'Libre (OFF)' },
    LEAVE: { it: 'Ferie', en: 'Leave', es: 'Vacaciones' },
    SICK: { it: 'Malattia', en: 'Sick', es: 'Baja' },
    TRAINING: { it: 'Formazione', en: 'Training', es: 'Formación' },
    STANDBY: { it: 'Reperibilità', en: 'Standby', es: 'Guardia' },
    AOG: { it: 'AOG', en: 'AOG', es: 'AOG' },
    TRAVELLING: { it: 'Trasferta', en: 'Travelling', es: 'Desplazamiento' },
    OVERTIME: { it: 'Straordinario', en: 'Overtime', es: 'Horas extra' },
};

export function localizeShiftName(name) {
    const raw = String(name ?? '').trim();
    if (!raw) return '';
    const entry = DEFAULT_SHIFT_NAMES[raw.toLowerCase()];
    if (!entry) return raw;
    return entry[currentLang] || entry.en || raw;
}

export function localizeShiftCategory(cat) {
    const key = String(cat ?? '').trim().toUpperCase();
    const entry = SHIFT_CATEGORY_LABELS[key];
    if (!entry) return key;
    return entry[currentLang] || entry.en || key;
}

const FLAG_SVG_IT = `<svg class="lang-flag-svg" width="18" height="12" viewBox="0 0 24 16" aria-hidden="true"><rect width="8" height="16" fill="#009246"/><rect x="8" width="8" height="16" fill="#F4F5F0"/><rect x="16" width="8" height="16" fill="#CE2B37"/></svg>`;
const FLAG_SVG_EN = `<svg class="lang-flag-svg" width="18" height="12" viewBox="0 0 24 16" aria-hidden="true"><polygon points="0,0 24,0 0,16" fill="#F4F5F0"/><g fill="#B22234"><polygon points="0,0 24,0 22,1.33 0,1.33"/><polygon points="0,2.67 20,2.67 18,4 0,4"/><polygon points="0,5.33 16,5.33 14,6.67 0,6.67"/><polygon points="0,8 12,8 10,9.33 0,9.33"/><polygon points="0,10.67 8,10.67 6,12 0,12"/><polygon points="0,13.33 4,13.33 2,14.67 0,14.67"/></g><rect width="10.4" height="8.2" fill="#3C3B6E"/><g fill="#FFFFFF"><circle cx="2" cy="1.7" r="0.65"/><circle cx="5.2" cy="1.7" r="0.65"/><circle cx="8.4" cy="1.7" r="0.65"/><circle cx="3.6" cy="3.3" r="0.65"/><circle cx="6.8" cy="3.3" r="0.65"/><circle cx="2" cy="4.9" r="0.65"/><circle cx="5.2" cy="4.9" r="0.65"/><circle cx="8.4" cy="4.9" r="0.65"/><circle cx="3.6" cy="6.5" r="0.65"/><circle cx="6.8" cy="6.5" r="0.65"/></g><polygon points="24,0 24,16 0,16" fill="#012169"/><polygon points="10.2,9.2 13.8,6.8 24,13.6 24,16 20.4,16" fill="#FFFFFF"/><polygon points="11.1,8.6 12.9,7.4 24,14.8 24,16 22.2,16" fill="#C8102E"/><polygon points="15.6,5.6 24,5.6 24,10.4 8.4,10.4" fill="#FFFFFF"/><polygon points="9.6,9.6 14.4,6.4 14.4,16 9.6,16" fill="#FFFFFF"/><polygon points="14.1,6.6 24,6.6 24,9.4 9.9,9.4" fill="#C8102E"/><polygon points="10.6,8.93 13.4,7.07 13.4,16 10.6,16" fill="#C8102E"/><line x1="24" y1="0" x2="0" y2="16" stroke="#FFFFFF" stroke-width="0.65" stroke-opacity="0.9"/></svg>`;
const FLAG_SVG_ES = `<svg class="lang-flag-svg" width="18" height="12" viewBox="0 0 24 16" aria-hidden="true"><rect width="24" height="4" fill="#AA151B"/><rect y="4" width="24" height="8" fill="#F1BF00"/><rect y="12" width="24" height="4" fill="#AA151B"/><g transform="translate(5.2,5.3)"><rect x="0.8" y="0.9" width="2.6" height="3.2" rx="0.7" fill="#AA151B"/><rect x="1.3" y="1.4" width="1.6" height="1.1" fill="#F1BF00"/><rect x="0" y="1.2" width="0.55" height="2.7" fill="#B88A00"/><rect x="3.65" y="1.2" width="0.55" height="2.7" fill="#B88A00"/><rect x="1.1" y="0" width="2" height="0.7" rx="0.3" fill="#AA151B"/></g></svg>`;

const LANG_META = {
    it: { label: 'Italiano', svg: FLAG_SVG_IT },
    en: { label: 'English', svg: FLAG_SVG_EN },
    es: { label: 'Español', svg: FLAG_SVG_ES },
};

export function langFlagSVG(lang) {
    return (LANG_META[lang] || LANG_META.it).svg;
}

export function langPickerHTML(extraClass = '') {
    const cls = extraClass ? `lang-picker ${extraClass}` : 'lang-picker';
    return `<div class="${cls}" role="group" aria-label="Language">${SUPPORTED_LANGS.map(code => {
        const m = LANG_META[code];
        const active = code === currentLang;
        return `<button type="button" class="lang-flag-btn${active ? ' active' : ''}" data-set-lang="${code}" title="${m.label}" aria-label="${m.label}" aria-pressed="${active ? 'true' : 'false'}">${m.svg}</button>`;
    }).join('')}</div>`;
}

export function applyStaticI18n() {
    document.documentElement.lang = currentLang;
    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.dataset.i18n;
        const val = (DICT[currentLang] && DICT[currentLang][key]) || DICT.en[key] || DICT.it[key];
        if (val) el.textContent = val;
    });
    document.querySelectorAll('[data-i18n-ph]').forEach(el => {
        const key = el.dataset.i18nPh;
        const val = (DICT[currentLang] && DICT[currentLang][key]) || DICT.en[key] || DICT.it[key];
        if (val) el.setAttribute('placeholder', val);
    });
    document.querySelectorAll('[data-i18n-title]').forEach(el => {
        const key = el.dataset.i18nTitle;
        const val = (DICT[currentLang] && DICT[currentLang][key]) || DICT.en[key] || DICT.it[key];
        if (val) {
            el.setAttribute('title', val);
            if (el.hasAttribute('aria-label')) el.setAttribute('aria-label', val);
        }
    });
    document.querySelectorAll('.lang-picker [data-set-lang]').forEach(btn => {
        const active = btn.dataset.setLang === currentLang;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const offTxt = document.getElementById('offline-banner-text');
    if (offTxt) {
        offTxt.textContent = L(
            'MODALITÀ OFFLINE · UTILITIES & MEL/DD OPERATIVI · DATI IN SOLA LETTURA DA CACHE',
            'OFFLINE MODE · UTILITIES & MEL/DD ACTIVE · READ-ONLY CACHED DATA',
            'MODO OFFLINE · UTILITIES Y MEL/DD ACTIVOS · DATOS EN SOLO LECTURA DESDE CACHÉ'
        );
    }
}
