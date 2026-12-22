// AVLedger Offline-Ready PWA Service Worker
// Version token __APP_VERSION__ is injected automatically by the Go server from main.AppVersion.

const APP_VERSION = '__APP_VERSION__';
const STATIC_CACHE = `avledger-static-${APP_VERSION}`;
const API_CACHE = `avledger-api-${APP_VERSION}`;

const PRECACHE_ASSETS = [
    '/',
    '/manifest.json',
    '/favicon.ico',
    '/icon.svg',
    '/icons/icon-192.png',
    '/icons/wordmark-dark-480.png',
    '/icons/wordmark-light-480.png',
    '/vendor/fonts/inter-latin.woff2',
    '/vendor/fonts/inter-latin-ext.woff2',
    '/vendor/fonts/jetbrains-mono-latin.woff2',
    '/vendor/fonts/jetbrains-mono-latin-ext.woff2',
    `/css/tokens.css?v=${APP_VERSION}`,
    `/css/shell.css?v=${APP_VERSION}`,
    `/css/modules.css?v=${APP_VERSION}`,
    '/js/theme_init.js',
    `/js/app.js?v=${APP_VERSION}`,
    `/js/search.js?v=${APP_VERSION}`,
    `/js/privacy.js?v=${APP_VERSION}`,
    '/js/api.js',
    '/js/i18n.js',
    '/js/ata.js',
    '/js/tools_data.js',
    `/js/markdown.js?v=${APP_VERSION}`,
    `/js/pdf_viewer.js?v=${APP_VERSION}`,
    `/js/attachments.js?v=${APP_VERSION}`,
    `/js/modules/hub.js?v=${APP_VERSION}`,
    `/js/modules/logbook.js?v=${APP_VERSION}`,
    `/js/modules/tools.js?v=${APP_VERSION}`,
    `/js/modules/mel.js?v=${APP_VERSION}`,
    `/js/modules/notes.js?v=${APP_VERSION}`,
    `/js/modules/certs.js?v=${APP_VERSION}`,
    `/js/modules/tooling.js?v=${APP_VERSION}`,
    `/js/modules/roster.js?v=${APP_VERSION}`,
    `/js/modules/orgs.js?v=${APP_VERSION}`,
    `/js/modules/profile.js?v=${APP_VERSION}`,
    `/js/modules/admin.js?v=${APP_VERSION}`,
];

// Only read-only operational GET endpoints are cached for ramp/hangar offline consultation.
// Admin endpoints, login/logout, ping, exports, and all mutations are NEVER cached.
const CACHEABLE_API_PREFIXES = [
    '/api/auth/me',
    '/api/hub/overview',
    '/api/notes',
    '/api/tooling',
    '/api/certs',
    '/api/roster/days',
    '/api/roster/types',
    '/api/orgs',
    '/api/logbook/entries',
    '/api/logbook/stats',
    '/api/logbook/summary',
    '/api/logbook/aircraft',
    '/api/logbook/assessors',
];

function isCacheableAPI(pathname) {
    if (pathname.startsWith('/api/admin/') || pathname.includes('/export/') || pathname.includes('/attachments/')) {
        return false;
    }
    return CACHEABLE_API_PREFIXES.some(p => pathname === p || pathname.startsWith(p + '/'));
}

function isStaticAsset(pathname) {
    return (
        pathname.startsWith('/css/') ||
        pathname.startsWith('/js/') ||
        pathname.startsWith('/vendor/') ||
        pathname.startsWith('/icons/') ||
        pathname === '/manifest.json' ||
        pathname === '/icon.svg' ||
        pathname === '/favicon.ico'
    );
}

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(STATIC_CACHE)
            .then(cache => Promise.all(
                PRECACHE_ASSETS.map(url =>
                    cache.add(new Request(url, { cache: 'reload' })).catch(() => {})
                )
            ))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(
                keys
                    .filter(k => k.startsWith('avledger-') && k !== STATIC_CACHE && k !== API_CACHE)
                    .map(k => caches.delete(k))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.type === 'CLEAR_API_CACHE') {
        event.waitUntil(
            caches.keys().then(keys =>
                Promise.all(keys.filter(k => k.startsWith('avledger-api-')).map(k => caches.delete(k)))
            )
        );
    } else if (data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;
    if (url.pathname === '/sw.js') return;

    // 1. API requests MUST be checked before navigate so file exports/downloads
    //    (/api/roster/export/pdf, /api/logbook/export/pdf, .ics, .csv, backups)
    //    are never intercepted as SPA navigations or cached over '/'.
    if (url.pathname.startsWith('/api/')) {
        if (!isCacheableAPI(url.pathname)) return;
        event.respondWith(
            fetch(req)
                .then(resp => {
                    if (resp && resp.ok) {
                        const copy = resp.clone();
                        caches.open(API_CACHE).then(c => c.put(req, copy)).catch(() => {});
                    } else if (resp && resp.status === 401) {
                        caches.open(API_CACHE).then(c => c.delete(req)).catch(() => {});
                    }
                    return resp;
                })
                .catch(async () => {
                    const cached = await caches.match(req);
                    if (cached) {
                        const headers = new Headers(cached.headers);
                        headers.set('X-AVLedger-Offline-Cache', '1');
                        const body = await cached.arrayBuffer();
                        return new Response(body, {
                            status: cached.status,
                            statusText: cached.statusText,
                            headers,
                        });
                    }
                    return new Response(
                        JSON.stringify({
                            error: 'Modalità offline — questo contenuto non è ancora presente in cache.',
                            offline: true,
                        }),
                        {
                            status: 503,
                            headers: {
                                'Content-Type': 'application/json; charset=utf-8',
                                'X-AVLedger-Offline-Cache': '1',
                            },
                        }
                    );
                })
        );
        return;
    }

    // 2. SPA Navigation: Network-first, fallback to cached app shell ('/')
    if (req.mode === 'navigate') {
        event.respondWith(
            fetch(req)
                .then(resp => {
                    const ct = (resp && resp.headers && resp.headers.get('content-type')) || '';
                    if (resp && resp.ok && ct.includes('text/html')) {
                        const copy = resp.clone();
                        caches.open(STATIC_CACHE).then(c => c.put('/', copy)).catch(() => {});
                    }
                    return resp;
                })
                .catch(async () => {
                    const cached = await caches.match('/');
                    if (cached) return cached;
                    return new Response('AVLedger offline — open the app once while online to cache assets.', {
                        status: 503,
                        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
                    });
                })
        );
        return;
    }

    // 3. Static assets: Network-first with automatic cache refresh & instant offline fallback
    if (isStaticAsset(url.pathname)) {
        event.respondWith(
            fetch(req)
                .then(resp => {
                    if (resp && resp.ok) {
                        const copy = resp.clone();
                        caches.open(STATIC_CACHE).then(c => c.put(req, copy)).catch(() => {});
                    }
                    return resp;
                })
                .catch(() => caches.match(req))
        );
        return;
    }
});
