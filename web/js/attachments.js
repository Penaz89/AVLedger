import { downloadFile, esc, openModal, closeModal, toast } from './api.js';
import { L } from './i18n.js';
import { openPdfViewer } from './pdf_viewer.js?v=__APP_VERSION__';

export function formatFileSize(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function isPDFFile(file) {
    if (!file) return false;
    return file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
}

export function isImageFile(file) {
    if (!file) return false;
    return (file.type && file.type.startsWith('image/')) || /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || '');
}

export async function triggerAttachmentDownload(url, filename, btn = null) {
    if (!url) return;
    if (btn) btn.disabled = true;
    try {
        await downloadFile(url, filename || 'attachment');
        toast(L('Allegato scaricato', 'Attachment downloaded', 'Adjunto descargado'), 'ok');
    } catch (err) {
        toast(err.message || L('Errore download allegato', 'Attachment download failed', 'Error al descargar el adjunto'), 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

export async function optimizeImageFile(file, maxBytes) {
    const ALLOWED_DIRECT = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const MAX_DIM = 2048;
    const QUALITY = 0.88;
    const SKIP_UNDER_BYTES = 1.2 * 1024 * 1024;

    if (!isImageFile(file)) {
        return { file, compressed: false, origSize: file.size };
    }
    if (file.type === 'image/svg+xml') {
        throw new Error(L('I file SVG non sono consentiti per sicurezza', 'SVG files are not allowed for security reasons', 'Los archivos SVG no están permitidos por seguridad'));
    }

    const objUrl = URL.createObjectURL(file);
    try {
        const img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error(L('Impossibile leggere questa immagine', 'Unable to decode this image', 'No se pudo leer esta imagen')));
            el.src = objUrl;
        });

        const w = img.naturalWidth || img.width || 0;
        const h = img.naturalHeight || img.height || 0;
        if (w <= 0 || h <= 0) {
            return { file, compressed: false, origSize: file.size };
        }

        if (ALLOWED_DIRECT.has(file.type) && w <= MAX_DIM && h <= MAX_DIM && file.size <= SKIP_UNDER_BYTES) {
            return { file, compressed: false, origSize: file.size };
        }

        const scale = Math.min(1, MAX_DIM / Math.max(w, h));
        const tw = Math.max(1, Math.round(w * scale));
        const th = Math.max(1, Math.round(h * scale));

        const canvas = document.createElement('canvas');
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            return { file, compressed: false, origSize: file.size };
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, tw, th);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, tw, th);

        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
        if (!blob) {
            return { file, compressed: false, origSize: file.size };
        }

        if (ALLOWED_DIRECT.has(file.type) && file.size <= maxBytes && blob.size >= file.size) {
            return { file, compressed: false, origSize: file.size };
        }

        const baseName = (file.name || 'photo').replace(/\.[^.]+$/, '');
        const outFile = new File([blob], `${baseName}.jpg`, { type: 'image/jpeg', lastModified: Date.now() });
        return { file: outFile, compressed: true, origSize: file.size };
    } finally {
        URL.revokeObjectURL(objUrl);
    }
}

export function openImageLightbox(images, startIdx = 0) {
    if (!images || images.length === 0) return;
    document.getElementById('nt-lightbox')?.remove();

    let idx = Math.max(0, Math.min(images.length - 1, startIdx));
    const overlay = document.createElement('div');
    overlay.id = 'nt-lightbox';
    overlay.className = 'nt-lightbox';
    overlay.innerHTML = `
        <div class="nt-lb-top">
            <div class="nt-lb-meta">
                <span class="nt-lb-name" id="nt-lb-name"></span>
                <span class="nt-lb-info" id="nt-lb-info"></span>
            </div>
            <div class="nt-lb-actions">
                <button type="button" class="btn-ghost btn-sm" id="nt-lb-dl">↓ ${L('SCARICA', 'DOWNLOAD', 'DESCARGAR')}</button>
                <button type="button" class="btn-icon" id="nt-lb-close" aria-label="${L('Chiudi', 'Close', 'Cerrar')}">✕</button>
            </div>
        </div>
        <div class="pdf-lb-bar nt-lb-bar">
            <div class="pdf-lb-group">
                ${images.length > 1
                    ? `<button type="button" class="btn-ghost btn-sm pdf-ctrl-btn" id="nt-lb-bar-prev" aria-label="${L('Precedente', 'Previous', 'Anterior')}">‹</button>
                       <span class="pdf-page-ind tabular" id="nt-lb-counter"></span>
                       <button type="button" class="btn-ghost btn-sm pdf-ctrl-btn" id="nt-lb-bar-next" aria-label="${L('Successiva', 'Next', 'Siguiente')}">›</button>`
                    : `<span class="dim-small mono">${L('PIZZICA O DOPPIO TAP PER ZOOM', 'PINCH OR DOUBLE-TAP TO ZOOM', 'PELLIZCA O DOBLE TOQUE PARA ZOOM')}</span>`}
            </div>
            <div class="pdf-lb-group">
                <button type="button" class="btn-ghost btn-sm pdf-ctrl-btn" id="nt-lb-zout" title="${L('Riduci zoom (-)', 'Zoom out (-)', 'Alejar (-)')}" disabled>−</button>
                <button type="button" class="btn-ghost btn-sm pdf-zoom-btn tabular active" id="nt-lb-zfit" title="${L('Adatta allo schermo (0)', 'Fit to screen (0)', 'Ajustar a pantalla (0)')}">FIT</button>
                <button type="button" class="btn-ghost btn-sm pdf-ctrl-btn" id="nt-lb-zin" title="${L('Aumenta zoom (+)', 'Zoom in (+)', 'Acercar (+)')}">+</button>
                <button type="button" class="btn-ghost btn-sm pdf-ctrl-btn" id="nt-lb-rot" title="${L('Ruota 90°', 'Rotate 90°', 'Rotar 90°')}">↻</button>
            </div>
        </div>
        <div class="nt-lb-stage" id="nt-lb-stage">
            ${images.length > 1 ? `<button type="button" class="nt-lb-nav nt-lb-prev" id="nt-lb-prev" aria-label="${L('Precedente', 'Previous', 'Anterior')}">‹</button>` : ''}
            <img id="nt-lb-img" class="nt-lb-img" alt="" draggable="false">
            ${images.length > 1 ? `<button type="button" class="nt-lb-nav nt-lb-next" id="nt-lb-next" aria-label="${L('Successiva', 'Next', 'Siguiente')}">›</button>` : ''}
        </div>
    `;
    document.body.appendChild(overlay);

    const stageEl = overlay.querySelector('#nt-lb-stage');
    const imgEl = overlay.querySelector('#nt-lb-img');
    const nameEl = overlay.querySelector('#nt-lb-name');
    const infoEl = overlay.querySelector('#nt-lb-info');
    const dlEl = overlay.querySelector('#nt-lb-dl');
    const counterEl = overlay.querySelector('#nt-lb-counter');
    const zOutBtn = overlay.querySelector('#nt-lb-zout');
    const zInBtn = overlay.querySelector('#nt-lb-zin');
    const zFitBtn = overlay.querySelector('#nt-lb-zfit');
    const rotBtn = overlay.querySelector('#nt-lb-rot');

    const MIN_SCALE = 1.0;
    const MAX_SCALE = 4.5;
    const ZOOM_STEP = 0.5;
    let scale = 1.0;
    let panX = 0;
    let panY = 0;
    let rotation = 0;

    let pinching = false;
    let pinchStartDist = 0;
    let pinchStartScale = 1.0;
    let pinchStartPanX = 0;
    let pinchStartPanY = 0;
    let pinchStartMidX = 0;
    let pinchStartMidY = 0;

    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragBaseX = 0;
    let dragBaseY = 0;
    let suppressStageClick = false;

    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let tapStartX = 0;
    let tapStartY = 0;
    let tapMoved = false;

    const clampScale = (s) => Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.round(s * 100) / 100));

    const clampPan = () => {
        if (scale <= 1.01) {
            panX = 0;
            panY = 0;
            return;
        }
        const stRect = stageEl.getBoundingClientRect();
        const baseW = imgEl.offsetWidth || stRect.width;
        const baseH = imgEl.offsetHeight || stRect.height;
        const swapped = (rotation % 180) !== 0;
        const effW = (swapped ? baseH : baseW) * scale;
        const effH = (swapped ? baseW : baseH) * scale;
        const maxX = Math.max(0, (effW - stRect.width) / 2 + 24);
        const maxY = Math.max(0, (effH - stRect.height) / 2 + 24);
        panX = Math.max(-maxX, Math.min(maxX, panX));
        panY = Math.max(-maxY, Math.min(maxY, panY));
    };

    const syncTransform = () => {
        clampPan();
        imgEl.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${scale}) rotate(${rotation}deg)`;
        stageEl.classList.toggle('is-zoomed', scale > 1.01);
        if (zOutBtn) zOutBtn.disabled = scale <= MIN_SCALE + 0.01;
        if (zInBtn) zInBtn.disabled = scale >= MAX_SCALE - 0.01;
        if (zFitBtn) {
            const isFit = scale <= 1.01;
            zFitBtn.textContent = isFit ? 'FIT' : `${Math.round(scale * 100)}%`;
            zFitBtn.classList.toggle('active', isFit);
        }
    };

    const setZoomAt = (nextScale, clientX = null, clientY = null) => {
        const prev = scale;
        const next = clampScale(nextScale);
        if (next <= 1.02) {
            scale = 1.0;
            panX = 0;
            panY = 0;
            syncTransform();
            return;
        }
        if (clientX !== null && clientY !== null) {
            const stRect = stageEl.getBoundingClientRect();
            const relX = clientX - (stRect.left + stRect.width / 2);
            const relY = clientY - (stRect.top + stRect.height / 2);
            const ratio = next / prev;
            panX = relX - (relX - panX) * ratio;
            panY = relY - (relY - panY) * ratio;
        }
        scale = next;
        syncTransform();
    };

    const resetView = () => {
        scale = 1.0;
        panX = 0;
        panY = 0;
        rotation = 0;
        syncTransform();
    };

    const render = () => {
        const cur = images[idx];
        resetView();
        imgEl.src = cur.src;
        imgEl.alt = cur.name || '';
        nameEl.textContent = cur.name || '';
        const posText = images.length > 1 ? `${idx + 1}/${images.length} · ` : '';
        infoEl.textContent = `${posText}${formatFileSize(cur.size)}`;
        if (counterEl) counterEl.textContent = `${idx + 1} / ${images.length}`;
    };

    const goPrev = () => {
        if (images.length <= 1) return;
        idx = (idx - 1 + images.length) % images.length;
        render();
    };
    const goNext = () => {
        if (images.length <= 1) return;
        idx = (idx + 1) % images.length;
        render();
    };

    dlEl?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const cur = images[idx];
        if (cur) triggerAttachmentDownload(cur.downloadUrl || cur.src, cur.name || 'photo.jpg', dlEl);
    });

    const close = () => {
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        overlay.remove();
    };

    const onKey = (ev) => {
        if (ev.key === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation();
            close();
        } else if (ev.key === '+' || ev.key === '=') {
            ev.preventDefault();
            setZoomAt(scale + ZOOM_STEP);
        } else if (ev.key === '-') {
            ev.preventDefault();
            setZoomAt(scale - ZOOM_STEP);
        } else if (ev.key === '0') {
            ev.preventDefault();
            setZoomAt(1.0);
        } else if (ev.key === 'ArrowLeft' && images.length > 1) {
            ev.preventDefault();
            goPrev();
        } else if (ev.key === 'ArrowRight' && images.length > 1) {
            ev.preventDefault();
            goNext();
        }
    };

    const onMouseMove = (ev) => {
        if (!dragging) return;
        const dx = ev.clientX - dragStartX;
        const dy = ev.clientY - dragStartY;
        if (Math.hypot(dx, dy) > 4) suppressStageClick = true;
        panX = dragBaseX + dx;
        panY = dragBaseY + dy;
        syncTransform();
    };
    const onMouseUp = () => {
        if (!dragging) return;
        dragging = false;
        stageEl.classList.remove('is-dragging');
    };

    const preventGesture = (ev) => ev.preventDefault();
    overlay.addEventListener('gesturestart', preventGesture, { passive: false });
    overlay.addEventListener('gesturechange', preventGesture, { passive: false });
    overlay.addEventListener('touchmove', (ev) => {
        if (ev.touches.length >= 2) ev.preventDefault();
    }, { passive: false });

    stageEl?.addEventListener('touchstart', (ev) => {
        if (ev.target.closest('.nt-lb-nav')) return;
        if (ev.touches.length === 2) {
            ev.preventDefault();
            const [t1, t2] = ev.touches;
            pinching = true;
            dragging = false;
            tapMoved = true;
            pinchStartDist = Math.max(10, Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY));
            pinchStartScale = scale;
            pinchStartPanX = panX;
            pinchStartPanY = panY;
            pinchStartMidX = (t1.clientX + t2.clientX) / 2;
            pinchStartMidY = (t1.clientY + t2.clientY) / 2;
        } else if (ev.touches.length === 1) {
            tapStartX = ev.touches[0].clientX;
            tapStartY = ev.touches[0].clientY;
            tapMoved = false;
            if (scale > 1.01) {
                dragging = true;
                dragStartX = ev.touches[0].clientX;
                dragStartY = ev.touches[0].clientY;
                dragBaseX = panX;
                dragBaseY = panY;
            }
        }
    }, { passive: false });

    stageEl?.addEventListener('touchmove', (ev) => {
        if (pinching && ev.touches.length === 2) {
            ev.preventDefault();
            const [t1, t2] = ev.touches;
            const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
            const midX = (t1.clientX + t2.clientX) / 2;
            const midY = (t1.clientY + t2.clientY) / 2;
            const next = clampScale(pinchStartScale * (dist / pinchStartDist));
            const stRect = stageEl.getBoundingClientRect();
            const startRelX = pinchStartMidX - (stRect.left + stRect.width / 2);
            const startRelY = pinchStartMidY - (stRect.top + stRect.height / 2);
            const curRelX = midX - (stRect.left + stRect.width / 2);
            const curRelY = midY - (stRect.top + stRect.height / 2);
            const ratio = next / Math.max(0.01, pinchStartScale);
            scale = next;
            panX = curRelX - (startRelX - pinchStartPanX) * ratio;
            panY = curRelY - (startRelY - pinchStartPanY) * ratio;
            syncTransform();
        } else if (dragging && ev.touches.length === 1) {
            ev.preventDefault();
            const dx = ev.touches[0].clientX - dragStartX;
            const dy = ev.touches[0].clientY - dragStartY;
            if (Math.hypot(dx, dy) > 8) {
                tapMoved = true;
                suppressStageClick = true;
            }
            panX = dragBaseX + dx;
            panY = dragBaseY + dy;
            syncTransform();
        } else if (ev.touches.length === 1 && !tapMoved) {
            if (Math.hypot(ev.touches[0].clientX - tapStartX, ev.touches[0].clientY - tapStartY) > 14) {
                tapMoved = true;
            }
        }
    }, { passive: false });

    stageEl?.addEventListener('touchend', (ev) => {
        if (pinching && ev.touches.length < 2) {
            pinching = false;
            suppressStageClick = true;
            if (scale <= 1.03) setZoomAt(1.0);
            lastTapTime = 0;
            return;
        }
        if (dragging && ev.touches.length === 0) {
            dragging = false;
        }
        if (!pinching && !tapMoved && ev.changedTouches?.length === 1 && !ev.target.closest('.nt-lb-nav')) {
            const now = Date.now();
            const t = ev.changedTouches[0];
            if (now - lastTapTime < 300 && Math.hypot(t.clientX - lastTapX, t.clientY - lastTapY) < 28) {
                ev.preventDefault();
                lastTapTime = 0;
                suppressStageClick = true;
                setZoomAt(scale > 1.15 ? 1.0 : 2.5, t.clientX, t.clientY);
            } else {
                lastTapTime = now;
                lastTapX = t.clientX;
                lastTapY = t.clientY;
            }
        }
    }, { passive: false });

    stageEl?.addEventListener('wheel', (ev) => {
        ev.preventDefault();
        const factor = ev.deltaY < 0 ? 1.18 : 1 / 1.18;
        setZoomAt(scale * factor, ev.clientX, ev.clientY);
    }, { passive: false });

    imgEl?.addEventListener('mousedown', (ev) => {
        if (scale <= 1.01 || ev.button !== 0) return;
        ev.preventDefault();
        dragging = true;
        suppressStageClick = false;
        dragStartX = ev.clientX;
        dragStartY = ev.clientY;
        dragBaseX = panX;
        dragBaseY = panY;
        stageEl.classList.add('is-dragging');
    });
    imgEl?.addEventListener('dblclick', (ev) => {
        ev.preventDefault();
        setZoomAt(scale > 1.15 ? 1.0 : 2.5, ev.clientX, ev.clientY);
    });

    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    overlay.querySelector('#nt-lb-close')?.addEventListener('click', close);
    zInBtn?.addEventListener('click', () => setZoomAt(scale + ZOOM_STEP));
    zOutBtn?.addEventListener('click', () => setZoomAt(scale - ZOOM_STEP));
    zFitBtn?.addEventListener('click', () => setZoomAt(1.0));
    rotBtn?.addEventListener('click', () => {
        rotation = (rotation + 90) % 360;
        panX = 0;
        panY = 0;
        syncTransform();
    });
    stageEl?.addEventListener('click', (ev) => {
        if (suppressStageClick) {
            suppressStageClick = false;
            return;
        }
        if (ev.target === ev.currentTarget && scale <= 1.01) close();
    });
    overlay.querySelector('#nt-lb-prev')?.addEventListener('click', (ev) => { ev.stopPropagation(); goPrev(); });
    overlay.querySelector('#nt-lb-next')?.addEventListener('click', (ev) => { ev.stopPropagation(); goNext(); });
    overlay.querySelector('#nt-lb-bar-prev')?.addEventListener('click', (ev) => { ev.stopPropagation(); goPrev(); });
    overlay.querySelector('#nt-lb-bar-next')?.addEventListener('click', (ev) => { ev.stopPropagation(); goNext(); });

    render();
}

export function openAttachmentViewer(attachments, clickedId, urlBuilder) {
    const list = Array.isArray(attachments) ? attachments : [];
    const target = list.find(a => Number(a.id) === Number(clickedId)) || list[0];
    if (!target) return;

    if (target.is_image) {
        const imgs = list.filter(a => a.is_image);
        const startIdx = Math.max(0, imgs.findIndex(a => Number(a.id) === Number(target.id)));
        openImageLightbox(
            imgs.map(a => ({
                id: a.id,
                src: urlBuilder(a.id, false),
                downloadUrl: urlBuilder(a.id, true),
                name: a.orig_name,
                size: a.size_bytes,
            })),
            startIdx
        );
        return;
    }

    openPdfViewer({
        url: urlBuilder(target.id, false),
        downloadUrl: urlBuilder(target.id, true),
        name: target.orig_name || 'document.pdf',
        size: target.size_bytes,
    });
}

// Opens a quick read-only modal displaying all attachments for a cert/tool (or directly opens the viewer if there's only 1).
export function openAttachmentsModal({ title, subtitle = '', attachments = [], urlBuilder, onEdit = null }) {
    const list = Array.isArray(attachments) ? attachments : [];
    if (list.length === 0) return;
    if (list.length === 1) {
        openAttachmentViewer(list, list[0].id, urlBuilder);
        return;
    }

    const imgList = list.filter(a => a.is_image);
    const pdfList = list.filter(a => !a.is_image);

    openModal(`
        <div class="modal-card" style="max-width:640px;">
            <div class="modal-header">
                <div style="min-width:0;">
                    <span class="panel-label" style="margin:0;">📎 ${esc(title)} (${list.length})</span>
                    ${subtitle ? `<div class="dim-small" style="margin-top:2px;">${esc(subtitle)}</div>` : ''}
                </div>
                <button type="button" class="btn-icon" id="att-view-close" aria-label="${L('Chiudi', 'Close', 'Cerrar')}">✕</button>
            </div>
            <div class="modal-body" id="att-view-body">
                ${imgList.length > 0 ? `
                    <div class="nt-att-photo-grid" style="margin-bottom:${pdfList.length ? '10px' : '0'};">
                        ${imgList.map(a => `
                            <div class="nt-att-photo-card">
                                <button type="button" class="nt-att-photo-open" data-att-open="${a.id}" title="${esc(a.orig_name)}">
                                    <img src="${urlBuilder(a.id, false)}" alt="${esc(a.orig_name)}" loading="lazy">
                                </button>
                                <div class="nt-att-photo-foot">
                                    <span class="nt-att-photo-cap" title="${esc(a.orig_name)}">${esc(a.orig_name)}</span>
                                    <button type="button" class="nt-att-photo-dl" data-att-dl="${a.id}" data-att-name="${esc(a.orig_name)}" title="${L('Scarica', 'Download', 'Descargar')}">↓</button>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                ` : ''}
                ${pdfList.length > 0 ? `
                    <div class="nt-att-pdf-list">
                        ${pdfList.map(a => `
                            <div class="nt-att-pdf-row">
                                <span class="badge badge-warn">PDF</span>
                                <div class="nt-att-pdf-info">
                                    <div class="nt-att-pdf-name" title="${esc(a.orig_name)}">${esc(a.orig_name)}</div>
                                    <div class="dim-small mono">${formatFileSize(a.size_bytes)}</div>
                                </div>
                                <div class="nt-att-pdf-actions">
                                    <button type="button" class="btn-primary btn-sm" data-att-open="${a.id}">${L('APRI', 'OPEN', 'ABRIR')}</button>
                                    <button type="button" class="btn-ghost btn-sm" data-att-dl="${a.id}" data-att-name="${esc(a.orig_name)}" title="${L('Scarica PDF', 'Download PDF', 'Descargar PDF')}">↓</button>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                ` : ''}
            </div>
            <div class="modal-footer">
                ${onEdit ? `<button type="button" class="btn-amber btn-sm" id="att-view-edit">✎ ${L('GESTISCI ALLEGATI', 'MANAGE ATTACHMENTS', 'GESTIONAR ADJUNTOS')}</button>` : ''}
                <button type="button" class="btn-primary btn-sm" id="att-view-done">${L('CHIUDI', 'CLOSE', 'CERRAR')}</button>
            </div>
        </div>
    `);

    document.getElementById('att-view-close')?.addEventListener('click', closeModal);
    document.getElementById('att-view-done')?.addEventListener('click', closeModal);
    document.getElementById('att-view-edit')?.addEventListener('click', () => {
        closeModal();
        onEdit?.();
    });

    const body = document.getElementById('att-view-body');
    body?.querySelectorAll('[data-att-open]').forEach(btn => {
        btn.addEventListener('click', () => openAttachmentViewer(list, Number(btn.dataset.attOpen), urlBuilder));
    });
    body?.querySelectorAll('[data-att-dl]').forEach(btn => {
        btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const id = Number(btn.dataset.attDl);
            triggerAttachmentDownload(urlBuilder(id, true), btn.dataset.attName || 'attachment', btn);
        });
    });
}

// Renders compact, clickable attachment chips inside a Cert or Tool card.
export function renderCardAttachmentsHTML(entityId, attachments, attrPrefix = 'att') {
    const list = Array.isArray(attachments) ? attachments : [];
    if (list.length === 0) return '';
    return `
        <div class="ct-att-strip">
            ${list.map(a => `
                <div class="ct-att-chip">
                    <button type="button" class="ct-att-chip-open" data-${attrPrefix}-open-entity="${entityId}" data-${attrPrefix}-open-att="${a.id}" title="${esc(a.orig_name)} (${formatFileSize(a.size_bytes)})">
                        <span class="ct-att-chip-kind ${a.is_image ? 'is-img' : 'is-pdf'}">${a.is_image ? 'IMG' : 'PDF'}</span>
                        <span class="ct-att-chip-name">${esc(a.orig_name)}</span>
                    </button>
                    <button type="button" class="ct-att-chip-dl" data-${attrPrefix}-dl-att="${a.id}" data-${attrPrefix}-dl-name="${esc(a.orig_name)}" title="${L('Scarica', 'Download', 'Descargar')}">↓</button>
                </div>
            `).join('')}
        </div>
    `;
}

// Mounts a full attachment uploader/manager inside a Cert or Tool Create/Edit modal.
export function mountAttachmentEditor({
    container,
    initialAttachments = [],
    maxCount = 10,
    maxMB = 10,
    isDemo = false,
    urlBuilder,
    uploadUrlForId,
    deleteUrlForAttId,
    pasteScopeEl = null,
    hintIT = 'PDF certificati, foto licenza/badge o Ctrl+V screenshot',
    hintEN = 'Certificate PDFs, licence/badge photos, or Ctrl+V screenshot',
    hintES = 'PDF de certificados, fotos o captura con Ctrl+V',
}) {
    if (!container) {
        return { syncToServer: async () => ({ uploaded: 0, errors: [] }), cleanup: () => {} };
    }

    const maxBytes = maxMB * 1024 * 1024;
    const existing = (Array.isArray(initialAttachments) ? initialAttachments : []).map(a => ({ ...a }));
    const removedIds = new Set();
    const pending = []; // { key, file, origName, sizeBytes, isImage, previewUrl, compressed, origSize }
    let seq = 0;

    const uid = `att-ed-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    container.innerHTML = `
        <div class="field-group" style="margin-top:12px;">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:5px;">
                <label class="field-label" style="margin:0;">📎 ${L('ALLEGATI (PDF / FOTO)', 'ATTACHMENTS (PDF / PHOTOS)', 'ADJUNTOS (PDF / FOTOS)')}</label>
                <span class="dim-small mono tabular" id="${uid}-count">0/${maxCount}</span>
            </div>
            ${isDemo ? `
                <div class="nt-att-demo-lock">
                    🔒 ${L('Upload ed eliminazione allegati sono disabilitati sull\'account demo pubblico (puoi comunque visualizzare e scaricare gli allegati esistenti).', 'Uploading and deleting attachments are disabled on the public demo account (you can still preview and download existing files).', 'La subida y eliminación de adjuntos están deshabilitadas en la cuenta demo pública (puedes previsualizar y descargar los existentes).')}
                </div>
            ` : `
                <div class="nt-att-dropzone" id="${uid}-drop">
                    <input type="file" id="${uid}-input" class="hidden" accept="image/jpeg,image/png,image/webp,application/pdf,.pdf,.jpg,.jpeg,.png,.webp" multiple>
                    <input type="file" id="${uid}-cam" class="hidden" accept="image/*" capture="environment">
                    <div class="nt-att-drop-btns">
                        <button type="button" class="btn-ghost btn-sm" id="${uid}-pick">📎 ${L('AGGIUNGI FOTO / PDF', 'ADD PHOTO / PDF', 'AÑADIR FOTO / PDF')}</button>
                        <button type="button" class="btn-ghost btn-sm" id="${uid}-cam-btn">📷 ${L('SCATTA FOTO', 'TAKE PHOTO', 'HACER FOTO')}</button>
                    </div>
                    <div class="dim-small">${esc(L(hintIT, hintEN, hintES))} · max ${maxMB} MB</div>
                </div>
            `}
            <div id="${uid}-list" class="nt-att-editor-list"></div>
        </div>
    `;

    const countEl = document.getElementById(`${uid}-count`);
    const listEl = document.getElementById(`${uid}-list`);
    const dropEl = document.getElementById(`${uid}-drop`);
    const inputEl = document.getElementById(`${uid}-input`);
    const camEl = document.getElementById(`${uid}-cam`);
    const pickBtn = document.getElementById(`${uid}-pick`);
    const camBtn = document.getElementById(`${uid}-cam-btn`);

    const activeExisting = () => existing.filter(a => !removedIds.has(a.id));

    const renderList = () => {
        const curExisting = activeExisting();
        const total = curExisting.length + pending.length;
        if (countEl) countEl.textContent = `${total}/${maxCount}`;
        if (!listEl) return;

        if (total === 0) {
            listEl.innerHTML = '';
            return;
        }

        const existingHtml = curExisting.map(a => `
            <div class="nt-att-ed-row">
                <button type="button" class="nt-att-ed-open" data-ex-open="${a.id}" title="${esc(a.orig_name)}">
                    ${a.is_image
                        ? `<img class="nt-att-ed-thumb" src="${urlBuilder(a.id, false)}" alt="" loading="lazy">`
                        : `<span class="badge badge-warn nt-att-ed-pdf-ico">PDF</span>`}
                    <span class="nt-att-ed-info">
                        <span class="nt-att-ed-name" style="display:block;">${esc(a.orig_name)}</span>
                        <span class="dim-small mono">${formatFileSize(a.size_bytes)}</span>
                    </span>
                </button>
                <div class="nt-att-ed-actions">
                    <button type="button" class="btn-icon" data-ex-dl="${a.id}" data-ex-name="${esc(a.orig_name)}" title="${L('Scarica', 'Download', 'Descargar')}">↓</button>
                    ${!isDemo ? `<button type="button" class="btn-icon danger" data-ex-rm="${a.id}" title="${L('Rimuovi allegato', 'Remove attachment', 'Eliminar adjunto')}">✕</button>` : ''}
                </div>
            </div>
        `).join('');

        const pendingHtml = pending.map(p => `
            <div class="nt-att-ed-row is-new">
                <div class="nt-att-ed-open">
                    ${p.isImage && p.previewUrl
                        ? `<img class="nt-att-ed-thumb" src="${p.previewUrl}" alt="">`
                        : `<span class="badge badge-warn nt-att-ed-pdf-ico">PDF</span>`}
                    <span class="nt-att-ed-info">
                        <span class="nt-att-ed-name" style="display:block;">${esc(p.origName)}</span>
                        <span class="dim-small mono">${formatFileSize(p.sizeBytes)} · ${p.compressed ? L(`ottimizzata da ${formatFileSize(p.origSize)}`, `optimized from ${formatFileSize(p.origSize)}`, `optimizada de ${formatFileSize(p.origSize)}`) : L('pronto al salvataggio', 'ready to upload', 'listo para subir')}</span>
                    </span>
                </div>
                <div class="nt-att-ed-actions">
                    <button type="button" class="btn-icon danger" data-pd-rm="${p.key}" title="${L('Rimuovi', 'Remove', 'Quitar')}">✕</button>
                </div>
            </div>
        `).join('');

        listEl.innerHTML = existingHtml + pendingHtml;

        listEl.querySelectorAll('[data-ex-open]').forEach(btn => {
            btn.addEventListener('click', () => openAttachmentViewer(curExisting, Number(btn.dataset.exOpen), urlBuilder));
        });
        listEl.querySelectorAll('[data-ex-dl]').forEach(btn => {
            btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                triggerAttachmentDownload(urlBuilder(Number(btn.dataset.exDl), true), btn.dataset.exName || 'attachment', btn);
            });
        });
        listEl.querySelectorAll('[data-ex-rm]').forEach(btn => {
            btn.addEventListener('click', () => {
                removedIds.add(Number(btn.dataset.exRm));
                renderList();
            });
        });
        listEl.querySelectorAll('[data-pd-rm]').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = pending.findIndex(x => x.key === btn.dataset.pdRm);
                if (idx >= 0) {
                    if (pending[idx].previewUrl) URL.revokeObjectURL(pending[idx].previewUrl);
                    pending.splice(idx, 1);
                    renderList();
                }
            });
        });
    };

    const addFiles = async (fileList) => {
        if (isDemo || !fileList || fileList.length === 0) return;
        for (const raw of Array.from(fileList)) {
            if (activeExisting().length + pending.length >= maxCount) {
                toast(L(`Limite massimo di ${maxCount} allegati raggiunto`, `Maximum of ${maxCount} attachments reached`, `Límite máximo de ${maxCount} adjuntos alcanzado`), 'warn');
                break;
            }
            const img = isImageFile(raw);
            const pdf = isPDFFile(raw);
            if (!img && !pdf) {
                toast(L(`Formato non supportato: ${raw.name}`, `Unsupported format: ${raw.name}`, `Formato no compatible: ${raw.name}`), 'error');
                continue;
            }
            try {
                let finalFile = raw;
                let compressed = false;
                let origSize = raw.size;
                if (img) {
                    const opt = await optimizeImageFile(raw, maxBytes);
                    finalFile = opt.file;
                    compressed = opt.compressed;
                    origSize = opt.origSize;
                }
                if (finalFile.size > maxBytes) {
                    toast(L(`${finalFile.name} supera il limite di ${maxMB} MB`, `${finalFile.name} exceeds the ${maxMB} MB limit`, `${finalFile.name} supera el límite de ${maxMB} MB`), 'error');
                    continue;
                }
                pending.push({
                    key: `p${++seq}`,
                    file: finalFile,
                    origName: finalFile.name || (pdf ? 'document.pdf' : 'photo.jpg'),
                    sizeBytes: finalFile.size,
                    isImage: img,
                    previewUrl: img ? URL.createObjectURL(finalFile) : '',
                    compressed,
                    origSize,
                });
            } catch (err) {
                toast(err.message || L('Errore preparazione file', 'Failed to prepare file', 'Error al preparar archivo'), 'error');
            }
        }
        renderList();
    };

    pickBtn?.addEventListener('click', () => inputEl?.click());
    camBtn?.addEventListener('click', () => camEl?.click());
    inputEl?.addEventListener('change', async () => {
        if (inputEl.files?.length) {
            await addFiles(inputEl.files);
            inputEl.value = '';
        }
    });
    camEl?.addEventListener('change', async () => {
        if (camEl.files?.length) {
            await addFiles(camEl.files);
            camEl.value = '';
        }
    });

    if (dropEl && !isDemo) {
        dropEl.addEventListener('dragover', (ev) => {
            ev.preventDefault();
            dropEl.classList.add('dragover');
        });
        dropEl.addEventListener('dragleave', () => dropEl.classList.remove('dragover'));
        dropEl.addEventListener('drop', async (ev) => {
            ev.preventDefault();
            dropEl.classList.remove('dragover');
            if (ev.dataTransfer?.files?.length) {
                await addFiles(ev.dataTransfer.files);
            }
        });
    }

    const onPaste = async (ev) => {
        if (isDemo || !container.isConnected) return;
        const items = ev.clipboardData?.items;
        if (!items || items.length === 0) return;
        const pasted = [];
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        for (const it of Array.from(items)) {
            if (it.kind !== 'file') continue;
            const f = it.getAsFile();
            if (!f) continue;
            if (!isImageFile(f) && !isPDFFile(f)) continue;
            if (!f.name || /^image\.(png|jpe?g|webp)$/i.test(f.name)) {
                const ext = f.type === 'image/jpeg' ? '.jpg' : f.type === 'image/webp' ? '.webp' : f.type === 'application/pdf' ? '.pdf' : '.png';
                pasted.push(new File([f], `screenshot_${stamp}${ext}`, { type: f.type || 'image/png', lastModified: Date.now() }));
            } else {
                pasted.push(f);
            }
        }
        if (pasted.length > 0) {
            ev.preventDefault();
            await addFiles(pasted);
            toast(L('Screenshot incollato negli allegati', 'Screenshot pasted to attachments', 'Captura pegada en adjuntos'), 'ok');
        }
    };

    const pasteTarget = pasteScopeEl || container;
    if (!isDemo && pasteTarget) {
        pasteTarget.addEventListener('paste', onPaste);
    }

    const cleanup = () => {
        if (!isDemo && pasteTarget) {
            pasteTarget.removeEventListener('paste', onPaste);
        }
        for (const p of pending) {
            if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
        }
    };

    const syncToServer = async (entityId) => {
        const errors = [];
        let uploaded = 0;

        for (const attId of Array.from(removedIds)) {
            try {
                const res = await fetch(deleteUrlForAttId(attId), {
                    method: 'DELETE',
                    credentials: 'same-origin',
                });
                if (!res.ok) {
                    const d = await res.json().catch(() => ({}));
                    throw new Error(d.error || `HTTP ${res.status}`);
                }
            } catch (err) {
                errors.push(err.message);
            }
        }

        for (const p of pending) {
            try {
                const fd = new FormData();
                fd.append('file', p.file, p.origName);
                const res = await fetch(uploadUrlForId(entityId), {
                    method: 'POST',
                    credentials: 'same-origin',
                    body: fd,
                });
                const d = await res.json().catch(() => ({}));
                if (!res.ok) {
                    throw new Error(d.error || `HTTP ${res.status}`);
                }
                uploaded++;
            } catch (err) {
                errors.push(`${p.origName}: ${err.message}`);
            }
        }

        return { uploaded, errors };
    };

    renderList();
    return { syncToServer, cleanup };
}
