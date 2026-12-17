import { downloadFile, esc, toast } from './api.js';
import { L } from './i18n.js';

const PDFJS_MODULE_URL = '/vendor/pdfjs/pdf.min.mjs';
const PDFJS_WORKER_URL = '/vendor/pdfjs/pdf.worker.min.mjs';

let pdfjsPromise = null;

async function loadPdfJs() {
    if (!pdfjsPromise) {
        pdfjsPromise = import(PDFJS_MODULE_URL).then((mod) => {
            if (mod?.GlobalWorkerOptions) {
                mod.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
            }
            return mod;
        }).catch((err) => {
            pdfjsPromise = null;
            throw err;
        });
    }
    return pdfjsPromise;
}

function formatFileSize(bytes) {
    const n = Number(bytes || 0);
    if (!n) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function triggerBlobDownload(blob, filename) {
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename || 'document.pdf';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(blobUrl);
    }, 60000);
}

/**
 * Opens a self-hosted PDF.js multi-page viewer inside a full-screen lightbox overlay.
 * Works uniformly across Desktop, iOS PWA, and Android PWA without leaving the app.
 *
 * @param {{ url: string, downloadUrl?: string, name?: string, size?: number }} opts
 */
export async function openPdfViewer(opts) {
    const url = opts?.url;
    if (!url) return;
    const downloadUrl = opts.downloadUrl || url;
    const fileName = opts.name || 'document.pdf';
    const fileSize = Number(opts.size || 0);

    document.getElementById('avl-pdf-viewer')?.remove();

    const overlay = document.createElement('div');
    overlay.id = 'avl-pdf-viewer';
    overlay.className = 'nt-lightbox pdf-lightbox';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', fileName);

    overlay.innerHTML = `
        <div class="nt-lb-top pdf-lb-top">
            <div class="nt-lb-meta">
                <span class="nt-lb-name" title="${esc(fileName)}">${esc(fileName)}</span>
                <span class="nt-lb-info" id="avl-pdf-meta">
                    ${fileSize ? `${formatFileSize(fileSize)} · ` : ''}${L('CARICAMENTO PDF...', 'LOADING PDF...', 'CARGANDO PDF...')}
                </span>
            </div>
            <div class="nt-lb-actions">
                <button type="button" class="btn-ghost btn-sm" id="avl-pdf-dl">↓ ${L('SCARICA', 'DOWNLOAD', 'DESCARGAR')}</button>
                <button type="button" class="btn-icon" id="avl-pdf-close" aria-label="${L('Chiudi', 'Close', 'Cerrar')}">✕</button>
            </div>
        </div>
        <div class="pdf-lb-bar" id="avl-pdf-bar">
            <div class="pdf-lb-group">
                <button type="button" class="btn-ghost btn-sm pdf-ctrl-btn" id="avl-pdf-prev" title="${L('Pagina precedente', 'Previous page', 'Página anterior')}" disabled>‹</button>
                <span class="pdf-page-ind tabular" id="avl-pdf-page-ind">— / —</span>
                <button type="button" class="btn-ghost btn-sm pdf-ctrl-btn" id="avl-pdf-next" title="${L('Pagina successiva', 'Next page', 'Página siguiente')}" disabled>›</button>
            </div>
            <div class="pdf-lb-group">
                <button type="button" class="btn-ghost btn-sm pdf-ctrl-btn" id="avl-pdf-zout" title="${L('Riduci zoom (-)', 'Zoom out (-)', 'Alejar (-)')}" disabled>−</button>
                <button type="button" class="btn-ghost btn-sm pdf-zoom-btn tabular" id="avl-pdf-zfit" title="${L('Adatta alla larghezza (0)', 'Fit to width (0)', 'Ajustar al ancho (0)')}" disabled>FIT</button>
                <button type="button" class="btn-ghost btn-sm pdf-ctrl-btn" id="avl-pdf-zin" title="${L('Aumenta zoom (+)', 'Zoom in (+)', 'Acercar (+)')}" disabled>+</button>
                <button type="button" class="btn-ghost btn-sm pdf-ctrl-btn" id="avl-pdf-rot" title="${L('Ruota 90° (utile per schemi)', 'Rotate 90° (handy for schematics)', 'Rotar 90° (útil para esquemas)')}" disabled>↻</button>
            </div>
        </div>
        <div class="pdf-lb-scroll" id="avl-pdf-scroll">
            <div class="pdf-lb-status" id="avl-pdf-status">
                <div class="pdf-spinner" aria-hidden="true"></div>
                <div class="mono dim-small">${L('Caricamento documento PDF...', 'Loading PDF document...', 'Cargando documento PDF...')}</div>
            </div>
            <div class="pdf-lb-pages hidden" id="avl-pdf-pages"></div>
        </div>
    `;
    document.body.appendChild(overlay);

    const metaEl = overlay.querySelector('#avl-pdf-meta');
    const scrollEl = overlay.querySelector('#avl-pdf-scroll');
    const statusEl = overlay.querySelector('#avl-pdf-status');
    const pagesEl = overlay.querySelector('#avl-pdf-pages');
    const pageIndEl = overlay.querySelector('#avl-pdf-page-ind');
    const prevBtn = overlay.querySelector('#avl-pdf-prev');
    const nextBtn = overlay.querySelector('#avl-pdf-next');
    const zOutBtn = overlay.querySelector('#avl-pdf-zout');
    const zInBtn = overlay.querySelector('#avl-pdf-zin');
    const zFitBtn = overlay.querySelector('#avl-pdf-zfit');
    const rotBtn = overlay.querySelector('#avl-pdf-rot');
    const dlBtn = overlay.querySelector('#avl-pdf-dl');
    const closeBtn = overlay.querySelector('#avl-pdf-close');

    let closed = false;
    let pdfDoc = null;
    let cachedBlob = null;
    let totalPages = 0;
    let currentPage = 1;
    let zoomMode = 'fit'; // 'fit' | 'custom'
    let zoomFactor = 1.0; // multiplier over fit-to-width when custom, or actual scale
    let rotation = 0;
    let basePageWidths = [];
    let basePageHeights = [];
    let pageSlots = [];
    let activeRenderTasks = new Map();
    let renderedKey = new Map();
    let io = null;
    let resizeTimer = null;
    let scrollRaf = 0;
    let wheelTimer = null;
    let pinching = false;
    let pinchStartDist = 0;
    let pinchStartZoom = 1.0;
    let pinchLastZoom = 1.0;
    let pinchMidX = 0;
    let pinchMidY = 0;
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let tapStartX = 0;
    let tapStartY = 0;
    let tapMoved = false;

    const MIN_ZOOM = 0.5;
    const MAX_ZOOM = 3.5;
    const ZOOM_STEP = 0.25;

    const clampZoom = (z) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(z * 100) / 100));
    const currentZoomValue = () => (zoomMode === 'fit' ? 1.0 : zoomFactor);

    const cancelAllRenders = () => {
        for (const task of activeRenderTasks.values()) {
            try { task.cancel(); } catch { /* ignore */ }
        }
        activeRenderTasks.clear();
    };

    const cleanup = () => {
        if (closed) return;
        closed = true;
        cancelAllRenders();
        if (io) {
            io.disconnect();
            io = null;
        }
        clearTimeout(resizeTimer);
        clearTimeout(wheelTimer);
        if (scrollRaf) cancelAnimationFrame(scrollRaf);
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', onResize);
        if (pdfDoc) {
            try { pdfDoc.destroy(); } catch { /* ignore */ }
            pdfDoc = null;
        }
        cachedBlob = null;
        overlay.remove();
    };

    const computeFitScale = (pageIdx) => {
        const containerW = Math.max(260, (scrollEl?.clientWidth || window.innerWidth) - 24);
        const maxDisplayW = Math.min(containerW, 1120);
        const w = basePageWidths[pageIdx] || 595;
        return maxDisplayW / w;
    };

    const computePageScale = (pageIdx) => {
        const fit = computeFitScale(pageIdx);
        return zoomMode === 'fit' ? fit : fit * zoomFactor;
    };

    const updateToolbar = () => {
        const enabled = totalPages > 0;
        if (pageIndEl) pageIndEl.textContent = enabled ? `${currentPage} / ${totalPages}` : '— / —';
        if (prevBtn) prevBtn.disabled = !enabled || currentPage <= 1;
        if (nextBtn) nextBtn.disabled = !enabled || currentPage >= totalPages;
        if (zOutBtn) zOutBtn.disabled = !enabled || (zoomMode === 'custom' && zoomFactor <= MIN_ZOOM + 0.01);
        if (zInBtn) zInBtn.disabled = !enabled || zoomFactor >= MAX_ZOOM - 0.01;
        if (zFitBtn) {
            zFitBtn.disabled = !enabled;
            zFitBtn.textContent = zoomMode === 'fit' ? 'FIT' : `${Math.round(zoomFactor * 100)}%`;
            zFitBtn.classList.toggle('active', zoomMode === 'fit');
        }
        if (rotBtn) rotBtn.disabled = !enabled;
        if (metaEl && enabled) {
            const szPart = fileSize ? `${formatFileSize(fileSize)} · ` : '';
            const pgLbl = totalPages === 1
                ? L('1 pagina', '1 page', '1 página')
                : L(`${totalPages} pagine`, `${totalPages} pages`, `${totalPages} páginas`);
            metaEl.textContent = `${szPart}${pgLbl}`;
        }
    };

    const renderPageCanvas = async (pageNum) => {
        if (closed || !pdfDoc) return;
        const slot = pageSlots[pageNum - 1];
        if (!slot) return;

        const scale = computePageScale(pageNum - 1);
        const key = `${scale.toFixed(3)}@${rotation}`;
        if (renderedKey.get(pageNum) === key) return;

        const prevTask = activeRenderTasks.get(pageNum);
        if (prevTask) {
            try { prevTask.cancel(); } catch { /* ignore */ }
            activeRenderTasks.delete(pageNum);
        }

        try {
            const page = await pdfDoc.getPage(pageNum);
            if (closed) return;

            const effectiveRot = ((page.rotate || 0) + rotation) % 360;
            const viewport = page.getViewport({ scale, rotation: effectiveRot });
            // Keep HiDPI sharp while capping total canvas pixels for iOS Safari memory safety
            let dpr = Math.min(window.devicePixelRatio || 1, 2.25);
            const maxPixels = 10_000_000; // ~40 MB RGBA ceiling per page canvas
            const rawPixels = viewport.width * viewport.height * dpr * dpr;
            if (rawPixels > maxPixels) {
                dpr = Math.max(1, Math.sqrt(maxPixels / Math.max(1, viewport.width * viewport.height)));
            }

            const cssW = Math.max(1, Math.round(viewport.width));
            const cssH = Math.max(1, Math.round(viewport.height));
            slot.style.width = `${cssW}px`;
            slot.style.height = `${cssH}px`;

            let canvas = slot.querySelector('canvas');
            if (!canvas) {
                canvas = document.createElement('canvas');
                canvas.className = 'pdf-page-canvas';
                slot.appendChild(canvas);
            }
            canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
            canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
            canvas.style.width = `${cssW}px`;
            canvas.style.height = `${cssH}px`;

            const ctx2d = canvas.getContext('2d', { alpha: false });
            if (!ctx2d) return;
            ctx2d.fillStyle = '#FFFFFF';
            ctx2d.fillRect(0, 0, canvas.width, canvas.height);

            const renderTask = page.render({
                canvasContext: ctx2d,
                viewport,
                transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
            });
            activeRenderTasks.set(pageNum, renderTask);
            await renderTask.promise;
            activeRenderTasks.delete(pageNum);
            renderedKey.set(pageNum, key);
            slot.classList.add('is-rendered');
        } catch (err) {
            activeRenderTasks.delete(pageNum);
            if (err && err.name === 'RenderingCancelledException') return;
        }
    };

    const syncSlotSizes = () => {
        for (let i = 0; i < pageSlots.length; i++) {
            const slot = pageSlots[i];
            const scale = computePageScale(i);
            const w = Math.max(1, Math.round((basePageWidths[i] || 595) * scale));
            const h = Math.max(1, Math.round((basePageHeights[i] || 842) * scale));
            slot.style.width = `${w}px`;
            slot.style.height = `${h}px`;
        }
    };

    const refreshBaseDimensions = async () => {
        basePageWidths = new Array(totalPages);
        basePageHeights = new Array(totalPages);
        const firstPage = await pdfDoc.getPage(1);
        const firstVp = firstPage.getViewport({ scale: 1, rotation: ((firstPage.rotate || 0) + rotation) % 360 });
        for (let i = 0; i < totalPages; i++) {
            basePageWidths[i] = firstVp.width;
            basePageHeights[i] = firstVp.height;
        }
        // Check remaining pages asynchronously in case document mixes portrait & landscape sheets
        for (let p = 2; p <= totalPages; p++) {
            if (closed || !pdfDoc) return;
            try {
                const pg = await pdfDoc.getPage(p);
                const vp = pg.getViewport({ scale: 1, rotation: ((pg.rotate || 0) + rotation) % 360 });
                basePageWidths[p - 1] = vp.width;
                basePageHeights[p - 1] = vp.height;
                const slot = pageSlots[p - 1];
                if (slot) {
                    const sc = computePageScale(p - 1);
                    slot.style.width = `${Math.max(1, Math.round(vp.width * sc))}px`;
                    slot.style.height = `${Math.max(1, Math.round(vp.height * sc))}px`;
                }
            } catch {
                // keep default dimensions
            }
        }
    };

    const rerenderVisible = () => {
        if (closed || !pdfDoc) return;
        cancelAllRenders();
        renderedKey.clear();
        syncSlotSizes();
        updateToolbar();
        const scTop = scrollEl.scrollTop;
        const scBottom = scTop + scrollEl.clientHeight;
        for (let i = 0; i < pageSlots.length; i++) {
            const slot = pageSlots[i];
            const top = slot.offsetTop;
            const bottom = top + slot.offsetHeight;
            if (bottom >= scTop - 350 && top <= scBottom + 350) {
                renderPageCanvas(i + 1);
            }
        }
    };

    const applyZoom = (nextZoom, anchorClientX = null, anchorClientY = null, snapFit = false) => {
        if (closed || !pdfDoc || !scrollEl) return;
        const prevZoom = currentZoomValue();
        const clamped = clampZoom(nextZoom);
        const ratio = clamped / Math.max(0.01, prevZoom);

        const rect = scrollEl.getBoundingClientRect();
        const vx = anchorClientX !== null ? (anchorClientX - rect.left) : scrollEl.clientWidth / 2;
        const vy = anchorClientY !== null ? (anchorClientY - rect.top) : scrollEl.clientHeight / 2;
        const contentX = scrollEl.scrollLeft + vx;
        const contentY = scrollEl.scrollTop + vy;

        if (snapFit && Math.abs(clamped - 1.0) < 0.04) {
            zoomMode = 'fit';
            zoomFactor = 1.0;
        } else {
            zoomMode = 'custom';
            zoomFactor = clamped;
        }

        syncSlotSizes();
        scrollEl.scrollLeft = Math.max(0, Math.round(contentX * ratio - vx));
        scrollEl.scrollTop = Math.max(0, Math.round(contentY * ratio - vy));
        rerenderVisible();
    };

    const scrollToPage = (pageNum) => {
        const clamped = Math.max(1, Math.min(totalPages, pageNum));
        const slot = pageSlots[clamped - 1];
        if (!slot) return;
        currentPage = clamped;
        updateToolbar();
        slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
        renderPageCanvas(clamped);
    };

    const updateCurrentPageFromScroll = () => {
        if (!pageSlots.length || !scrollEl) return;
        const mid = scrollEl.scrollTop + scrollEl.clientHeight * 0.35;
        let best = 1;
        for (let i = 0; i < pageSlots.length; i++) {
            if (pageSlots[i].offsetTop <= mid) {
                best = i + 1;
            } else {
                break;
            }
        }
        if (best !== currentPage) {
            currentPage = best;
            updateToolbar();
        }
    };

    const onResize = () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            if (!closed && pdfDoc && zoomMode === 'fit') {
                rerenderVisible();
            }
        }, 180);
    };

    const onKey = (ev) => {
        if (ev.key === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation();
            cleanup();
        } else if (ev.key === '+' || ev.key === '=') {
            if (totalPages > 0) {
                ev.preventDefault();
                applyZoom(currentZoomValue() + ZOOM_STEP);
            }
        } else if (ev.key === '-') {
            if (totalPages > 0) {
                ev.preventDefault();
                applyZoom(currentZoomValue() - ZOOM_STEP);
            }
        } else if (ev.key === '0') {
            if (totalPages > 0) {
                ev.preventDefault();
                zoomMode = 'fit';
                zoomFactor = 1.0;
                rerenderVisible();
            }
        } else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') {
            if (totalPages > 1 && currentPage > 1) {
                ev.preventDefault();
                scrollToPage(currentPage - 1);
            }
        } else if (ev.key === 'ArrowRight' || ev.key === 'PageDown') {
            if (totalPages > 1 && currentPage < totalPages) {
                ev.preventDefault();
                scrollToPage(currentPage + 1);
            }
        }
    };

    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);

    closeBtn?.addEventListener('click', cleanup);
    scrollEl?.addEventListener('scroll', () => {
        if (scrollRaf) return;
        scrollRaf = requestAnimationFrame(() => {
            scrollRaf = 0;
            updateCurrentPageFromScroll();
        });
    }, { passive: true });

    prevBtn?.addEventListener('click', () => scrollToPage(currentPage - 1));
    nextBtn?.addEventListener('click', () => scrollToPage(currentPage + 1));
    zInBtn?.addEventListener('click', () => applyZoom(currentZoomValue() + ZOOM_STEP));
    zOutBtn?.addEventListener('click', () => applyZoom(currentZoomValue() - ZOOM_STEP));
    zFitBtn?.addEventListener('click', () => {
        zoomMode = 'fit';
        zoomFactor = 1.0;
        rerenderVisible();
    });

    // Block browser-level page pinch zoom anywhere inside the viewer overlay (iOS Safari + Firefox/Chrome Android)
    const preventGesture = (ev) => ev.preventDefault();
    overlay.addEventListener('gesturestart', preventGesture, { passive: false });
    overlay.addEventListener('gesturechange', preventGesture, { passive: false });
    overlay.addEventListener('touchmove', (ev) => {
        if (ev.touches.length >= 2) ev.preventDefault();
    }, { passive: false });

    // Smooth 2-finger pinch-to-zoom + double-tap zoom synced with +/-/FIT controls
    scrollEl?.addEventListener('touchstart', (ev) => {
        if (totalPages <= 0) return;
        if (ev.touches.length === 2) {
            ev.preventDefault();
            const [t1, t2] = ev.touches;
            pinching = true;
            tapMoved = true;
            pinchStartDist = Math.max(10, Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY));
            pinchStartZoom = currentZoomValue();
            pinchLastZoom = pinchStartZoom;
            pinchMidX = (t1.clientX + t2.clientX) / 2;
            pinchMidY = (t1.clientY + t2.clientY) / 2;

            const pagesRect = pagesEl.getBoundingClientRect();
            const originX = Math.max(0, pinchMidX - pagesRect.left);
            const originY = Math.max(0, pinchMidY - pagesRect.top);
            pagesEl.style.transformOrigin = `${originX}px ${originY}px`;
            pagesEl.classList.add('is-pinching');
        } else if (ev.touches.length === 1 && !pinching) {
            tapStartX = ev.touches[0].clientX;
            tapStartY = ev.touches[0].clientY;
            tapMoved = false;
        }
    }, { passive: false });

    scrollEl?.addEventListener('touchmove', (ev) => {
        if (pinching && ev.touches.length === 2) {
            ev.preventDefault();
            const [t1, t2] = ev.touches;
            const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
            pinchMidX = (t1.clientX + t2.clientX) / 2;
            pinchMidY = (t1.clientY + t2.clientY) / 2;
            const target = clampZoom(pinchStartZoom * (dist / pinchStartDist));
            pinchLastZoom = target;
            const liveScale = target / Math.max(0.01, pinchStartZoom);
            pagesEl.style.transform = `scale(${liveScale})`;
            if (zFitBtn) {
                zFitBtn.textContent = `${Math.round(target * 100)}%`;
                zFitBtn.classList.remove('active');
            }
        } else if (ev.touches.length === 1 && !tapMoved) {
            const dx = ev.touches[0].clientX - tapStartX;
            const dy = ev.touches[0].clientY - tapStartY;
            if (Math.hypot(dx, dy) > 14) tapMoved = true;
        }
    }, { passive: false });

    const finishPinch = (ev) => {
        if (pinching && (!ev.touches || ev.touches.length < 2)) {
            pinching = false;
            pagesEl.style.transform = '';
            pagesEl.style.transformOrigin = '';
            pagesEl.classList.remove('is-pinching');
            applyZoom(pinchLastZoom, pinchMidX, pinchMidY, true);
            lastTapTime = 0;
            return;
        }
        // Single-finger double-tap to toggle FIT <-> 180%
        if (!pinching && !tapMoved && ev.type === 'touchend' && ev.changedTouches?.length === 1 && totalPages > 0) {
            const now = Date.now();
            const t = ev.changedTouches[0];
            if (now - lastTapTime < 300 && Math.hypot(t.clientX - lastTapX, t.clientY - lastTapY) < 28) {
                ev.preventDefault();
                lastTapTime = 0;
                if (currentZoomValue() > 1.15) {
                    applyZoom(1.0, t.clientX, t.clientY, true);
                } else {
                    applyZoom(1.8, t.clientX, t.clientY, false);
                }
            } else {
                lastTapTime = now;
                lastTapX = t.clientX;
                lastTapY = t.clientY;
            }
        }
    };
    scrollEl?.addEventListener('touchend', finishPinch, { passive: false });
    scrollEl?.addEventListener('touchcancel', finishPinch, { passive: true });

    // Desktop Ctrl+Wheel / trackpad pinch zoom synced with +/-/FIT controls
    scrollEl?.addEventListener('wheel', (ev) => {
        if (!ev.ctrlKey || totalPages <= 0) return;
        ev.preventDefault();
        const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
        const target = clampZoom(currentZoomValue() * factor);
        if (Math.abs(target - currentZoomValue()) < 0.01) return;
        const prev = currentZoomValue();
        const liveScale = target / Math.max(0.01, prev);
        const pagesRect = pagesEl.getBoundingClientRect();
        pagesEl.style.transformOrigin = `${Math.max(0, ev.clientX - pagesRect.left)}px ${Math.max(0, ev.clientY - pagesRect.top)}px`;
        pagesEl.style.transform = `scale(${liveScale})`;
        if (zFitBtn) zFitBtn.textContent = `${Math.round(target * 100)}%`;
        const cx = ev.clientX;
        const cy = ev.clientY;
        clearTimeout(wheelTimer);
        wheelTimer = setTimeout(() => {
            pagesEl.style.transform = '';
            pagesEl.style.transformOrigin = '';
            applyZoom(target, cx, cy, true);
        }, 90);
    }, { passive: false });
    rotBtn?.addEventListener('click', async () => {
        if (!pdfDoc) return;
        rotation = (rotation + 90) % 360;
        await refreshBaseDimensions();
        rerenderVisible();
    });

    dlBtn?.addEventListener('click', async () => {
        dlBtn.disabled = true;
        try {
            const isAndroid = /Android/i.test(navigator.userAgent || '');
            if (cachedBlob && !isAndroid) {
                triggerBlobDownload(cachedBlob, fileName);
            } else {
                await downloadFile(downloadUrl, fileName);
            }
            toast(L('PDF scaricato', 'PDF downloaded', 'PDF descargado'), 'ok');
        } catch (err) {
            toast(err.message || L('Errore download PDF', 'PDF download failed', 'Error al descargar el PDF'), 'error');
        } finally {
            if (!closed) dlBtn.disabled = false;
        }
    });

    // Fetch PDF bytes + initialize PDF.js in parallel
    try {
        const [pdfjsLib, resp] = await Promise.all([
            loadPdfJs(),
            fetch(url, { credentials: 'same-origin' }),
        ]);
        if (closed) return;
        if (!resp.ok) {
            let msg = `HTTP ${resp.status}`;
            try {
                const ct = resp.headers.get('content-type') || '';
                if (ct.includes('application/json')) {
                    const j = await resp.json();
                    msg = j.error || j.message || msg;
                }
            } catch { /* ignore */ }
            throw new Error(msg);
        }

        const arrayBuf = await resp.arrayBuffer();
        if (closed) return;
        cachedBlob = new Blob([arrayBuf], { type: 'application/pdf' });

        const loadingTask = pdfjsLib.getDocument({
            data: new Uint8Array(arrayBuf),
            useSystemFonts: true,
            isEvalSupported: false,
        });
        pdfDoc = await loadingTask.promise;
        if (closed) {
            try { pdfDoc.destroy(); } catch { /* ignore */ }
            pdfDoc = null;
            return;
        }

        totalPages = pdfDoc.numPages || 0;
        if (totalPages <= 0) {
            throw new Error(L('Documento PDF vuoto', 'Empty PDF document', 'Documento PDF vacío'));
        }

        // Build placeholder slots for all pages
        pagesEl.innerHTML = '';
        pageSlots = [];
        const initFirstPage = await pdfDoc.getPage(1);
        const initFirstVp = initFirstPage.getViewport({ scale: 1, rotation: ((initFirstPage.rotate || 0) + rotation) % 360 });
        basePageWidths = new Array(totalPages).fill(initFirstVp.width);
        basePageHeights = new Array(totalPages).fill(initFirstVp.height);

        for (let p = 1; p <= totalPages; p++) {
            const slot = document.createElement('div');
            slot.className = 'pdf-page-slot';
            slot.dataset.page = String(p);
            const lbl = document.createElement('span');
            lbl.className = 'pdf-page-badge mono';
            lbl.textContent = `${p} / ${totalPages}`;
            slot.appendChild(lbl);
            pagesEl.appendChild(slot);
            pageSlots.push(slot);
        }

        statusEl.classList.add('hidden');
        pagesEl.classList.remove('hidden');
        syncSlotSizes();
        updateToolbar();

        // Lazy-render pages as they scroll into view
        io = new IntersectionObserver((entries) => {
            for (const entry of entries) {
                if (entry.isIntersecting) {
                    const pNum = Number(entry.target.dataset.page);
                    if (pNum > 0) renderPageCanvas(pNum);
                }
            }
        }, { root: scrollEl, rootMargin: '420px 0px' });
        pageSlots.forEach(slot => io.observe(slot));

        // Eagerly render page 1 (and 2 if present) immediately
        renderPageCanvas(1);
        if (totalPages > 1) renderPageCanvas(2);

        // Background check for mixed portrait/landscape pages
        refreshBaseDimensions();
    } catch (err) {
        if (closed) return;
        const errMsg = err?.message || L('Impossibile visualizzare questo PDF in-app', 'Unable to preview this PDF in-app', 'No se pudo previsualizar este PDF en la app');
        if (metaEl) metaEl.textContent = L('ERRORE ANTEPRIMA', 'PREVIEW ERROR', 'ERROR DE VISTA PREVIA');
        statusEl.innerHTML = `
            <div class="pdf-err-box">
                <div class="mono text-warn" style="font-size:12px; font-weight:700; margin-bottom:6px;">⚠ ${L('ANTEPRIMA NON DISPONIBILE', 'PREVIEW UNAVAILABLE', 'VISTA PREVIA NO DISPONIBLE')}</div>
                <div class="dim-small" style="margin-bottom:12px;">${esc(errMsg)}</div>
                <button type="button" class="btn-primary btn-sm" id="avl-pdf-err-dl">↓ ${L('SCARICA PDF', 'DOWNLOAD PDF', 'DESCARGAR PDF')}</button>
            </div>
        `;
        statusEl.querySelector('#avl-pdf-err-dl')?.addEventListener('click', () => dlBtn?.click());
    }
}
