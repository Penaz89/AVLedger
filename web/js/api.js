function friendlyNonJSONError(status, rawText) {
    const txt = String(rawText || '').trim();
    const isHTML = /^<!doctype\s+html/i.test(txt) || /<html[\s>]/i.test(txt) || /<head[\s>]/i.test(txt);
    if (isHTML || !txt) {
        const lang = localStorage.getItem('avledger_lang') || 'it';
        if (status >= 500) {
            return lang === 'es'
                ? `HTTP ${status} — Error temporal del servidor o proxy/gateway`
                : lang === 'en'
                    ? `HTTP ${status} — Temporary server or proxy/gateway error`
                    : `HTTP ${status} — Errore temporaneo del server o proxy/gateway`;
        }
        return `HTTP ${status}`;
    }
    return txt.length > 260 ? `${txt.slice(0, 260)}…` : txt;
}

export async function apiFetch(url, options = {}) {
    const opts = {
        credentials: 'same-origin',
        ...options,
        headers: {
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...(options.headers || {}),
        },
    };
    let res;
    try {
        res = await fetch(url, opts);
    } catch {
        const lang = localStorage.getItem('avledger_lang') || 'it';
        const msg = lang === 'es'
            ? 'Modo offline — Utilities y MEL/DD funcionan normalmente, pero guardar requiere conexión.'
            : lang === 'en'
                ? 'Offline mode — Utilities & MEL/DD work normally, saving requires connection.'
                : 'Sei offline — Utilities e MEL/DD funzionano normalmente, ma il salvataggio richiede connessione.';
        window.dispatchEvent(new CustomEvent('avledger:offline-cache'));
        const err = new Error(msg);
        err.offline = true;
        throw err;
    }

    if (res.headers.get('X-AVLedger-Offline-Cache') === '1') {
        window.dispatchEvent(new CustomEvent('avledger:offline-cache'));
    } else if (url.startsWith('/api/')) {
        window.dispatchEvent(new CustomEvent('avledger:online-fresh'));
    }

    let data = null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
        data = await res.json();
    } else {
        const txt = await res.text();
        data = { message: res.ok ? txt : friendlyNonJSONError(res.status, txt) };
    }
    if (!res.ok) {
        let errMsg = (data && (data.error || data.message)) || `HTTP ${res.status}`;
        if (data && data.offline) {
            const lang = localStorage.getItem('avledger_lang') || 'it';
            errMsg = lang === 'es'
                ? 'Modo offline — este contenido aún no está en caché.'
                : lang === 'en'
                    ? 'Offline mode — this content is not cached yet.'
                    : 'Modalità offline — questo contenuto non è ancora presente in cache.';
        }
        const err = new Error(errMsg);
        err.status = res.status;
        if (data && data.offline) err.offline = true;
        throw err;
    }
    return data;
}

function isAndroidBrowser() {
    return /Android/i.test(navigator.userAgent || '');
}

export async function downloadFile(url, fallbackFilename = 'download') {
    const offlineMsg = () => {
        const lang = localStorage.getItem('avledger_lang') || 'it';
        return lang === 'es'
            ? 'Modo offline — la descarga de archivos requiere una conexión activa.'
            : lang === 'en'
                ? 'Offline mode — file download requires an active connection.'
                : 'Sei offline — il download del file richiede una connessione attiva.';
    };

    // On Android (Chrome / WebAPK standalone PWA / Samsung Internet / WebView),
    // synthetic blob: downloads (especially after async fetch or with rel="noopener")
    // open an empty "about:blank" screen because Android's DownloadManager only handles
    // real HTTP/HTTPS URLs cleanly. Triggering a synchronous same-origin navigation to our
    // Content-Disposition: attachment endpoint keeps the PWA on the current page and hands
    // the authenticated HTTPS download directly to Android's native DownloadManager.
    if (isAndroidBrowser() && typeof url === 'string' && !url.startsWith('blob:') && !url.startsWith('data:')) {
        if (navigator.onLine === false) {
            throw new Error(offlineMsg());
        }
        const a = document.createElement('a');
        a.href = url;
        a.download = fallbackFilename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => a.remove(), 1000);
        return fallbackFilename;
    }

    let res;
    try {
        res = await fetch(url, { credentials: 'same-origin' });
    } catch {
        throw new Error(offlineMsg());
    }

    if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
            const ct = res.headers.get('content-type') || '';
            if (ct.includes('application/json')) {
                const j = await res.json();
                msg = j.error || j.message || msg;
            } else {
                const txt = (await res.text()).trim();
                if (txt) msg = friendlyNonJSONError(res.status, txt);
            }
        } catch {
            // ignore parse error
        }
        const err = new Error(msg);
        err.status = res.status;
        throw err;
    }

    let filename = fallbackFilename;
    const cd = res.headers.get('content-disposition') || '';
    const mStar = cd.match(/filename\*=UTF-8''([^;]+)/i);
    const mPlain = cd.match(/filename="([^"]+)"|filename=([^;\s]+)/i);
    if (mStar && mStar[1]) {
        try { filename = decodeURIComponent(mStar[1]); } catch { filename = mStar[1]; }
    } else if (mPlain) {
        filename = (mPlain[1] || mPlain[2] || fallbackFilename).trim();
    }

    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(blobUrl);
    }, 60000);
    return filename;
}

export function esc(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function formatDateIT(isoDate) {
    if (!isoDate) return '—';
    const parts = String(isoDate).split('-');
    if (parts.length !== 3) return isoDate;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

export function formatHours(h) {
    const num = Number(h || 0);
    if (!num) return '0';
    return Number.isInteger(num) ? String(num) : String(Math.round(num * 100) / 100);
}

export function toast(message, type = 'info') {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    root.appendChild(el);
    setTimeout(() => {
        el.style.opacity = '0';
        el.style.transition = 'opacity 0.25s';
        setTimeout(() => el.remove(), 260);
    }, 3200);
}

export function openModal(html) {
    const root = document.getElementById('modal-root');
    root.innerHTML = `<div class="modal-overlay" id="active-modal-overlay">${html}</div>`;
    document.documentElement.classList.add('modal-open');
    document.body.classList.add('modal-open');
    const overlay = document.getElementById('active-modal-overlay');
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeModal();
    });
    return overlay;
}

export function closeModal() {
    const root = document.getElementById('modal-root');
    if (root) root.innerHTML = '';
    document.documentElement.classList.remove('modal-open');
    document.body.classList.remove('modal-open');
}
