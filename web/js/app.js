import { apiFetch, esc, toast, closeModal } from './api.js';
import { applyStaticI18n, setLang, toggleLang, getLang, t, L } from './i18n.js';
import { openGlobalSearch } from './search.js?v=__APP_VERSION__';
import { openPrivacyModal, fetchPrivacyInfo } from './privacy.js?v=__APP_VERSION__';
import { renderHub } from './modules/hub.js?v=__APP_VERSION__';
import { renderLogbook, triggerQuickNewTask } from './modules/logbook.js?v=__APP_VERSION__';
import { renderTools, destroyTools } from './modules/tools.js?v=__APP_VERSION__';
import { renderMel, destroyMel } from './modules/mel.js?v=__APP_VERSION__';
import { renderNotes } from './modules/notes.js?v=__APP_VERSION__';
import { renderCerts } from './modules/certs.js?v=__APP_VERSION__';
import { renderTooling } from './modules/tooling.js?v=__APP_VERSION__';
import { renderRoster } from './modules/roster.js?v=__APP_VERSION__';
import { renderOrgs } from './modules/orgs.js?v=__APP_VERSION__';
import { renderProfile } from './modules/profile.js?v=__APP_VERSION__';
import { renderAdmin, destroyAdmin } from './modules/admin.js?v=__APP_VERSION__';

const THEME_STORAGE_KEY = 'avledger_theme';
const STYLE_STORAGE_KEY = 'avledger_ui_style';

function getTheme() {
    try {
        return localStorage.getItem(THEME_STORAGE_KEY) === 'day' ? 'day' : 'dark';
    } catch {
        return 'dark';
    }
}

function getUIStyle() {
    try {
        const s = localStorage.getItem(STYLE_STORAGE_KEY);
        return (s === 'ecam' || s === 'glass') ? s : 'modern';
    } catch {
        return 'modern';
    }
}

function appearanceLabel(theme, style) {
    const isDay = theme === 'day';
    if (style === 'glass') {
        return isDay ? 'Glass Light' : 'Glass Dark';
    }
    if (style === 'modern') {
        return isDay ? 'Modern Light' : 'Modern Dark';
    }
    return isDay ? 'ECAM Light' : 'ECAM Dark';
}

function syncThemeUI(theme = getTheme(), style = getUIStyle()) {
    const isDay = theme === 'day';
    const presetKey = `${style}-${theme}`;
    const lightWordmark = '/icons/wordmark-light-480.png';
    const darkWordmark = '/icons/wordmark-dark-480.png';

    document.querySelectorAll('.theme-wordmark').forEach(img => {
        // In ECAM Light (Split-Cockpit), sidebar & mobile topbar stay dark bezels.
        // In Modern Light and Glass Light, all chrome is light so every wordmark uses the light variant.
        const onDarkChrome = style === 'ecam' && Boolean(img.closest('.sidebar, .mobile-topbar'));
        const wantSrc = isDay && !onDarkChrome ? lightWordmark : darkWordmark;
        if (img.getAttribute('src') !== wantSrc) {
            img.setAttribute('src', wantSrc);
        }
    });
    const meta = document.getElementById('meta-theme-color') || document.querySelector('meta[name="theme-color"]');
    if (meta) {
        const metaColor = style === 'glass'
            ? (isDay ? '#DCE8F7' : '#040814')
            : (style === 'modern'
                ? (isDay ? '#FFFFFF' : '#0D1117')
                : (isDay ? '#0E1519' : '#080C0F'));
        meta.setAttribute('content', metaColor);
    }
    const nextLbl = appearanceLabel(isDay ? 'dark' : 'day', style);
    const toggleTitle = isDay
        ? L(`Passa a ${nextLbl} (Tema scuro)`, `Switch to ${nextLbl} (Dark theme)`, `Cambiar a ${nextLbl} (Tema oscuro)`)
        : L(`Passa a ${nextLbl} (Tema chiaro)`, `Switch to ${nextLbl} (Light theme)`, `Cambiar a ${nextLbl} (Tema claro)`);
    document.querySelectorAll('[data-toggle-theme]').forEach(btn => {
        btn.title = toggleTitle;
        btn.setAttribute('aria-label', toggleTitle);
        btn.setAttribute('aria-pressed', isDay ? 'true' : 'false');
    });
    document.querySelectorAll('[data-set-theme]').forEach(btn => {
        const active = btn.dataset.setTheme === theme;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    document.querySelectorAll('[data-set-preset]').forEach(btn => {
        const active = btn.dataset.setPreset === presetKey;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const curBadge = document.getElementById('prof-theme-active-badge');
    if (curBadge) {
        curBadge.textContent = appearanceLabel(theme, style).toUpperCase();
    }
}

function applyAppearance(nextTheme, nextStyle, persist = true) {
    const theme = nextTheme === 'day' ? 'day' : 'dark';
    const style = (nextStyle === 'ecam' || nextStyle === 'glass') ? nextStyle : 'modern';
    if (theme === 'day') {
        document.documentElement.dataset.theme = 'day';
    } else {
        delete document.documentElement.dataset.theme;
    }
    if (style === 'modern' || style === 'glass') {
        document.documentElement.dataset.style = style;
    } else {
        delete document.documentElement.dataset.style;
    }
    if (persist) {
        try {
            localStorage.setItem(THEME_STORAGE_KEY, theme);
            localStorage.setItem(STYLE_STORAGE_KEY, style);
        } catch {
            // ignore storage errors
        }
    }
    syncThemeUI(theme, style);
}

function applyTheme(nextTheme, persist = true) {
    applyAppearance(nextTheme, getUIStyle(), persist);
}

// Modular Hub Route Registry — add future sub-apps here
const MODULES = {
    hub: { title: 'HUB', render: renderHub },
    logbook: { title: 'LOGBOOK', render: renderLogbook },
    tools: { title: 'UTILITIES', render: renderTools },
    mel: { title: 'MEL & DD', render: renderMel },
    notes: { title: 'NOTES & REF', render: renderNotes },
    certs: { title: 'CERTS & CURRENCY', render: renderCerts },
    tooling: { title: 'TOOLING', render: renderTooling },
    roster: { title: 'ROSTER', render: renderRoster },
    orgs: { title: 'ORG / TEAM', render: renderOrgs },
    profile: { title: 'IMPOSTAZIONI', render: renderProfile },
    admin: { title: 'ADMIN CONSOLE', render: renderAdmin, adminOnly: true },
};

// Canonical catalog of the 8 toggleable Hub modules (Instance Admin policy + Per-user preferences)
const MODULE_CATALOG = [
    { id: 'logbook', code: 'MOD-01', icon: '▤', short: 'LOG', nameIT: 'Logbook (Part-66)', nameEN: 'Logbook (Part-66)', nameES: 'Logbook (Part-66)', descIT: 'Registro esperienza Part-66, flotta, assessors, AMOS/CSV e PDF', descEN: 'Part-66 experience record, fleet, assessors, AMOS/CSV & PDF', descES: 'Registro Part-66, flota, assessors, AMOS/CSV y PDF' },
    { id: 'tools', code: 'MOD-02', icon: '⚙', short: 'TOOLS', nameIT: 'Utilities', nameEN: 'Utilities', nameES: 'Utilities', descIT: 'Torque, Refuel, N₂, Sheet Metal, ARINC 429, Timer, Sealant & Air Data', descEN: 'Torque, Refuel, N₂, Sheet Metal, ARINC 429, Timers, Sealant & Air Data', descES: 'Torque, Refuel, N₂, Chapa, ARINC 429, Timers, Sellante y Air Data' },
    { id: 'mel', code: 'MOD-03', icon: '◷', short: 'MEL', nameIT: 'MEL & DD', nameEN: 'MEL & DD', nameES: 'MEL & DD', descIT: 'Calcolatore scadenze MEL Cat A/B/C/D e Deferred Defects UTC', descEN: 'MEL Cat A/B/C/D & Deferred Defects UTC expiry calculator', descES: 'Calculadora de vencimientos MEL Cat A/B/C/D y Deferred Defects UTC' },
    { id: 'notes', code: 'MOD-04', icon: '✎', short: 'NOTES', nameIT: 'Notes & Ref', nameEN: 'Notes & Ref', nameES: 'Notes & Ref', descIT: 'Appunti Markdown, allegati foto/PDF, link tra note, AMM e P/N', descEN: 'Markdown notes, photo/PDF attachments, note links, AMM & P/Ns', descES: 'Notas Markdown, adjuntos foto/PDF, enlaces entre notas, AMM y P/N' },
    { id: 'certs', code: 'MOD-05', icon: '✦', short: 'CERTS', nameIT: 'Certs & Currency', nameEN: 'Certs & Currency', nameES: 'Certs & Currency', descIT: 'Scadenze licenze AML, corsi EWIS/HF/FTS e recency 6/24 mesi', descEN: 'AML licence deadlines, EWIS/HF/FTS courses & 6/24M recency', descES: 'Vencimientos AML, cursos EWIS/HF/FTS y recency 6/24 meses' },
    { id: 'tooling', code: 'MOD-06', icon: '⚒', short: 'TOOLING', nameIT: 'Tooling', nameEN: 'Tooling', nameES: 'Tooling', descIT: 'Registro strumenti calibrati, scadenze taratura e copia WO', descEN: 'Calibrated tools inventory, cal due alerts & Work Order copy', descES: 'Inventario de herramientas calibradas, alertas y copia WO' },
    { id: 'roster', code: 'MOD-07', icon: '▦', short: 'ROSTER', nameIT: 'Roster', nameEN: 'Roster', nameES: 'Roster', descIT: 'Calendario turni, rotazioni, straordinari, PDF mensile e .ics', descEN: 'Shift calendar, rotations, overtime, monthly PDF & .ics export', descES: 'Calendario de turnos, rotaciones, horas extra, PDF mensual y .ics' },
    { id: 'orgs', code: 'MOD-08', icon: '⬡', short: 'ORG', nameIT: 'Org / Team', nameEN: 'Org / Team', nameES: 'Org / Team', descIT: 'Organizzazioni multi-compagnia per condividere Note e Tooling', descEN: 'Multi-airline organizations for shared Notes & calibrated Tooling', descES: 'Organizaciones multiaerolínea para compartir Notas y Tooling' },
];
const TOGGLEABLE_MODULE_IDS = new Set(MODULE_CATALOG.map(m => m.id));
const MOB_SLOT_PRIORITY = ['logbook', 'notes', 'mel', 'roster', 'tools', 'certs', 'tooling', 'orgs'];
const DEMO_MODS_STORAGE_KEY = 'avledger_demo_disabled_modules';

const appState = {
    user: null,
    route: 'hub',
    certsAlert: 0,   // 0=ok, 1=warn, 2=crit
    toolingAlert: 0, // 0=ok, 1=warn, 2=crit
    pending2FA: null, // { token, username, recoveryMode }
    instanceDisabledModules: [],
    mobBottomRoutes: new Set(['logbook', 'notes', 'mel']),
};

function isDemoAccount() {
    return String(appState.user?.username || '').toLowerCase() === 'demo';
}

function getDemoLocalDisabledModules() {
    try {
        const raw = sessionStorage.getItem(DEMO_MODS_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter(id => TOGGLEABLE_MODULE_IDS.has(id)) : [];
    } catch {
        return [];
    }
}

function setDemoLocalDisabledModules(list) {
    try {
        const clean = (Array.isArray(list) ? list : []).filter(id => TOGGLEABLE_MODULE_IDS.has(id));
        sessionStorage.setItem(DEMO_MODS_STORAGE_KEY, JSON.stringify(clean));
    } catch {
        // ignore storage restrictions
    }
}

function getInstanceDisabledSet() {
    return new Set((appState.instanceDisabledModules || []).filter(id => TOGGLEABLE_MODULE_IDS.has(id)));
}

function getUserDisabledSet() {
    if (isDemoAccount()) {
        return new Set(getDemoLocalDisabledModules());
    }
    return new Set((appState.user?.disabled_modules || []).filter(id => TOGGLEABLE_MODULE_IDS.has(id)));
}

function isModuleAllowed(id) {
    if (!TOGGLEABLE_MODULE_IDS.has(id)) return true;
    return !getInstanceDisabledSet().has(id);
}

function isModuleEnabled(id) {
    if (!TOGGLEABLE_MODULE_IDS.has(id)) return true;
    return isModuleAllowed(id) && !getUserDisabledSet().has(id);
}

function syncMoreDot() {
    const dot = document.getElementById('mob-more-dot');
    if (!dot) return;
    const cLvl = isModuleEnabled('certs') ? appState.certsAlert : 0;
    const tLvl = isModuleEnabled('tooling') ? appState.toolingAlert : 0;
    const lvl = Math.max(cLvl, tLvl);
    dot.classList.remove('warn', 'crit');
    if (lvl === 2) dot.classList.add('crit');
    else if (lvl === 1) dot.classList.add('warn');
}

function syncModuleVisibilityUI() {
    const byId = Object.fromEntries(MODULE_CATALOG.map(m => [m.id, m]));

    // 1. Desktop sidebar nav items
    document.querySelectorAll('.sidebar .nav-item[data-route]').forEach(btn => {
        const r = btn.dataset.route;
        if (TOGGLEABLE_MODULE_IDS.has(r)) {
            btn.classList.toggle('hidden', !isModuleEnabled(r));
        }
    });

    // 2. Adaptive mobile bottom nav (3 quick slots between HUB and ALTRO)
    const activeQuick = MOB_SLOT_PRIORITY.filter(id => isModuleEnabled(id)).slice(0, 3);
    appState.mobBottomRoutes = new Set(activeQuick);
    for (let idx = 0; idx < 3; idx++) {
        const slotBtn = document.querySelector(`.mobile-bottom-nav [data-mob-slot="${idx}"]`);
        if (!slotBtn) continue;
        const modId = activeQuick[idx];
        if (modId && byId[modId]) {
            slotBtn.dataset.route = modId;
            slotBtn.classList.remove('hidden');
            const ico = slotBtn.querySelector('.mob-nav-icon');
            const lbl = slotBtn.querySelector('span:last-child');
            if (ico) ico.textContent = byId[modId].icon;
            if (lbl) lbl.textContent = byId[modId].short;
        } else {
            slotBtn.dataset.route = '';
            slotBtn.classList.add('hidden');
        }
    }

    // 3. Mobile quick drawer tiles (show enabled modules NOT already pinned in bottom bar)
    document.querySelectorAll('#mob-more-sheet .mob-sheet-tile[data-route]').forEach(tile => {
        const r = tile.dataset.route;
        if (TOGGLEABLE_MODULE_IDS.has(r)) {
            const visibleInDrawer = isModuleEnabled(r) && !appState.mobBottomRoutes.has(r);
            tile.classList.toggle('hidden', !visibleInDrawer);
        }
    });

    // 4. Mobile topbar '+' quick-add button adapts to Logbook -> Notes -> hidden
    const quickAdd = document.getElementById('mob-quick-add');
    if (quickAdd) {
        const canLB = isModuleEnabled('logbook');
        const canNotes = isModuleEnabled('notes');
        quickAdd.classList.toggle('hidden', !canLB && !canNotes);
        quickAdd.title = canLB
            ? L('Nuova Task Logbook', 'New Logbook Task', 'Nueva Tarea Logbook')
            : L('Nuova Nota', 'New Note', 'Nueva Nota');
    }

    // 4b. UTC clocks only behave as MEL shortcut when MEL module is active
    const melOn = isModuleEnabled('mel');
    ['sidebar-utc-clock', 'mobile-utc-clock'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.style.cursor = melOn ? 'pointer' : 'default';
        el.title = melOn ? t('ttl_open_mel') : 'UTC / ZULU';
    });

    // 5. Re-highlight active nav items & alert dot
    document.querySelectorAll('[data-route]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.route === appState.route);
    });
    const inDrawer = appState.route !== 'hub' && !appState.mobBottomRoutes.has(appState.route);
    document.getElementById('mob-more-btn')?.classList.toggle('active', inDrawer);
    syncMoreDot();
}

function setMoreSheetOpen(open) {
    const sheet = document.getElementById('mob-more-sheet');
    const backdrop = document.getElementById('mob-more-backdrop');
    const btn = document.getElementById('mob-more-btn');
    sheet?.classList.toggle('open', open);
    backdrop?.classList.toggle('open', open);
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

const ctx = {
    get user() { return appState.user; },
    demoEnabled() { return appState.demoEnabled !== false; },
    registrationMode() { return appState.registrationMode || 'closed'; },
    adminEmail() { return appState.adminEmail || ''; },
    moduleCatalog() { return MODULE_CATALOG; },
    instanceDisabledModules() { return Array.from(getInstanceDisabledSet()); },
    userDisabledModules() { return Array.from(getUserDisabledSet()); },
    isModuleAllowed(id) { return isModuleAllowed(id); },
    isModuleEnabled(id) { return isModuleEnabled(id); },
    setInstanceDisabledModules(list) {
        appState.instanceDisabledModules = Array.isArray(list) ? list.filter(id => TOGGLEABLE_MODULE_IDS.has(id)) : [];
        clearOfflineAPICache();
        syncModuleVisibilityUI();
    },
    setUserDisabledModules(list) {
        const clean = Array.isArray(list) ? list.filter(id => TOGGLEABLE_MODULE_IDS.has(id)) : [];
        if (isDemoAccount()) {
            setDemoLocalDisabledModules(clean);
        } else if (appState.user) {
            appState.user.disabled_modules = clean;
        }
        clearOfflineAPICache();
        syncModuleVisibilityUI();
    },
    setUser(u) {
        appState.user = u;
        updateSidebarUser();
        syncModuleVisibilityUI();
    },
    updateLogbookBadge(count) {
        ['nav-logbook-badge', 'mob-sheet-logbook-badge'].forEach(id => {
            const badge = document.getElementById(id);
            if (badge) badge.textContent = String(count);
        });
    },
    updateNotesBadge(count) {
        ['nav-notes-badge', 'mob-sheet-notes-badge'].forEach(id => {
            const badge = document.getElementById(id);
            if (badge) badge.textContent = String(count);
        });
    },
    updateCertsBadge(summary) {
        if (!summary) return;
        appState.certsAlert = summary.expired > 0 ? 2 : summary.warn > 0 ? 1 : 0;
        syncMoreDot();
        ['nav-certs-badge', 'mob-sheet-certs-badge'].forEach(id => {
            const badge = document.getElementById(id);
            if (!badge) return;
            badge.classList.remove('warn', 'crit');
            if (summary.expired > 0) {
                badge.textContent = `!${summary.expired}`;
                badge.classList.add('crit');
            } else if (summary.warn > 0) {
                badge.textContent = `!${summary.warn}`;
                badge.classList.add('warn');
            } else {
                badge.textContent = String(summary.total || 0);
            }
        });
    },
    updateToolingBadge(summary) {
        if (!summary) return;
        appState.toolingAlert = summary.expired > 0 ? 2 : summary.warn > 0 ? 1 : 0;
        syncMoreDot();
        ['nav-tooling-badge', 'mob-sheet-tooling-badge'].forEach(id => {
            const badge = document.getElementById(id);
            if (!badge) return;
            badge.classList.remove('warn', 'crit');
            if (summary.expired > 0) {
                badge.textContent = `!${summary.expired}`;
                badge.classList.add('crit');
            } else if (summary.warn > 0) {
                badge.textContent = `!${summary.warn}`;
                badge.classList.add('warn');
            } else {
                badge.textContent = String(summary.total || 0);
            }
        });
    },
    updateRosterBadge(code) {
        ['nav-roster-badge', 'mob-sheet-roster-badge'].forEach(id => {
            const badge = document.getElementById(id);
            if (badge) badge.textContent = code || '—';
        });
    },
    updateOrgsBadge(count) {
        ['nav-orgs-badge', 'mob-sheet-orgs-badge'].forEach(id => {
            const badge = document.getElementById(id);
            if (badge) badge.textContent = String(count || 0);
        });
    },
    logout() {
        handleLogout();
    },
    onAccountDeleted() {
        finishSignedOutState();
    },
    openPrivacy(opts) {
        openPrivacyModal(opts);
    },
    setLanguage(lang) {
        if (lang === getLang()) return;
        setLang(lang);
        applyStaticI18n();
        syncThemeUI(getTheme());
        syncModuleVisibilityUI();
        if (appState.user && !appState.user.must_change_pw) {
            navigateTo(appState.route, {}, false);
        }
    },
    toggleLanguage() {
        toggleLang();
        applyStaticI18n();
        syncThemeUI(getTheme());
        syncModuleVisibilityUI();
        if (appState.user && !appState.user.must_change_pw) {
            navigateTo(appState.route, {}, false);
        }
    },
    getTheme() {
        return getTheme();
    },
    getUIStyle() {
        return getUIStyle();
    },
    setTheme(theme) {
        applyTheme(theme, true);
    },
    setUIStyle(style) {
        applyAppearance(getTheme(), style, true);
    },
    setAppearance(theme, style) {
        applyAppearance(theme, style, true);
    },
    toggleTheme() {
        const next = getTheme() === 'day' ? 'dark' : 'day';
        const style = getUIStyle();
        applyAppearance(next, style, true);
        toast(
            `${L('Tema attivo', 'Active theme', 'Tema activo')}: ${appearanceLabel(next, style)}`,
            'ok'
        );
    },
    navigate(route, params = {}) {
        navigateTo(route, params, true);
    },
};

function showView(id) {
    ['auth-view', 'changepw-view', 'shell-view'].forEach(v => {
        document.getElementById(v)?.classList.toggle('active', v === id);
    });
}

function updateSidebarUser() {
    const u = appState.user;
    if (!u) return;
    const nameEl = document.getElementById('sidebar-user-name');
    const metaEl = document.getElementById('sidebar-user-meta');
    const mobUserEl = document.getElementById('mob-sheet-user-meta');
    if (nameEl) nameEl.textContent = u.full_name || u.username;
    if (metaEl) metaEl.textContent = u.licence_number ? `AML · ${u.licence_number}` : `${u.default_category || 'PART-66'} · ${u.username}`;
    if (mobUserEl) mobUserEl.textContent = u.username;

    const isAdmin = Boolean(u.is_admin);
    document.getElementById('nav-admin-item')?.classList.toggle('hidden', !isAdmin);
    document.getElementById('mob-sheet-admin-tile')?.classList.toggle('hidden', !isAdmin);

    const emailLink = document.getElementById('mob-admin-email-link');
    if (emailLink) {
        const em = appState.adminEmail || '';
        if (em) {
            emailLink.href = `mailto:${encodeURIComponent(em)}?subject=AVLedger%20Support`;
            emailLink.classList.remove('hidden');
        } else {
            emailLink.href = '#';
            emailLink.classList.add('hidden');
        }
    }
}

function parseRouteFromPath() {
    const seg = window.location.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
    if (seg === 'ata') return 'logbook';
    return MODULES[seg] ? seg : 'hub';
}

async function navigateTo(route, params = {}, pushHistory = true) {
    if (route === 'ata') {
        route = 'logbook';
        params = { ...params, tab: 'ata' };
    }
    if (!MODULES[route] || (MODULES[route].adminOnly && !appState.user?.is_admin)) {
        route = 'hub';
    }
    destroyTools();
    destroyMel();
    destroyAdmin();
    appState.route = route;
    closeModal();
    setMoreSheetOpen(false);

    if (pushHistory) {
        const targetPath = route === 'hub' ? '/' : `/${route}`;
        if (window.location.pathname !== targetPath) {
            window.history.pushState({ route }, '', targetPath);
        }
    }

    // Highlight active desktop & mobile nav buttons
    document.querySelectorAll('[data-route]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.route === route);
    });
    const inDrawer = route !== 'hub' && !appState.mobBottomRoutes.has(route);
    document.getElementById('mob-more-btn')?.classList.toggle('active', inDrawer);

    const mobTitle = document.getElementById('mobile-page-title');
    if (mobTitle) mobTitle.textContent = route === 'profile' ? t('nav_profile') : MODULES[route].title;

    const root = document.getElementById('module-root');
    if (TOGGLEABLE_MODULE_IDS.has(route) && !isModuleEnabled(route)) {
        const byAdmin = !isModuleAllowed(route);
        const modMeta = MODULE_CATALOG.find(m => m.id === route);
        const modLabel = modMeta ? L(modMeta.nameIT, modMeta.nameEN, modMeta.nameES) : MODULES[route].title;
        root.innerHTML = `
            <div class="panel" style="max-width:560px; margin:28px auto; text-align:center; padding:26px 20px;">
                <div style="font-size:28px; margin-bottom:8px; opacity:0.85;">${modMeta?.icon || '◈'}</div>
                <div class="header-title" style="font-size:17px; margin-bottom:6px;">${esc(modLabel)}</div>
                <div class="dim-small" style="line-height:1.55; margin-bottom:16px;">
                    ${byAdmin
                        ? L(
                            'Questo modulo è attualmente disabilitato dall\'amministratore di questa istanza.',
                            'This module is currently disabled by the administrator of this instance.',
                            'Este módulo está actualmente deshabilitado por el administrador de esta instancia.'
                        )
                        : L(
                            'Hai nascosto questo modulo dal tuo Hub (i tuoi dati sono al sicuro e non sono stati eliminati).',
                            'You have hidden this module from your Hub (your data is safe and has not been deleted).',
                            'Has ocultado este módulo de tu Hub (tus datos siguen intactos y no se han eliminado).'
                        )}
                </div>
                <div style="display:flex; justify-content:center; gap:8px; flex-wrap:wrap;">
                    ${!byAdmin ? `<button type="button" class="btn-primary btn-sm" id="mod-reenable-btn">✓ ${L('RIATTIVA MODULO', 'RE-ENABLE MODULE', 'REACTIVAR MÓDULO')}</button>` : ''}
                    ${byAdmin && appState.user?.is_admin ? `<button type="button" class="btn-amber btn-sm" id="mod-open-admin-btn">⛨ ${L('GESTISCI IN ADMIN CONSOLE', 'MANAGE IN ADMIN CONSOLE', 'GESTIONAR EN ADMIN')}</button>` : ''}
                    <button type="button" class="btn-ghost btn-sm" id="mod-back-hub-btn">← ${L('TORNA ALL\'HUB', 'BACK TO HUB', 'VOLVER AL HUB')}</button>
                </div>
            </div>
        `;
        document.getElementById('mod-back-hub-btn')?.addEventListener('click', () => navigateTo('hub'));
        document.getElementById('mod-open-admin-btn')?.addEventListener('click', () => navigateTo('admin', { tab: 'modules' }));
        document.getElementById('mod-reenable-btn')?.addEventListener('click', async () => {
            const next = ctx.userDisabledModules().filter(id => id !== route);
            if (isDemoAccount()) {
                ctx.setUserDisabledModules(next);
                toast(L('Modulo riattivato (sessione demo)', 'Module re-enabled (demo session)', 'Módulo reactivado (sesión demo)'), 'ok');
                navigateTo(route, params, false);
                return;
            }
            try {
                const res = await apiFetch('/api/auth/modules', {
                    method: 'PUT',
                    body: JSON.stringify({ disabled_modules: next }),
                });
                ctx.setUserDisabledModules(res.disabled_modules || next);
                toast(L('Modulo riattivato', 'Module re-enabled', 'Módulo reactivado'), 'ok');
                navigateTo(route, params, false);
            } catch (err) {
                toast(err.message, 'error');
            }
        });
        return;
    }

    await MODULES[route].render(root, ctx, params);
    enhanceHorizontalScrollBars(root);
    window.scrollTo({ top: 0, behavior: 'instant' });
}

const HSCROLL_SELECTOR = '.subtabs-bar, .preset-chips';
const hscrollSyncMap = new WeakMap();
const hscrollResizeObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver((entries) => {
        for (const entry of entries) {
            const el = entry.target;
            if (!el.isConnected) {
                hscrollResizeObserver.unobserve(el);
                continue;
            }
            const sync = hscrollSyncMap.get(el);
            if (sync) sync();
        }
    })
    : null;

function centerActiveTab(el, instant = false) {
    if (!el.classList.contains('subtabs-bar')) return;
    const active = el.querySelector('.subtab-btn.active');
    if (!active || el.scrollWidth <= el.clientWidth + 2) return;
    const elRect = el.getBoundingClientRect();
    const actRect = active.getBoundingClientRect();
    const activeLeftInScroll = (actRect.left - elRect.left) + el.scrollLeft;
    const target = activeLeftInScroll - (el.clientWidth - actRect.width) / 2;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const clamped = Math.max(0, Math.min(maxScroll, Math.round(target)));
    if (Math.abs(el.scrollLeft - clamped) > 2) {
        el.scrollTo({ left: clamped, behavior: instant ? 'auto' : 'smooth' });
    }
}

function enhanceHorizontalScrollBars(root) {
    if (!root) return;
    root.querySelectorAll(HSCROLL_SELECTOR).forEach((el) => {
        if (el.parentElement?.classList.contains('hscroll-wrap')) {
            const existingSync = hscrollSyncMap.get(el);
            if (existingSync) existingSync();
            return;
        }
        const parent = el.parentElement;
        if (!parent) return;

        const wrap = document.createElement('div');
        wrap.className = 'hscroll-wrap' + (el.classList.contains('subtabs-bar') ? ' is-subtabs' : '');

        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'hscroll-btn hscroll-prev';
        prevBtn.tabIndex = -1;
        prevBtn.setAttribute('aria-label', L('Scorri a sinistra', 'Scroll left', 'Desplazar a la izquierda'));
        prevBtn.textContent = '‹';

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'hscroll-btn hscroll-next';
        nextBtn.tabIndex = -1;
        nextBtn.setAttribute('aria-label', L('Scorri a destra', 'Scroll right', 'Desplazar a la derecha'));
        nextBtn.textContent = '›';

        parent.insertBefore(wrap, el);
        wrap.appendChild(prevBtn);
        wrap.appendChild(el);
        wrap.appendChild(nextBtn);

        const sync = () => {
            const maxScroll = el.scrollWidth - el.clientWidth;
            const overflows = maxScroll > 4;
            wrap.classList.toggle('can-left', overflows && el.scrollLeft > 4);
            wrap.classList.toggle('can-right', overflows && el.scrollLeft < maxScroll - 4);
        };
        hscrollSyncMap.set(el, sync);

        let scrollRaf = 0;
        el.addEventListener('scroll', () => {
            if (scrollRaf) return;
            scrollRaf = requestAnimationFrame(() => {
                scrollRaf = 0;
                sync();
            });
        }, { passive: true });

        prevBtn.addEventListener('click', () => {
            const step = Math.max(140, Math.round(el.clientWidth * 0.65));
            el.scrollBy({ left: -step, behavior: 'smooth' });
        });
        nextBtn.addEventListener('click', () => {
            const step = Math.max(140, Math.round(el.clientWidth * 0.65));
            el.scrollBy({ left: step, behavior: 'smooth' });
        });

        if (el.classList.contains('subtabs-bar')) {
            let activeRaf = 0;
            const scheduleCenter = (instant = false) => {
                if (activeRaf) cancelAnimationFrame(activeRaf);
                activeRaf = requestAnimationFrame(() => {
                    activeRaf = 0;
                    centerActiveTab(el, instant);
                    sync();
                });
            };
            const tabObs = new MutationObserver(() => scheduleCenter(false));
            tabObs.observe(el, { attributes: true, attributeFilter: ['class'], subtree: true });
            scheduleCenter(true);
        }

        if (hscrollResizeObserver) {
            hscrollResizeObserver.observe(el);
        }
        requestAnimationFrame(sync);
    });
}

function setupHorizontalScrollWatcher() {
    const root = document.getElementById('module-root');
    if (!root) return;
    let mutRaf = 0;
    const obs = new MutationObserver(() => {
        if (mutRaf) return;
        mutRaf = requestAnimationFrame(() => {
            mutRaf = 0;
            enhanceHorizontalScrollBars(root);
        });
    });
    obs.observe(root, { childList: true, subtree: true });

    window.addEventListener('resize', () => {
        root.querySelectorAll(HSCROLL_SELECTOR).forEach((el) => {
            const sync = hscrollSyncMap.get(el);
            if (sync) sync();
        });
    }, { passive: true });
}

function finishSignedOutState() {
    destroyTools();
    destroyMel();
    destroyAdmin();
    setMoreSheetOpen(false);
    document.getElementById('nav-admin-item')?.classList.add('hidden');
    document.getElementById('mob-sheet-admin-tile')?.classList.add('hidden');
    clearOfflineAPICache();
    appState.user = null;
    exit2FALoginStep();
    showView('auth-view');
    const pwEl = document.getElementById('login-password');
    if (pwEl) pwEl.value = '';
}

async function handleLogout() {
    try {
        await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
        // ignore
    }
    finishSignedOutState();
}

function clearOfflineAPICache() {
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_API_CACHE' });
    }
}

function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController) {
            toast(L(
                'Nuova versione pronta — ricarica per aggiornare',
                'New version ready — reload to update',
                'Nueva versión lista — recarga para actualizar'
            ), 'ok');
        }
    });
}

function setupOfflineStatus() {
    const banner = document.getElementById('offline-banner');
    const txt = document.getElementById('offline-banner-text');
    let isOfflineUI = false;

    const syncBanner = (offline) => {
        isOfflineUI = offline;
        if (!banner) return;
        if (txt) {
            txt.textContent = L(
                'MODALITÀ OFFLINE · UTILITIES & MEL/DD OPERATIVI · DATI IN SOLA LETTURA DA CACHE',
                'OFFLINE MODE · UTILITIES & MEL/DD ACTIVE · READ-ONLY CACHED DATA',
                'MODO OFFLINE · UTILITIES Y MEL/DD ACTIVOS · DATOS EN SOLO LECTURA DESDE CACHÉ'
            );
        }
        banner.classList.toggle('hidden', !offline);
    };

    syncBanner(!navigator.onLine);
    window.addEventListener('offline', () => syncBanner(true));
    window.addEventListener('online', () => {
        if (isOfflineUI) {
            toast(L('Connessione ripristinata', 'Connection restored', 'Conexión restablecida'), 'ok');
        }
        syncBanner(false);
    });
    window.addEventListener('avledger:offline-cache', () => syncBanner(true));
    window.addEventListener('avledger:online-fresh', () => {
        if (isOfflineUI && navigator.onLine) syncBanner(false);
    });
}

function sync2FALoginModeUI() {
    const recovery = Boolean(appState.pending2FA?.recoveryMode);
    const lbl = document.getElementById('totp-login-lbl');
    const hint = document.getElementById('totp-login-hint');
    const input = document.getElementById('totp-login-code');
    const toggle = document.getElementById('totp-toggle-recovery');
    if (lbl) {
        lbl.textContent = recovery
            ? L('CODICE DI RECUPERO (MONOUSO)', 'RECOVERY CODE (SINGLE-USE)', 'CÓDIGO DE RECUPERACIÓN (UN SOLO USO)')
            : L('CODICE 2FA (6 CIFRE)', '2FA CODE (6 DIGITS)', 'CÓDIGO 2FA (6 DÍGITOS)');
    }
    if (hint) {
        hint.textContent = recovery
            ? L('Inserisci uno dei codici di recupero salvati quando hai attivato la 2FA (es. ABCD-EFGH).', 'Enter one of the recovery codes saved when you enabled 2FA (e.g. ABCD-EFGH).', 'Introduce uno de los códigos de recuperación guardados al activar la 2FA (ej. ABCD-EFGH).')
            : L('Inserisci il codice a 6 cifre generato dalla tua app Authenticator.', 'Enter the 6-digit code from your Authenticator app.', 'Introduce el código de 6 dígitos de tu app Authenticator.');
    }
    if (input) {
        input.value = '';
        input.inputMode = recovery ? 'text' : 'numeric';
        input.autocomplete = recovery ? 'off' : 'one-time-code';
        input.placeholder = recovery ? 'XXXX-XXXX' : '000 000';
        input.focus();
    }
    if (toggle) {
        toggle.textContent = recovery
            ? L('Usa codice app a 6 cifre', 'Use 6-digit authenticator code', 'Usar código app de 6 dígitos')
            : L('Usa un codice di recupero', 'Use a recovery code', 'Usar un código de recuperación');
    }
}

function enter2FALoginStep(challengeToken, username) {
    appState.pending2FA = { token: challengeToken, username, recoveryMode: false };
    document.getElementById('auth-form')?.classList.add('hidden');
    document.getElementById('register-form')?.classList.add('hidden');
    document.getElementById('auth-mode-tabs')?.classList.add('hidden');
    document.getElementById('auth-demo-box')?.classList.add('hidden');
    document.getElementById('totp-login-form')?.classList.remove('hidden');
    const uEl = document.getElementById('totp-login-user');
    if (uEl) uEl.textContent = username || '';
    const errEl = document.getElementById('auth-error');
    const okEl = document.getElementById('auth-success');
    if (errEl) errEl.textContent = '';
    if (okEl) okEl.textContent = '';
    sync2FALoginModeUI();
}

function exit2FALoginStep() {
    appState.pending2FA = null;
    document.getElementById('totp-login-form')?.classList.add('hidden');
    const codeEl = document.getElementById('totp-login-code');
    if (codeEl) codeEl.value = '';
    const regMode = appState.registrationMode || 'closed';
    const regAllowed = regMode === 'invite' || regMode === 'approval' || regMode === 'open';
    document.getElementById('auth-mode-tabs')?.classList.toggle('hidden', !regAllowed);
    document.getElementById('auth-demo-box')?.classList.toggle('hidden', appState.demoEnabled === false);
    switchAuthTab('login');
}

function switchAuthTab(mode) {
    if (appState.pending2FA) {
        appState.pending2FA = null;
        document.getElementById('totp-login-form')?.classList.add('hidden');
    }
    const isReg = mode === 'register' && (appState.registrationMode && appState.registrationMode !== 'closed');
    document.getElementById('auth-form')?.classList.toggle('hidden', isReg);
    document.getElementById('register-form')?.classList.toggle('hidden', !isReg);
    document.querySelectorAll('[data-auth-tab]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.authTab === (isReg ? 'register' : 'login'));
    });
    const errEl = document.getElementById('auth-error');
    const okEl = document.getElementById('auth-success');
    if (errEl) errEl.textContent = '';
    if (okEl) okEl.textContent = '';
}

function bindEvents() {
    // Auth mode tabs (Login / Register)
    document.querySelectorAll('[data-auth-tab]').forEach(btn => {
        btn.addEventListener('click', () => switchAuthTab(btn.dataset.authTab));
    });

    // Login
    document.getElementById('auth-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const errEl = document.getElementById('auth-error');
        const okEl = document.getElementById('auth-success');
        errEl.textContent = '';
        if (okEl) okEl.textContent = '';

        const username = document.getElementById('login-username').value.trim();
        const password = document.getElementById('login-password').value;

        try {
            const res = await apiFetch('/api/auth/login', {
                method: 'POST',
                body: JSON.stringify({ username, password }),
            });
            if (res.requires_2fa && res.challenge_token) {
                enter2FALoginStep(res.challenge_token, res.username || username);
                return;
            }
            appState.user = res.user;
            appState.adminEmail = res.admin_email || '';
            appState.instanceDisabledModules = res.instance_disabled_modules || [];
            if (res.user.must_change_pw) {
                document.getElementById('force-old-pw').value = password;
                showView('changepw-view');
            } else {
                enterShell();
            }
        } catch (err) {
            errEl.textContent = err.message;
        }
    });

    // 2FA verification step
    document.getElementById('totp-toggle-recovery')?.addEventListener('click', () => {
        if (!appState.pending2FA) return;
        appState.pending2FA.recoveryMode = !appState.pending2FA.recoveryMode;
        const errEl = document.getElementById('auth-error');
        if (errEl) errEl.textContent = '';
        sync2FALoginModeUI();
    });
    document.getElementById('totp-login-back')?.addEventListener('click', () => {
        exit2FALoginStep();
        document.getElementById('login-password')?.focus();
    });
    document.getElementById('totp-login-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const errEl = document.getElementById('auth-error');
        const subBtn = document.getElementById('totp-login-submit');
        if (errEl) errEl.textContent = '';
        if (!appState.pending2FA?.token) {
            exit2FALoginStep();
            return;
        }
        const code = (document.getElementById('totp-login-code')?.value || '').trim();
        if (!code) return;
        if (subBtn) subBtn.disabled = true;
        try {
            const res = await apiFetch('/api/auth/login/2fa', {
                method: 'POST',
                body: JSON.stringify({
                    challenge_token: appState.pending2FA.token,
                    code,
                }),
            });
            const loginPw = document.getElementById('login-password')?.value || '';
            appState.pending2FA = null;
            document.getElementById('totp-login-form')?.classList.add('hidden');
            appState.user = res.user;
            appState.adminEmail = res.admin_email || '';
            appState.instanceDisabledModules = res.instance_disabled_modules || [];
            if (res.used_recovery_code) {
                const rem = Number(res.remaining_recovery_codes || 0);
                toast(L(
                    `Accesso con codice di recupero (${rem} rimanenti). Puoi rigenerarli in Impostazioni.`,
                    `Signed in with recovery code (${rem} remaining). You can regenerate them in Settings.`,
                    `Acceso con código de recuperación (${rem} restantes). Puedes regenerarlos en Ajustes.`
                ), 'warn');
            }
            if (res.user.must_change_pw) {
                document.getElementById('force-old-pw').value = loginPw;
                showView('changepw-view');
            } else {
                enterShell();
            }
        } catch (err) {
            if (errEl) errEl.textContent = err.message;
            const codeInput = document.getElementById('totp-login-code');
            if (codeInput) {
                codeInput.select();
                codeInput.focus();
            }
        } finally {
            if (subBtn) subBtn.disabled = false;
        }
    });

    // Self-registration
    document.getElementById('register-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const errEl = document.getElementById('auth-error');
        const okEl = document.getElementById('auth-success');
        const submitBtn = document.getElementById('reg-submit-btn');
        errEl.textContent = '';
        if (okEl) okEl.textContent = '';

        const username = document.getElementById('reg-username').value.trim();
        const password = document.getElementById('reg-password').value;
        const conf = document.getElementById('reg-conf-password').value;
        if (password !== conf) {
            errEl.textContent = L('Le password non coincidono', 'Passwords do not match', 'Las contraseñas no coinciden');
            return;
        }
        const privacyAccepted = Boolean(document.getElementById('reg-privacy-accept')?.checked);
        if (!privacyAccepted) {
            errEl.textContent = L(
                "Devi confermare di aver letto l'Informativa Privacy e di avere almeno 18 anni",
                'You must confirm you have read the Privacy Notice and are at least 18 years old',
                'Debes confirmar que has leído el Aviso de Privacidad y que tienes al menos 18 años'
            );
            return;
        }

        const payload = {
            username,
            password,
            full_name: document.getElementById('reg-fullname').value.trim(),
            organization: document.getElementById('reg-org').value.trim(),
            invite_code: document.getElementById('reg-invite-code')?.value.trim().toUpperCase() || '',
            lang: getLang(),
            privacy_accepted: privacyAccepted,
            website: document.getElementById('reg-website')?.value || '',
        };

        if (submitBtn) submitBtn.disabled = true;
        try {
            const res = await apiFetch('/api/auth/register', {
                method: 'POST',
                body: JSON.stringify(payload),
            });
            ev.target.reset();
            if (res.pending_approval) {
                switchAuthTab('login');
                if (okEl) {
                    okEl.textContent = L(
                        "Richiesta inviata! Il tuo account verrà attivato appena approvato dall'amministratore.",
                        'Request submitted! Your account will be active once approved by an administrator.',
                        '¡Solicitud enviada! Tu cuenta se activará en cuanto la apruebe un administrador.'
                    );
                }
                toast(L('Registrazione inviata in attesa di approvazione', 'Registration pending admin approval', 'Registro pendiente de aprobación'), 'ok');
            } else {
                appState.user = res.user;
                appState.adminEmail = res.admin_email || '';
                appState.instanceDisabledModules = res.instance_disabled_modules || [];
                // Clean any ?invite= query from URL after successful registration
                if (window.location.search.includes('invite=')) {
                    history.replaceState({}, '', '/');
                }
                toast(L('Account creato — benvenuto in AVLedger!', 'Account created — welcome to AVLedger!', '¡Cuenta creada — bienvenido a AVLedger!'), 'ok');
                enterShell();
            }
        } catch (err) {
            errEl.textContent = err.message;
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    });

    // Quick-fill demo credentials from login disclaimer
    document.getElementById('fill-demo-btn')?.addEventListener('click', () => {
        switchAuthTab('login');
        const u = document.getElementById('login-username');
        const p = document.getElementById('login-password');
        if (u) u.value = 'demo';
        if (p) p.value = 'demo';
        document.querySelector('#auth-form button[type="submit"]')?.focus();
    });

    // Forced first-login password change
    document.getElementById('force-changepw-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const errEl = document.getElementById('force-changepw-error');
        errEl.textContent = '';

        const oldPassword = document.getElementById('force-old-pw').value;
        const newPassword = document.getElementById('force-new-pw').value;
        const conf = document.getElementById('force-conf-pw').value;
        if (newPassword !== conf) {
            errEl.textContent = L('Le password non coincidono', 'Passwords do not match', 'Las contraseñas no coinciden');
            return;
        }
        try {
            const res = await apiFetch('/api/auth/change-password', {
                method: 'POST',
                body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
            });
            appState.user = res.user;
            toast(L('Password aggiornata', 'Password updated', 'Contraseña actualizada'), 'ok');
            enterShell();
        } catch (err) {
            errEl.textContent = err.message;
        }
    });

    // Navigation clicks
    document.querySelectorAll('[data-route]').forEach(btn => {
        btn.addEventListener('click', () => navigateTo(btn.dataset.route));
    });
    document.getElementById('mob-more-btn')?.addEventListener('click', () => {
        const isOpen = document.getElementById('mob-more-sheet')?.classList.contains('open');
        setMoreSheetOpen(!isOpen);
    });
    document.getElementById('mob-more-backdrop')?.addEventListener('click', () => setMoreSheetOpen(false));
    document.getElementById('mob-more-close')?.addEventListener('click', () => setMoreSheetOpen(false));
    document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') setMoreSheetOpen(false);
    });
    document.getElementById('sidebar-brand-home')?.addEventListener('click', () => navigateTo('hub'));
    document.getElementById('mobile-brand-home')?.addEventListener('click', () => navigateTo('hub'));
    document.getElementById('sidebar-utc-clock')?.addEventListener('click', () => {
        if (isModuleEnabled('mel')) navigateTo('mel', { tab: 'mel' });
    });
    document.getElementById('mobile-utc-clock')?.addEventListener('click', () => {
        if (isModuleEnabled('mel')) navigateTo('mel', { tab: 'mel' });
    });

    // Global Search buttons & Ctrl+K / Cmd+K shortcut
    document.getElementById('sidebar-search-btn')?.addEventListener('click', () => openGlobalSearch(ctx));
    document.getElementById('mob-search-btn')?.addEventListener('click', () => openGlobalSearch(ctx));
    document.getElementById('mob-sheet-search-btn')?.addEventListener('click', () => {
        setMoreSheetOpen(false);
        openGlobalSearch(ctx);
    });

    // Mobile quick '+' button (Logbook task or Note fallback)
    document.getElementById('mob-quick-add')?.addEventListener('click', () => {
        if (isModuleEnabled('logbook')) {
            if (appState.route === 'logbook') {
                triggerQuickNewTask(ctx);
            } else {
                navigateTo('logbook', { action: 'new' });
            }
        } else if (isModuleEnabled('notes')) {
            navigateTo('notes', { action: 'new' });
        }
    });

    // Logout
    document.getElementById('logout-btn-sidebar')?.addEventListener('click', handleLogout);
    document.getElementById('logout-btn-mobile')?.addEventListener('click', handleLogout);

    // Language, theme & privacy triggers (delegated across auth, sidebar, mobile sheet, and settings)
    document.addEventListener('click', (ev) => {
        const privBtn = ev.target?.closest?.('[data-open-privacy]');
        if (privBtn) {
            ev.preventDefault();
            ev.stopPropagation();
            openPrivacyModal();
            return;
        }
        const langBtn = ev.target?.closest?.('[data-set-lang]');
        if (langBtn) {
            ctx.setLanguage(langBtn.dataset.setLang);
            return;
        }
        const themeToggle = ev.target?.closest?.('[data-toggle-theme]');
        if (themeToggle) {
            ctx.toggleTheme();
            return;
        }
        const themeSet = ev.target?.closest?.('[data-set-theme]');
        if (themeSet) {
            const want = themeSet.dataset.setTheme;
            const style = getUIStyle();
            if (want !== getTheme()) {
                ctx.setTheme(want);
                toast(
                    `${L('Tema attivo', 'Active theme', 'Tema activo')}: ${appearanceLabel(want, style)}`,
                    'ok'
                );
            }
            return;
        }
        const presetBtn = ev.target?.closest?.('[data-set-preset]');
        if (presetBtn) {
            const [wantStyle, wantTheme] = String(presetBtn.dataset.setPreset || '').split('-');
            if ((wantStyle === 'ecam' || wantStyle === 'modern' || wantStyle === 'glass') && (wantTheme === 'dark' || wantTheme === 'day')) {
                if (wantStyle !== getUIStyle() || wantTheme !== getTheme()) {
                    ctx.setAppearance(wantTheme, wantStyle);
                    toast(
                        `${L('Tema attivo', 'Active theme', 'Tema activo')}: ${appearanceLabel(wantTheme, wantStyle)}`,
                        'ok'
                    );
                }
            }
        }
    });

    // Browser back/forward
    window.addEventListener('popstate', () => {
        if (appState.user && !appState.user.must_change_pw) {
            navigateTo(parseRouteFromPath(), {}, false);
        }
    });

    // Keyboard shortcuts: Ctrl+K / Cmd+K opens global search; ESC closes modals
    window.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
            if (appState.user && !appState.user.must_change_pw) {
                e.preventDefault();
                openGlobalSearch(ctx);
            }
            return;
        }
        if (e.key === 'Escape') closeModal();
    });
}

function enterShell() {
    updateSidebarUser();
    syncModuleVisibilityUI();
    showView('shell-view');
    navigateTo(parseRouteFromPath(), {}, false);
}

function startGlobalUTCClock() {
    const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const pad2 = (n) => String(n).padStart(2, '0');
    const tick = () => {
        const now = new Date();
        const timeStr = `${pad2(now.getUTCHours())}:${pad2(now.getUTCMinutes())}:${pad2(now.getUTCSeconds())} Z`;
        const dateStr = `${pad2(now.getUTCDate())} ${MONTHS[now.getUTCMonth()]} ${now.getUTCFullYear()}`;
        const sideT = document.getElementById('sidebar-utc-time');
        const sideD = document.getElementById('sidebar-utc-date');
        const mobT = document.getElementById('mobile-utc-time');
        if (sideT) sideT.textContent = timeStr;
        if (sideD) sideD.textContent = dateStr;
        if (mobT) mobT.textContent = timeStr;
    };
    tick();
    setInterval(tick, 1000);
}

function startPresenceHeartbeat() {
    const ping = () => {
        if (!appState.user || document.visibilityState !== 'visible') return;
        fetch('/api/auth/ping', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    };
    setInterval(ping, 60000);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') ping();
    });
}

async function loadServerFlags() {
    try {
        const res = await fetch('/api/health', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        const demoOn = data.demo_enabled !== false;
        const regMode = String(data.registration_mode || 'closed').toLowerCase();
        appState.demoEnabled = demoOn;
        appState.registrationMode = regMode;

        document.getElementById('auth-demo-box')?.classList.toggle('hidden', !demoOn);
        const regAllowed = regMode === 'invite' || regMode === 'approval' || regMode === 'open';
        document.getElementById('auth-mode-tabs')?.classList.toggle('hidden', !regAllowed);
        document.getElementById('reg-invite-wrap')?.classList.toggle('hidden', regMode !== 'invite');
        const invInput = document.getElementById('reg-invite-code');
        if (invInput) invInput.required = regMode === 'invite';
        document.getElementById('reg-approval-note')?.classList.toggle('hidden', regMode !== 'approval');

        // Support direct invite links: /?invite=AVL-XXXX-XXXX
        if (regAllowed) {
            const urlInvite = new URLSearchParams(window.location.search).get('invite');
            if (urlInvite && urlInvite.trim()) {
                if (invInput) invInput.value = urlInvite.trim().toUpperCase();
                switchAuthTab('register');
            }
        }
    } catch {
        // Offline or unreachable — leave demo & register hidden
    }
}

async function bootstrap() {
    applyAppearance(getTheme(), getUIStyle(), false);
    applyStaticI18n();
    syncThemeUI(getTheme(), getUIStyle());
    bindEvents();
    startGlobalUTCClock();
    startPresenceHeartbeat();
    registerServiceWorker();
    setupOfflineStatus();
    setupHorizontalScrollWatcher();

    const flagsPromise = loadServerFlags();
    fetchPrivacyInfo();

    try {
        const res = await apiFetch('/api/auth/me');
        appState.user = res.user;
        appState.adminEmail = res.admin_email || '';
        appState.instanceDisabledModules = res.instance_disabled_modules || [];
        await flagsPromise;
        if (res.user.must_change_pw) {
            showView('changepw-view');
        } else {
            enterShell();
        }
    } catch (err) {
        await flagsPromise;
        if (err && err.status === 401) {
            clearOfflineAPICache();
        }
        showView('auth-view');
    }
}

bootstrap();
