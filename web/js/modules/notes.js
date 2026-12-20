import { apiFetch, downloadFile, esc, toast, openModal, closeModal } from '../api.js';
import { ATA_CHAPTERS, COMMON_AIRCRAFT, lookupATA } from '../ata.js';
import { L, getLang } from '../i18n.js';
import { renderMarkdown, toggleMarkdownTask, stripMarkdown, extractNoteLinks } from '../markdown.js?v=__APP_VERSION__';
import { openPdfViewer } from '../pdf_viewer.js?v=__APP_VERSION__';
import { parseSearchTokens, matchesSearchTokens } from '../search.js?v=__APP_VERSION__';

const STARTER_MD_NOTES = {
    it: {
        title: 'Guida rapida Markdown & Notes',
        body: `Benvenuto in **Notes & Ref**! Questa nota mostra come formattare i tuoi appunti tecnici con **Markdown**.
Puoi cliccare **MODIFICA** per vedere il testo originale oppure **eliminarla** quando non ti serve più.

## Formattazione testo
- **Grassetto**: \`**testo**\` · *Corsivo*: \`*testo*\` · ~~Barrato~~: \`~~testo~~\`
- Riferimenti e P/N in codice inline: \`AMM 32-41-11\` · \`P/N MS28775-012\`
- Link cliccabile: \`[EASA](https://www.easa.europa.eu)\` · Link ad altra nota: \`[[Titolo nota]]\` o tasto \`🔗\`

## Callout & Avvisi
> CAUTION: Usa \`>\` a inizio riga per evidenziare avvisi, note di sicurezza o handover di turno.

## Checklist interattiva
Le checklist con \`- [ ]\` sono **cliccabili direttamente** in lettura e si salvano in automatico:
- [x] Apri questa nota e guarda il risultato formattato
- [ ] Clicca questa casella per provare la checklist interattiva
- [ ] Premi \`Ctrl+F\` (o l'icona lente in alto) e prova **FILTRA** per cercare dentro la nota

## Tabelle (es. coppie / P/N / fluidi)
| Voce | Riferimento / Valore |
| --- | --- |
| Serraggio dado ruota | \`AMM 32-41-11\` |
| Fluido idraulico | \`Type IV Phosphate Ester\` |
| Verifica pressione gomme | \`Daily / Transit\` |

## Blocco codice / testo preformattato
\`\`\`
ATA 32 - LANDING GEAR
TOOLING: Torque Wrench 100-500 Nm (check calibration date)
\`\`\`

---
**Tip:** Nell'editor puoi usare la barra rapida (\`B I H • ☑ </> > ▦ 🔗\`), il tasto **\`?\`** per la legenda e **ANTEPRIMA** per controllare il risultato prima di salvare.`,
    },
    en: {
        title: 'Markdown & Notes Quick Guide',
        body: `Welcome to **Notes & Ref**! This starter note shows how to format technical notes with **Markdown**.
Click **EDIT** to inspect the raw syntax, or **delete** this note anytime once you're familiar with it.

## Text Formatting
- **Bold**: \`**text**\` · *Italic*: \`*text*\` · ~~Strikethrough~~: \`~~text~~\`
- Inline code for references & P/Ns: \`AMM 32-41-11\` · \`P/N MS28775-012\`
- Clickable link: \`[EASA](https://www.easa.europa.eu)\` · Link to another note: \`[[Note Title]]\` or \`🔗\` button

## Callouts & Cautions
> CAUTION: Start a line with \`>\` to highlight safety cautions, reminders, or shift handover notes.

## Interactive Checklists
Checklists written with \`- [ ]\` can be **ticked directly** while reading and auto-save instantly:
- [x] Open this note and inspect the rendered formatting
- [ ] Click this checkbox to test interactive checklists
- [ ] Press \`Ctrl+F\` (or the magnifying glass above) and try **FILTER** to narrow down rows inside a note

## Tables (e.g. torques / P/Ns / fluids)
| Item | Reference / Value |
| --- | --- |
| Wheel Nut Torque | \`AMM 32-41-11\` |
| Hydraulic Fluid | \`Type IV Phosphate Ester\` |
| Tire Pressure Check | \`Daily / Transit\` |

## Code / Preformatted Block
\`\`\`
ATA 32 - LANDING GEAR
TOOLING: Torque Wrench 100-500 Nm (check calibration date)
\`\`\`

---
**Tip:** In the editor, use the quick toolbar (\`B I H • ☑ </> > ▦ 🔗\`), click **\`?\`** for the inline cheatsheet, and switch to **PREVIEW** before saving.`,
    },
    es: {
        title: 'Guía rápida de Markdown y Notas',
        body: `¡Bienvenido a **Notes & Ref**! Esta nota muestra cómo dar formato a tus apuntes técnicos con **Markdown**.
Puedes pulsar **EDITAR** para ver la sintaxis original o **eliminarla** cuando ya no la necesites.

## Formato de texto
- **Negrita**: \`**texto**\` · *Cursiva*: \`*texto*\` · ~~Tachado~~: \`~~texto~~\`
- Referencias y P/N en código en línea: \`AMM 32-41-11\` · \`P/N MS28775-012\`
- Enlace clicable: \`[EASA](https://www.easa.europa.eu)\` · Enlace a otra nota: \`[[Título nota]]\` o botón \`🔗\`

## Avisos y notas destacadas
> CAUTION: Usa \`>\` al inicio de una línea para resaltar avisos de seguridad o relevos de turno.

## Checklist interactiva
Las listas con \`- [ ]\` se pueden **marcar directamente** al leer la nota y se guardan automáticamente:
- [x] Abre esta nota para ver el formato renderizado
- [ ] Haz clic en esta casilla para probar la checklist interactiva
- [ ] Pulsa \`Ctrl+F\` (o el icono de lupa arriba) y prueba **FILTRAR** dentro de la nota

## Tablas (ej. pares / P/N / fluidos)
| Elemento | Referencia / Valor |
| --- | --- |
| Par tuerca rueda | \`AMM 32-41-11\` |
| Fluido hidráulico | \`Type IV Phosphate Ester\` |
| Presión neumáticos | \`Daily / Transit\` |

## Bloque de código / texto preformateado
\`\`\`
ATA 32 - LANDING GEAR
TOOLING: Torque Wrench 100-500 Nm (check calibration date)
\`\`\`

---
**Tip:** En el editor puedes usar la barra rápida (\`B I H • ☑ </> > ▦ 🔗\`), el botón **\`?\`** para ver la chuleta y **VISTA PREVIA** antes de guardar.`,
    },
};

const normalizeStarterBody = (s) => String(s || '')
    .replace(/\r\n?/g, '\n')
    .replace(/^(\s*[-*+]\s+\[)[ xX](\])/gm, '$1 $2')
    .replace(/ · (?:Link ad altra nota|Link to another note|Enlace a otra nota): [^\n]+/g, '')
    .replace(/ 🔗`/g, '`')
    .trim();

const STARTER_TITLES = new Set(Object.values(STARTER_MD_NOTES).map(v => v.title));
const STARTER_NORM_BODIES = new Set(Object.values(STARTER_MD_NOTES).map(v => normalizeStarterBody(v.body)));

function localizeStarterNote(note) {
    if (!note || note.org_id || note.kind !== 'REF' || note.reference_code !== 'MARKDOWN') return note;
    if (!STARTER_TITLES.has(note.title) || !STARTER_NORM_BODIES.has(normalizeStarterBody(note.body))) return note;

    const target = STARTER_MD_NOTES[getLang()] || STARTER_MD_NOTES.en;
    const states = [];
    String(note.body || '').replace(/^(\s*[-*+]\s+\[)([ xX])(\])/gm, (_, _a, mark) => {
        states.push(mark.toLowerCase() === 'x');
        return '';
    });
    let idx = 0;
    const body = target.body.replace(/^(\s*[-*+]\s+\[)[ xX](\])/gm, (m, pre, post) => {
        const checked = idx < states.length ? states[idx] : m.includes('[x]');
        idx++;
        return `${pre}${checked ? 'x' : ' '}${post}`;
    });
    return { ...note, title: target.title, body };
}

function getKindMeta(kind) {
    const map = {
        NOTE: { label: 'NOTE', badgeClass: 'badge' },
        REF: { label: 'REF', badgeClass: 'badge badge-warn' },
        PN: { label: 'P/N', badgeClass: 'badge badge-ok' },
        DRAFT: { label: L('BOZZA', 'DRAFT', 'BORRADOR'), badgeClass: 'badge badge-cx' },
    };
    return map[kind] || map.NOTE;
}

const state = {
    notes: [],
    allNotes: [],
    orgs: [],
    stats: { total: 0, pinned: 0, drafts: 0, personal: 0, shared: 0 },
    savedAircraft: [],
    canUploadAttachments: true,
    maxAttachmentMB: 10,
    maxAttachmentsPerNote: 10,
    filters: {
        q: '',
        kind: 'ALL',
        scope: 'ALL', // 'ALL' | 'PERSONAL' | 'ORG:<id>'
        pinnedOnly: false,
    },
    searchTimer: null,
};

function formatFileSize(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function attachmentUrl(attId, download = false) {
    return `/api/notes/attachments/${attId}${download ? '?download=1' : ''}`;
}

async function triggerAttachmentDownload(attId, filename, btn = null) {
    if (!attId) return;
    if (btn) btn.disabled = true;
    try {
        await downloadFile(attachmentUrl(attId, true), filename || 'attachment');
        toast(
            L('Allegato scaricato', 'Attachment downloaded', 'Adjunto descargado'),
            'ok'
        );
    } catch (err) {
        toast(
            err.message || L('Errore download allegato', 'Attachment download failed', 'Error al descargar el adjunto'),
            'error'
        );
    } finally {
        if (btn) btn.disabled = false;
    }
}

function isPDFFile(file) {
    if (!file) return false;
    return file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
}

function isImageFile(file) {
    if (!file) return false;
    return (file.type && file.type.startsWith('image/')) || /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || '');
}

async function optimizeImageFile(file, maxBytes) {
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

        // Preserve screenshots & already-compact photos 100% lossless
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

        // Keep original if compression did not shrink and original is valid & within limit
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

async function uploadAttachmentFile(noteId, file) {
    const fd = new FormData();
    fd.append('file', file, file.name || 'attachment');
    const res = await fetch(`/api/notes/${noteId}/attachments`, {
        method: 'POST',
        credentials: 'same-origin',
        body: fd,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data.attachment;
}

function openImageLightbox(images, startIdx = 0) {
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
        if (cur) triggerAttachmentDownload(cur.id, cur.name || 'photo.jpg', dlEl);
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

    // Prevent browser page zoom anywhere inside photo lightbox (iOS Safari + Android)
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

    // Desktop Ctrl+Wheel / trackpad pinch + mouse drag pan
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

function getNotePool() {
    return state.allNotes.length > 0 ? state.allNotes : state.notes;
}

function getNoteIndex() {
    return getNotePool().map(raw => {
        const loc = localizeStarterNote(raw);
        return {
            id: raw.id,
            title: loc.title,
            rawTitle: raw.title,
            reference_code: raw.reference_code || '',
            kind: raw.kind || 'NOTE',
            org_id: raw.org_id || null,
            org_code: raw.org_code || '',
            org_name: raw.org_name || '',
            ata: raw.ata || '',
            reg_marks: raw.reg_marks || '',
            attachment_names: Array.isArray(raw.attachments) ? raw.attachments.map(a => a.orig_name || '').join(' ') : '',
        };
    });
}

function findAccessibleNote(noteId, rawTitle = '') {
    const pool = getNotePool();
    if (Number.isFinite(noteId) && noteId > 0) {
        const byId = pool.find(n => Number(n.id) === noteId);
        if (byId) return byId;
    }
    const q = String(rawTitle || '').trim().toLowerCase();
    if (!q) return null;
    return pool.find(n => {
        const loc = localizeStarterNote(n);
        return (
            String(loc.title || '').trim().toLowerCase() === q ||
            String(n.title || '').trim().toLowerCase() === q ||
            (n.reference_code && String(n.reference_code).trim().toLowerCase() === q)
        );
    }) || null;
}

function hasActiveFilters() {
    return Boolean(
        state.filters.q ||
        state.filters.kind !== 'ALL' ||
        (state.filters.scope && state.filters.scope !== 'ALL') ||
        state.filters.pinnedOnly
    );
}

let currentCtx = null;

export async function renderNotes(root, ctx, params = {}) {
    currentCtx = ctx;
    if (params.kind) state.filters.kind = params.kind;
    if (params.scope) state.filters.scope = params.scope;
    if (params.q !== undefined) state.filters.q = String(params.q);

    renderShell(root);
    await Promise.all([fetchNotes(Boolean(params.viewId)), fetchAircraftHints()]);

    if (params.action === 'new') {
        openNoteModal(null);
    } else if (params.viewId) {
        const hit = findAccessibleNote(Number(params.viewId));
        if (hit) openNoteViewModal(hit, '', false, [], params.highlight || '');
    }
}

async function fetchAircraftHints() {
    if (currentCtx?.isModuleEnabled && !currentCtx.isModuleEnabled('logbook')) {
        state.savedAircraft = [];
        return;
    }
    try {
        const res = await apiFetch('/api/logbook/aircraft');
        state.savedAircraft = (res.aircraft || []).map(a => a.label);
    } catch {
        // ignore
    }
}

function renderShell(root) {
    root.innerHTML = `
        <div class="header-bar">
            <div>
                <div class="header-title">NOTES &amp; REF</div>
                <div class="header-sub">${L('APPUNTI TURNO · AMM / FIM / IPC · PART NUMBERS · BOZZE LOGBOOK · NOTE TEAM', 'SHIFT HANDOVER · AMM / FIM / IPC · PART NUMBERS · LOGBOOK DRAFTS · TEAM NOTES', 'RELEVO DE TURNO · AMM / FIM / IPC · PART NUMBERS · BORRADORES LOGBOOK · NOTAS DE EQUIPO')}</div>
            </div>
            <div class="header-actions">
                <button type="button" class="btn-primary" id="nt-btn-new">${L('+ NUOVA NOTA', '+ NEW NOTE', '+ NUEVA NOTA')}</button>
            </div>
        </div>

        <div class="panel filters-panel">
            <div class="filters-row">
                <div class="filter-search-wrap">
                    <label class="field-label" for="nt-search">${L('SEARCH', 'SEARCH', 'BUSCAR')}</label>
                    <input type="text" id="nt-search" class="field-input" value="${esc(state.filters.q)}" placeholder="${L('Cerca titolo, AMM/FIM/IPC, P/N, ATA, aeromobile, allegati, organizzazione, autore...', 'Search title, AMM/FIM/IPC ref, P/N, ATA, aircraft, attachments, organization, author...', 'Buscar título, ref. AMM/FIM/IPC, P/N, ATA, aeronave, adjuntos, organización, autor...')}">
                </div>
            </div>
            <div class="filter-pills-row hidden" id="nt-scope-pills" style="margin-bottom:6px;"></div>
            <div class="filter-pills-row" id="nt-pills"></div>
        </div>

        <div class="filter-status-bar" id="nt-status-bar"></div>
        <div id="nt-grid" class="notes-grid"></div>
    `;

    document.getElementById('nt-btn-new').addEventListener('click', () => openNoteModal(null));

    const searchInput = document.getElementById('nt-search');
    searchInput.addEventListener('input', () => {
        clearTimeout(state.searchTimer);
        state.searchTimer = setTimeout(() => {
            state.filters.q = searchInput.value.trim();
            fetchNotes();
        }, 180);
    });

    renderScopePills();
    renderPills();
}

function renderScopePills() {
    const el = document.getElementById('nt-scope-pills');
    if (!el) return;
    if (!state.orgs || state.orgs.length === 0) {
        el.classList.add('hidden');
        el.innerHTML = '';
        return;
    }
    // Reset stale ORG:<id> filter if user left that org
    if (state.filters.scope.startsWith('ORG:')) {
        const id = Number(state.filters.scope.slice(4));
        if (!state.orgs.some(o => o.id === id)) {
            state.filters.scope = 'ALL';
        }
    }

    el.classList.remove('hidden');
    const sc = state.filters.scope;
    el.innerHTML = `
        <button type="button" class="toggle-btn ${sc === 'ALL' ? 'active' : ''}" data-nt-scope="ALL">${L('TUTTI GLI SPAZI', 'ALL SPACES', 'TODOS LOS ESPACIOS')}</button>
        <button type="button" class="toggle-btn ${sc === 'PERSONAL' ? 'active' : ''}" data-nt-scope="PERSONAL">🔒 ${L('PERSONALI', 'PERSONAL', 'PERSONALES')}</button>
        ${state.orgs.map(o => {
            const val = `ORG:${o.id}`;
            const lbl = o.code ? `${o.code} · ${o.name}` : o.name;
            return `<button type="button" class="toggle-btn ${sc === val ? 'active' : ''}" data-color="ok" data-nt-scope="${val}">👥 ${esc(lbl)}</button>`;
        }).join('')}
    `;

    el.querySelectorAll('[data-nt-scope]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.filters.scope = btn.dataset.ntScope;
            renderScopePills();
            fetchNotes();
        });
    });
}

function renderPills() {
    const el = document.getElementById('nt-pills');
    if (!el) return;
    const f = state.filters;
    el.innerHTML = `
        <button type="button" class="toggle-btn ${f.kind === 'ALL' ? 'active' : ''}" data-nt-kind="ALL">${L('TUTTE', 'ALL', 'TODAS')}</button>
        <button type="button" class="toggle-btn ${f.kind === 'NOTE' ? 'active' : ''}" data-nt-kind="NOTE">NOTE</button>
        <button type="button" class="toggle-btn ${f.kind === 'REF' ? 'active' : ''}" data-color="warn" data-nt-kind="REF">REF (AMM/IPC)</button>
        <button type="button" class="toggle-btn ${f.kind === 'PN' ? 'active' : ''}" data-color="ok" data-nt-kind="PN">P/N</button>
        <button type="button" class="toggle-btn ${f.kind === 'DRAFT' ? 'active' : ''}" data-color="cx" data-nt-kind="DRAFT">${L('BOZZE', 'DRAFTS', 'BORRADORES')}</button>
        <span class="filter-divider"></span>
        <button type="button" class="toggle-btn ${f.pinnedOnly ? 'active' : ''}" data-color="warn" id="nt-pin-filter">★ ${L('FISSATE', 'PINNED', 'FIJADAS')}</button>
    `;

    el.querySelectorAll('[data-nt-kind]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.filters.kind = btn.dataset.ntKind;
            renderPills();
            fetchNotes();
        });
    });

    el.querySelector('#nt-pin-filter').addEventListener('click', () => {
        state.filters.pinnedOnly = !state.filters.pinnedOnly;
        renderPills();
        fetchNotes();
    });
}

async function fetchNotes(refreshAll = false) {
    const p = new URLSearchParams();
    if (state.filters.q) p.set('q', state.filters.q);
    if (state.filters.kind !== 'ALL') p.set('kind', state.filters.kind);
    if (state.filters.scope && state.filters.scope !== 'ALL') p.set('scope', state.filters.scope);
    if (state.filters.pinnedOnly) p.set('pinned', '1');
    const filtered = hasActiveFilters();

    try {
        const [res, allRes] = await Promise.all([
            apiFetch(`/api/notes?${p.toString()}`),
            filtered && (refreshAll || state.allNotes.length === 0)
                ? apiFetch('/api/notes').catch(() => null)
                : Promise.resolve(null),
        ]);
        state.notes = res.notes || [];
        if (!filtered) {
            state.allNotes = state.notes;
        } else if (allRes && Array.isArray(allRes.notes)) {
            state.allNotes = allRes.notes;
        }
        state.orgs = res.orgs || [];
        state.stats = res.stats || { total: 0, pinned: 0, drafts: 0, personal: 0, shared: 0 };
        if (typeof res.can_upload_attachments === 'boolean') {
            state.canUploadAttachments = res.can_upload_attachments;
        }
        if (res.max_attachment_mb) state.maxAttachmentMB = Number(res.max_attachment_mb);
        if (res.max_attachments_note) state.maxAttachmentsPerNote = Number(res.max_attachments_note);
        currentCtx?.updateNotesBadge(state.stats.total || 0);
        currentCtx?.updateOrgsBadge?.(state.orgs.length);
        renderScopePills();
        renderGrid();
    } catch (err) {
        if (state.filters.scope.startsWith('ORG:')) {
            state.filters.scope = 'ALL';
            return fetchNotes(refreshAll);
        }
        toast(err.message, 'error');
    }
}

function formatShortTS(ts) {
    if (!ts) return '';
    const [dPart, tPart] = String(ts).split(' ');
    const dp = (dPart || '').split('-');
    if (dp.length !== 3) return ts;
    return `${dp[2]}/${dp[1]}/${dp[0]}${tPart ? ` ${tPart.slice(0, 5)}` : ''}`;
}

function renderGrid() {
    const statusEl = document.getElementById('nt-status-bar');
    if (statusEl) {
        const sharedPart = state.stats.shared > 0
            ? ` · 👥 ${state.stats.shared} ${L('ORG', 'ORG', 'ORG')}`
            : '';
        statusEl.innerHTML = `
            <span><strong class="text-label">${state.notes.length}</strong> ${L('visibili', 'visible', 'visibles')}</span>
            <span>${L('TOTALE', 'TOTAL', 'TOTAL')}: ${state.stats.total}${sharedPart} · ★ ${state.stats.pinned} ${L('FISSATE', 'PINNED', 'FIJADAS')} · ${state.stats.drafts} ${L('BOZZE', 'DRAFTS', 'BORRADORES')}</span>
        `;
    }

    const grid = document.getElementById('nt-grid');
    if (!grid) return;

    if (state.notes.length === 0) {
        grid.innerHTML = `
            <div class="empty-state" style="grid-column:1/-1;">
                ${L(
                    'Nessuna nota o riferimento trovato.<br>Salva qui riferimenti <strong>AMM / FIM / IPC</strong>, <strong>Part Number</strong>, appunti di fine turno o <strong>bozze</strong> personali oppure condivise con la tua organizzazione.',
                    'No notes or references found.<br>Save personal or organization-shared <strong>AMM / FIM / IPC</strong> references, <strong>Part Numbers</strong>, shift handover notes or <strong>drafts</strong>.',
                    'No se encontraron notas ni referencias.<br>Guarda aquí referencias <strong>AMM / FIM / IPC</strong>, <strong>Part Numbers</strong>, notas de relevo de turno o <strong>borradores</strong> personales o compartidos con tu organización.'
                )}
            </div>`;
        return;
    }

    const hasOrgs = state.orgs.length > 0;
    const noteIndex = getNoteIndex();

    grid.innerHTML = state.notes.map(rawNote => {
        const n = localizeStarterNote(rawNote);
        const meta = getKindMeta(n.kind);
        const isShared = Boolean(n.org_id);
        const orgTag = isShared ? (n.org_code || n.org_name || 'ORG') : '';
        return `
            <article class="note-card ${n.pinned ? 'pinned' : ''} ${isShared ? 'shared' : ''}">
                <div class="note-card-top">
                    <div class="note-badges">
                        <span class="${meta.badgeClass}">${meta.label}</span>
                        ${isShared
                            ? `<span class="badge badge-org" title="${esc(n.org_name || '')}">👥 ${esc(orgTag)}</span>`
                            : (hasOrgs ? `<span class="badge badge-dim">🔒 ${L('PERSONALE', 'PERSONAL', 'PERSONAL')}</span>` : '')}
                        ${n.ata ? `<span class="badge badge-warn">ATA ${esc(n.ata)}</span>` : ''}
                        ${n.reg_marks ? `<span class="badge">${esc(n.reg_marks)}</span>` : ''}
                        ${n.aircraft_type ? `<span class="badge badge-dim">${esc(n.aircraft_type)}</span>` : ''}
                        ${Array.isArray(n.attachments) && n.attachments.length > 0
                            ? `<span class="badge badge-att clickable" data-nt-view="${n.id}" title="${n.attachments.length} ${L(n.attachments.length === 1 ? 'allegato — clicca per aprire/scaricare' : 'allegati — clicca per aprire/scaricare', n.attachments.length === 1 ? 'attachment — click to view/download' : 'attachments — click to view/download', n.attachments.length === 1 ? 'adjunto — pulsa para ver/descargar' : 'adjuntos — pulsa para ver/descargar')}">📎 ${n.attachments.length}</span>`
                            : ''}
                    </div>
                    ${n.can_manage
                        ? `<button type="button" class="btn-icon ${n.pinned ? 'pin-active' : ''}" data-nt-pin="${n.id}" title="${n.pinned ? L('Rimuovi fissaggio', 'Unpin', 'Desfijar') : L('Fissa in alto', 'Pin to top', 'Fijar arriba')}">★</button>`
                        : (n.pinned ? `<span class="text-warn" style="font-size:13px;" title="${L('Fissata', 'Pinned', 'Fijada')}">★</span>` : '')}
                </div>

                <div class="note-card-title clickable" data-nt-view="${n.id}" title="${L('Apri vista lettura completa', 'Open full read view', 'Abrir vista de lectura completa')}">${esc(n.title)}</div>

                ${n.reference_code ? `
                    <div class="note-ref-chip">
                        <span class="note-ref-text">${esc(n.reference_code)}</span>
                        <button type="button" class="btn-ghost btn-sm" data-nt-copy="${esc(n.reference_code)}">${L('COPIA', 'COPY', 'COPIAR')}</button>
                    </div>
                ` : ''}

                ${n.body ? `<div class="note-card-body md-content">${renderMarkdown(n.body, { interactiveChecklists: n.can_edit, noteId: n.id, noteIndex })}</div>` : ''}

                <div class="note-card-foot">
                    <span class="mono dim note-card-ts" style="font-size:9.5px;">
                        ${isShared && n.author_name ? `<strong style="color:var(--text);">${esc(n.author_name)}</strong> · ` : ''}${formatShortTS(n.updated_at)}
                    </span>
                    <div class="note-card-actions">
                        <button type="button" class="btn-icon" data-nt-view="${n.id}" title="${L('Espandi nota', 'Expand note', 'Expandir nota')}">⤢</button>
                        ${!currentCtx?.isModuleEnabled || currentCtx.isModuleEnabled('logbook') ? `<button type="button" class="btn-ghost btn-sm" data-nt-tolog="${n.id}" title="${L('Crea task nel Logbook da questa nota', 'Create Logbook task from this note', 'Crear tarea en el Logbook desde esta nota')}">→ LOGBOOK</button>` : ''}
                        ${n.can_edit ? `<button type="button" class="btn-icon" data-nt-edit="${n.id}" title="${L('Modifica', 'Edit', 'Editar')}">✎</button>` : ''}
                        ${n.can_manage ? `<button type="button" class="btn-icon danger" data-nt-del="${n.id}" title="${L('Elimina', 'Delete', 'Eliminar')}">✕</button>` : ''}
                    </div>
                </div>
            </article>
        `;
    }).join('');

    grid.querySelectorAll('[data-nt-copy]').forEach(btn => {
        btn.addEventListener('click', () => {
            const val = btn.dataset.ntCopy;
            if (navigator.clipboard) {
                navigator.clipboard.writeText(val).then(() => toast(`${L('Copiato', 'Copied', 'Copiado')}: ${val}`, 'ok'));
            }
        });
    });

    grid.querySelectorAll('[data-nt-pin]').forEach(btn => {
        btn.addEventListener('click', async () => {
            try {
                await apiFetch(`/api/notes/${btn.dataset.ntPin}/pin`, { method: 'POST' });
                await fetchNotes(true);
            } catch (err) {
                toast(err.message, 'error');
            }
        });
    });

    grid.querySelectorAll('[data-nt-edit]').forEach(btn => {
        btn.addEventListener('click', () => {
            const note = state.notes.find(n => n.id === Number(btn.dataset.ntEdit));
            if (note) openNoteModal(note);
        });
    });

    grid.querySelectorAll('[data-nt-del]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const note = state.notes.find(n => n.id === Number(btn.dataset.ntDel));
            if (!note) return;
            const disp = localizeStarterNote(note);
            if (!confirm(L(`Eliminare la nota "${disp.title}"?`, `Delete note "${disp.title}"?`, `¿Eliminar la nota "${disp.title}"?`))) return;
            try {
                await apiFetch(`/api/notes/${note.id}`, { method: 'DELETE' });
                toast(L('Nota eliminata', 'Note deleted', 'Nota eliminada'), 'warn');
                await fetchNotes(true);
            } catch (err) {
                toast(err.message, 'error');
            }
        });
    });

    grid.querySelectorAll('[data-nt-view]').forEach(el => {
        el.addEventListener('click', () => {
            const note = state.notes.find(n => n.id === Number(el.dataset.ntView));
            if (note) openNoteViewModal(note);
        });
    });

    grid.querySelectorAll('.md-task-cb').forEach(cb => {
        cb.addEventListener('change', async () => {
            const noteId = Number(cb.dataset.mdNote);
            const taskIdx = Number(cb.dataset.mdTaskIdx);
            await handleToggleNoteTask(noteId, taskIdx, false);
        });
    });

    grid.querySelectorAll('.md-note-link').forEach(btn => {
        btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const target = findAccessibleNote(Number(btn.dataset.noteLink), btn.dataset.noteTitle);
            if (!target) {
                toast(L('Nota collegata eliminata o non accessibile', 'Linked note was deleted or is not accessible', 'La nota enlazada fue eliminada o no es accesible'), 'warn');
                return;
            }
            openNoteViewModal(target, '', false, []);
        });
    });

    grid.querySelectorAll('[data-nt-tolog]').forEach(btn => {
        btn.addEventListener('click', () => {
            const note = state.notes.find(n => n.id === Number(btn.dataset.ntTolog));
            if (note) sendNoteToLogbook(note);
        });
    });
}

function sendNoteToLogbook(rawNote) {
    const note = localizeStarterNote(rawNote);
    const cleanBody = stripMarkdown(note.body || '');
    const detailParts = [
        note.title,
        note.reference_code ? `IAW ${note.reference_code}` : '',
        cleanBody,
    ].filter(Boolean);
    currentCtx?.navigate('logbook', {
        prefill: {
            aircraft_type: note.aircraft_type || '',
            reg_marks: note.reg_marks || '',
            ata: note.ata || '',
            task_detail: detailParts.join(' — '),
        },
    });
}

async function handleToggleNoteTask(noteId, taskIdx, reopenView = false, navStack = []) {
    const note = findAccessibleNote(noteId);
    if (!note || !note.can_edit) return;
    const updatedBody = toggleMarkdownTask(note.body, taskIdx);
    try {
        await apiFetch(`/api/notes/${note.id}`, {
            method: 'PUT',
            body: JSON.stringify({
                org_id: note.org_id || null,
                kind: note.kind,
                title: note.title,
                reference_code: note.reference_code || '',
                ata: note.ata || '',
                aircraft_type: note.aircraft_type || '',
                reg_marks: note.reg_marks || '',
                body: updatedBody,
                pinned: Boolean(note.pinned),
            }),
        });
        await fetchNotes(true);
        if (reopenView) {
            const fresh = findAccessibleNote(noteId);
            const curFindQ = document.getElementById('nt-v-find-input')?.value || '';
            const curFilter = document.getElementById('nt-v-find-filter')?.classList.contains('active') || false;
            const curHl = document.getElementById('nt-v-hl-bar')?.dataset.hlQuery || '';
            if (fresh) openNoteViewModal(fresh, curFindQ, curFilter, navStack, curFindQ ? '' : curHl);
        }
    } catch (err) {
        toast(err.message, 'error');
        await fetchNotes(true);
    }
}

function openNoteViewModal(rawNote, initialQuery = '', initialFilter = false, navStack = [], highlightQuery = '') {
    const note = localizeStarterNote(rawNote);
    const meta = getKindMeta(note.kind);
    const isShared = Boolean(note.org_id);
    const orgTag = isShared ? (note.org_code || note.org_name || 'ORG') : '';
    const hasBody = Boolean(note.body && note.body.trim());
    const attachments = Array.isArray(note.attachments) ? note.attachments : [];
    const imgAtts = attachments.filter(a => a.is_image);
    const pdfAtts = attachments.filter(a => !a.is_image);
    const noteIndex = getNoteIndex();

    const backlinks = getNotePool()
        .filter(other => Number(other.id) !== Number(note.id) && extractNoteLinks(other.body, noteIndex).has(Number(note.id)))
        .map(other => localizeStarterNote(other));

    openModal(`
        <div class="modal-card">
            <div class="modal-header">
                <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; min-width:0;">
                    ${navStack.length > 0 ? `<button type="button" class="btn-ghost btn-sm" id="nt-v-back" style="padding:3px 8px;">← ${L('INDIETRO', 'BACK', 'VOLVER')}</button>` : ''}
                    <span class="${meta.badgeClass}">${meta.label}</span>
                    ${isShared
                        ? `<span class="badge badge-org">👥 ${esc(orgTag)}</span>`
                        : `<span class="badge badge-dim">🔒 ${L('PERSONALE', 'PERSONAL', 'PERSONAL')}</span>`}
                    ${note.ata ? `<span class="badge badge-warn">ATA ${esc(note.ata)}</span>` : ''}
                    ${note.reg_marks ? `<span class="badge">${esc(note.reg_marks)}</span>` : ''}
                    ${note.aircraft_type ? `<span class="badge badge-dim">${esc(note.aircraft_type)}</span>` : ''}
                </div>
                <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
                    ${hasBody ? `
                        <button type="button" class="btn-icon note-find-toggle-btn" id="nt-v-find-toggle"
                                title="${L('Cerca nella nota (Ctrl+F)', 'Find in note (Ctrl+F)', 'Buscar en la nota (Ctrl+F)')}"
                                aria-label="${L('Cerca nella nota', 'Find in note', 'Buscar en la nota')}">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
                        </button>
                    ` : ''}
                    <button type="button" class="btn-icon" id="nt-v-close">✕</button>
                </div>
            </div>
            <div class="note-hl-bar hidden" id="nt-v-hl-bar" data-hl-query="">
                <span class="note-hl-text" id="nt-v-hl-text"></span>
                <div class="note-hl-controls">
                    <button type="button" class="btn-ghost btn-sm" id="nt-v-hl-prev" title="${L('Occorrenza precedente', 'Previous match', 'Coincidencia anterior')}">↑</button>
                    <button type="button" class="btn-ghost btn-sm" id="nt-v-hl-next" title="${L('Occorrenza successiva', 'Next match', 'Coincidencia siguiente')}">↓</button>
                    <button type="button" class="btn-icon" id="nt-v-hl-clear" title="${L('Rimuovi evidenziazione', 'Clear highlight', 'Quitar resaltado')}">✕</button>
                </div>
            </div>
            ${hasBody ? `
                <div class="note-find-bar hidden" id="nt-v-find-bar">
                    <div class="note-find-input-wrap">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="color:var(--label); flex-shrink:0;" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
                        <input type="text" id="nt-v-find-input" class="note-find-input" autocomplete="off" spellcheck="false"
                               placeholder="${L('Cerca o filtra testo nella nota...', 'Find or filter text in note...', 'Buscar o filtrar texto en la nota...')}">
                        <span class="note-find-count" id="nt-v-find-count"></span>
                    </div>
                    <div class="note-find-controls">
                        <button type="button" class="btn-ghost btn-sm" id="nt-v-find-prev" title="${L('Precedente (Shift+Invio)', 'Previous (Shift+Enter)', 'Anterior (Mayús+Intro)')}" disabled>↑</button>
                        <button type="button" class="btn-ghost btn-sm" id="nt-v-find-next" title="${L('Successivo (Invio)', 'Next (Enter)', 'Siguiente (Intro)')}" disabled>↓</button>
                        <button type="button" class="btn-ghost btn-sm note-find-filter-btn" id="nt-v-find-filter" title="${L('Mostra solo righe e blocchi corrispondenti', 'Show only matching rows and blocks', 'Mostrar solo filas y bloques coincidentes')}">${L('FILTRA', 'FILTER', 'FILTRAR')}</button>
                        <button type="button" class="btn-icon" id="nt-v-find-clear" title="${L('Chiudi ricerca', 'Close search', 'Cerrar búsqueda')}">✕</button>
                    </div>
                </div>
            ` : ''}
            <div class="modal-body">
                <div class="mono" id="nt-v-title" style="font-size:15px; font-weight:700; color:var(--text); margin-bottom:10px; line-height:1.35;">${esc(note.title)}</div>

                ${note.reference_code ? `
                    <div class="note-ref-chip" style="margin-bottom:12px;">
                        <span class="note-ref-text" id="nt-v-ref-text">${esc(note.reference_code)}</span>
                        <button type="button" class="btn-ghost btn-sm" id="nt-v-copy">${L('COPIA', 'COPY', 'COPIAR')}</button>
                    </div>
                ` : ''}

                ${hasBody || attachments.length === 0 ? `
                    <div class="md-content md-view-body" id="nt-v-body">
                        ${note.body
                            ? renderMarkdown(note.body, { interactiveChecklists: note.can_edit, noteId: note.id, noteIndex })
                            : `<span class="dim-small">${L('Nessun contenuto aggiuntivo.', 'No additional content.', 'Sin contenido adicional.')}</span>`}
                    </div>
                ` : '<div id="nt-v-body" class="hidden"></div>'}
                <div class="empty-state hidden" id="nt-v-find-empty" style="margin-top:10px; padding:14px;">
                    ${L('Nessuna corrispondenza trovata in questa nota.', 'No matches found in this note.', 'No se encontraron coincidencias en esta nota.')}
                </div>

                ${attachments.length > 0 ? `
                    <div class="nt-att-section">
                        <div class="nt-att-sec-lbl">📎 ${L('ALLEGATI', 'ATTACHMENTS', 'ADJUNTOS')} (${attachments.length})</div>
                        ${imgAtts.length > 0 ? `
                            <div class="nt-att-photo-grid">
                                ${imgAtts.map((a, idx) => `
                                    <div class="nt-att-photo-card">
                                        <button type="button" class="nt-att-photo-open" data-nt-lb="${idx}" title="${esc(a.orig_name)} (${formatFileSize(a.size_bytes)})">
                                            <img src="${attachmentUrl(a.id)}" alt="${esc(a.orig_name)}" loading="lazy">
                                        </button>
                                        <div class="nt-att-photo-foot">
                                            <span class="nt-att-photo-cap" title="${esc(a.orig_name)}">${esc(a.orig_name)}</span>
                                            <button type="button" class="nt-att-photo-dl" data-nt-dl="${a.id}" data-nt-dl-name="${esc(a.orig_name)}" title="${L('Scarica foto', 'Download photo', 'Descargar foto')}" aria-label="${L('Scarica foto', 'Download photo', 'Descargar foto')}">↓</button>
                                        </div>
                                    </div>
                                `).join('')}
                            </div>
                        ` : ''}
                        ${pdfAtts.length > 0 ? `
                            <div class="nt-att-pdf-list">
                                ${pdfAtts.map(a => `
                                    <div class="nt-att-pdf-row">
                                        <span class="badge badge-warn">PDF</span>
                                        <div class="nt-att-pdf-info clickable" data-nt-pdf-open="${a.id}" data-nt-pdf-name="${esc(a.orig_name)}" data-nt-pdf-size="${a.size_bytes}" title="${L('Apri PDF in-app', 'Open PDF in-app', 'Abrir PDF en la app')}">
                                            <div class="nt-att-pdf-name" title="${esc(a.orig_name)}">${esc(a.orig_name)}</div>
                                            <div class="dim-small tabular">${formatFileSize(a.size_bytes)}</div>
                                        </div>
                                        <div class="nt-att-pdf-actions">
                                            <button type="button" class="btn-ghost btn-sm" data-nt-pdf-open="${a.id}" data-nt-pdf-name="${esc(a.orig_name)}" data-nt-pdf-size="${a.size_bytes}">👁 ${L('APRI', 'OPEN', 'ABRIR')}</button>
                                            <button type="button" class="btn-ghost btn-sm" data-nt-dl="${a.id}" data-nt-dl-name="${esc(a.orig_name)}" title="${L('Scarica PDF', 'Download PDF', 'Descargar PDF')}">↓ ${L('SCARICA', 'DOWNLOAD', 'DESCARGAR')}</button>
                                        </div>
                                    </div>
                                `).join('')}
                            </div>
                        ` : ''}
                    </div>
                ` : ''}

                ${backlinks.length > 0 ? `
                    <div class="note-backlinks">
                        <div class="note-backlinks-lbl">↩ ${L('COLLEGATA DA', 'LINKED FROM', 'ENLAZADA DESDE')} (${backlinks.length})</div>
                        <div class="note-backlinks-list">
                            ${backlinks.map(b => {
                                const bm = getKindMeta(b.kind);
                                const scopeIco = b.org_id ? '👥 ' : '';
                                return `<button type="button" class="md-note-link note-backlink-chip" data-nt-backlink="${b.id}"><span class="md-nl-ico">↗</span><span>${scopeIco}${esc(b.title)}</span><span class="note-bl-kind">${bm.label}</span></button>`;
                            }).join('')}
                        </div>
                    </div>
                ` : ''}

                <div class="mono dim" style="font-size:10px; margin-top:14px; padding-top:10px; border-top:1px solid var(--line);">
                    ${isShared && note.author_name ? `${L('Autore', 'Author', 'Autor')}: <strong style="color:var(--text);">${esc(note.author_name)}</strong> · ` : ''}${L('Aggiornata', 'Updated', 'Actualizada')}: ${formatShortTS(note.updated_at)}
                </div>
            </div>
            <div class="modal-footer">
                ${!currentCtx?.isModuleEnabled || currentCtx.isModuleEnabled('logbook') ? `<button type="button" class="btn-ghost" id="nt-v-tolog">→ LOGBOOK</button>` : ''}
                ${note.can_edit ? `<button type="button" class="btn-amber" id="nt-v-edit">✎ ${L('MODIFICA', 'EDIT', 'EDITAR')}</button>` : ''}
                <button type="button" class="btn-primary" id="nt-v-done">${L('CHIUDI', 'CLOSE', 'CERRAR')}</button>
            </div>
        </div>
    `);

    const titleEl = document.getElementById('nt-v-title');
    const refTextEl = document.getElementById('nt-v-ref-text');
    const bodyEl = document.getElementById('nt-v-body');
    const hlBar = document.getElementById('nt-v-hl-bar');
    const hlText = document.getElementById('nt-v-hl-text');
    const hlPrev = document.getElementById('nt-v-hl-prev');
    const hlNext = document.getElementById('nt-v-hl-next');
    const hlClear = document.getElementById('nt-v-hl-clear');
    const findBar = document.getElementById('nt-v-find-bar');
    const findToggle = document.getElementById('nt-v-find-toggle');
    const findInput = document.getElementById('nt-v-find-input');
    const findCount = document.getElementById('nt-v-find-count');
    const findPrev = document.getElementById('nt-v-find-prev');
    const findNext = document.getElementById('nt-v-find-next');
    const findFilterBtn = document.getElementById('nt-v-find-filter');
    const findClear = document.getElementById('nt-v-find-clear');
    const findEmpty = document.getElementById('nt-v-find-empty');

    let filterMode = Boolean(initialFilter);
    let hits = [];
    let activeHitIdx = -1;
    let activeGlobalHl = '';

    const unwrapMarksIn = (rootEl) => {
        if (!rootEl) return;
        rootEl.querySelectorAll('mark.note-find-hit').forEach(mk => {
            const parent = mk.parentNode;
            if (!parent) return;
            parent.replaceChild(document.createTextNode(mk.textContent || ''), mk);
            parent.normalize();
        });
    };

    const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    const buildHighlightTerms = (rawQ) => {
        const tokens = parseSearchTokens(rawQ);
        if (!tokens.length) return [];
        const multi = tokens.length > 1;
        const terms = [];
        for (const tok of tokens) {
            if (tok.isATA) {
                terms.push(`ATA ${tok.value}`, `ATA${tok.value}`);
                if (tok.value.includes('-')) terms.push(tok.value);
            } else if (!multi || tok.quoted || tok.value.length >= 2) {
                terms.push(tok.value);
            }
        }
        if (!terms.length) {
            for (const tok of tokens) terms.push(tok.value);
        }
        const seen = new Set();
        return terms
            .filter(t => {
                const k = t.toLowerCase();
                if (!k || seen.has(k)) return false;
                seen.add(k);
                return true;
            })
            .sort((a, b) => b.length - a.length);
    };

    const wrapMatchesIn = (rootEl, termsInput) => {
        const terms = (Array.isArray(termsInput) ? termsInput : [termsInput])
            .map(t => String(t || ''))
            .filter(Boolean)
            .sort((a, b) => b.length - a.length);
        if (!rootEl || !terms.length) return;
        const pattern = terms.map(escapeRegExp).join('|');
        const testRe = new RegExp(pattern, 'i');
        const matchRe = new RegExp(pattern, 'gi');
        const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
                const parent = node.parentElement;
                if (!parent) return NodeFilter.FILTER_REJECT;
                const tag = parent.tagName;
                if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'INPUT' || tag === 'BUTTON') {
                    return NodeFilter.FILTER_REJECT;
                }
                return testRe.test(node.nodeValue || '')
                    ? NodeFilter.FILTER_ACCEPT
                    : NodeFilter.FILTER_REJECT;
            },
        });
        const textNodes = [];
        let cur;
        while ((cur = walker.nextNode())) textNodes.push(cur);

        for (const tn of textNodes) {
            const text = tn.nodeValue || '';
            matchRe.lastIndex = 0;
            let pos = 0;
            let m;
            const frag = document.createDocumentFragment();
            while ((m = matchRe.exec(text)) !== null) {
                if (m[0].length === 0) break;
                if (m.index > pos) frag.appendChild(document.createTextNode(text.slice(pos, m.index)));
                const mk = document.createElement('mark');
                mk.className = 'note-find-hit';
                mk.textContent = m[0];
                frag.appendChild(mk);
                pos = m.index + m[0].length;
            }
            if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
            tn.parentNode?.replaceChild(frag, tn);
        }
    };

    const clearGlobalHighlightBanner = () => {
        activeGlobalHl = '';
        if (hlBar) {
            hlBar.classList.add('hidden');
            hlBar.dataset.hlQuery = '';
        }
        document.querySelectorAll('.nt-att-match-hit').forEach(el => el.classList.remove('nt-att-match-hit'));
    };

    const clearMarks = () => {
        unwrapMarksIn(titleEl);
        unwrapMarksIn(refTextEl);
        unwrapMarksIn(bodyEl);
        bodyEl?.querySelectorAll('.note-find-hidden').forEach(el => el.classList.remove('note-find-hidden'));
        document.querySelectorAll('.nt-att-match-hit').forEach(el => el.classList.remove('nt-att-match-hit'));
        findEmpty?.classList.add('hidden');
        hits = [];
        activeHitIdx = -1;
    };

    const syncHighlightBannerLabel = () => {
        if (!hlBar || !hlText || !activeGlobalHl) return;
        if (hits.length > 0) {
            hlText.innerHTML = `<span class="text-warn">✦</span> ${L('Evidenziato', 'Highlighted', 'Resaltado')}: <strong>${esc(activeGlobalHl)}</strong> <span class="mono dim-small tabular">(${activeHitIdx + 1}/${hits.length})</span>`;
            const multi = hits.length > 1;
            hlPrev?.classList.toggle('hidden', !multi);
            hlNext?.classList.toggle('hidden', !multi);
        } else {
            hlText.innerHTML = `<span class="text-label">📎</span> ${L('Allegato trovato', 'Matched attachment', 'Adjunto encontrado')}: <strong>${esc(activeGlobalHl)}</strong>`;
            hlPrev?.classList.add('hidden');
            hlNext?.classList.add('hidden');
        }
    };

    const setActiveHit = (idx, shouldScroll = true) => {
        if (!hits.length) {
            activeHitIdx = -1;
            if (findCount) findCount.textContent = findInput?.value.trim() ? '0/0' : '';
            if (findPrev) findPrev.disabled = true;
            if (findNext) findNext.disabled = true;
            return;
        }
        activeHitIdx = ((idx % hits.length) + hits.length) % hits.length;
        hits.forEach((m, i) => m.classList.toggle('active', i === activeHitIdx));
        if (findCount) findCount.textContent = `${activeHitIdx + 1}/${hits.length}`;
        if (findPrev) findPrev.disabled = false;
        if (findNext) findNext.disabled = false;
        syncHighlightBannerLabel();
        if (shouldScroll) {
            hits[activeHitIdx]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    };

    const applyGlobalHighlight = (rawQ) => {
        clearMarks();
        clearGlobalHighlightBanner();
        const q = String(rawQ || '').trim();
        if (!q) return;

        const terms = buildHighlightTerms(q);
        if (!terms.length) return;

        wrapMatchesIn(titleEl, terms);
        wrapMatchesIn(refTextEl, terms);
        wrapMatchesIn(bodyEl, terms);

        // Prefer body matches first, then title/ref matches
        const bodyHits = bodyEl ? Array.from(bodyEl.querySelectorAll('mark.note-find-hit')) : [];
        const metaHits = [
            ...(titleEl ? Array.from(titleEl.querySelectorAll('mark.note-find-hit')) : []),
            ...(refTextEl ? Array.from(refTextEl.querySelectorAll('mark.note-find-hit')) : []),
        ];
        hits = [...bodyHits, ...metaHits];

        // Also highlight matching attachment cards/rows when any search term matches an attachment filename
        const lowerTerms = terms.map(t => t.toLowerCase());
        let firstAttMatch = null;
        document.querySelectorAll('.nt-att-photo-card, .nt-att-pdf-row').forEach(row => {
            const cap = (row.querySelector('.nt-att-photo-cap, .nt-att-pdf-name')?.textContent || '').toLowerCase();
            if (lowerTerms.some(t => cap.includes(t))) {
                row.classList.add('nt-att-match-hit');
                if (!firstAttMatch) firstAttMatch = row;
            }
        });

        if (hits.length > 0 || firstAttMatch) {
            activeGlobalHl = q;
            if (hlBar) {
                hlBar.dataset.hlQuery = q;
                hlBar.classList.remove('hidden');
            }
            if (hits.length > 0) {
                setActiveHit(0, false);
                requestAnimationFrame(() => {
                    hits[0]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                });
            } else {
                syncHighlightBannerLabel();
                requestAnimationFrame(() => {
                    firstAttMatch?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                });
            }
        }
    };

    const applyNoteSearch = (shouldScroll = true) => {
        clearMarks();
        clearGlobalHighlightBanner();
        const q = (findInput?.value || '').trim();
        if (!q || !bodyEl) {
            setActiveHit(-1, false);
            return;
        }

        wrapMatchesIn(bodyEl, q);

        // Optional filter mode: hide non-matching table rows, list items, and top-level blocks
        if (filterMode) {
            Array.from(bodyEl.children).forEach(child => {
                if (child.classList.contains('md-table-wrap')) {
                    const tbodyRows = Array.from(child.querySelectorAll('tbody tr'));
                    let anyRowHit = false;
                    tbodyRows.forEach(tr => {
                        const rowHasHit = Boolean(tr.querySelector('mark.note-find-hit'));
                        tr.classList.toggle('note-find-hidden', !rowHasHit);
                        if (rowHasHit) anyRowHit = true;
                    });
                    const headHasHit = Boolean(child.querySelector('thead mark.note-find-hit'));
                    child.classList.toggle('note-find-hidden', !anyRowHit && !headHasHit);
                } else if (child.tagName === 'UL' || child.tagName === 'OL') {
                    const items = Array.from(child.children).filter(el => el.tagName === 'LI');
                    let anyLiHit = false;
                    items.forEach(li => {
                        const liHasHit = Boolean(li.querySelector('mark.note-find-hit'));
                        li.classList.toggle('note-find-hidden', !liHasHit);
                        if (liHasHit) anyLiHit = true;
                    });
                    child.classList.toggle('note-find-hidden', !anyLiHit);
                } else {
                    const hasHit = Boolean(child.querySelector('mark.note-find-hit'));
                    child.classList.toggle('note-find-hidden', !hasHit);
                }
            });
        }

        hits = Array.from(bodyEl.querySelectorAll('mark.note-find-hit')).filter(m => !m.closest('.note-find-hidden'));
        if (hits.length === 0) {
            if (filterMode) findEmpty?.classList.remove('hidden');
            setActiveHit(-1, false);
        } else {
            findEmpty?.classList.add('hidden');
            setActiveHit(0, shouldScroll);
        }
    };

    const setFindBarOpen = (open) => {
        if (!findBar) return;
        findBar.classList.toggle('hidden', !open);
        findToggle?.classList.toggle('active', open);
        if (open) {
            // Opening in-note search clears any temporary global-search highlight and starts clean/empty
            if (activeGlobalHl) {
                clearMarks();
                clearGlobalHighlightBanner();
                setActiveHit(-1, false);
            }
            setTimeout(() => {
                findInput?.focus();
                findInput?.select();
            }, 15);
        } else {
            if (findInput) findInput.value = '';
            filterMode = false;
            findFilterBtn?.classList.remove('active');
            clearMarks();
            clearGlobalHighlightBanner();
            setActiveHit(-1, false);
        }
    };

    const onModalKeydown = (ev) => {
        if (!document.getElementById('nt-v-body')) {
            window.removeEventListener('keydown', onModalKeydown, true);
            return;
        }
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f' && hasBody) {
            ev.preventDefault();
            ev.stopPropagation();
            setFindBarOpen(true);
            return;
        }
        if (ev.key === 'Escape' && findBar && !findBar.classList.contains('hidden')) {
            ev.preventDefault();
            ev.stopPropagation();
            setFindBarOpen(false);
        }
    };
    window.addEventListener('keydown', onModalKeydown, true);

    const handleClose = () => {
        window.removeEventListener('keydown', onModalKeydown, true);
        closeModal();
    };

    findToggle?.addEventListener('click', () => {
        setFindBarOpen(findBar?.classList.contains('hidden'));
    });
    findClear?.addEventListener('click', () => setFindBarOpen(false));
    findInput?.addEventListener('input', () => applyNoteSearch(true));
    findInput?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
            ev.preventDefault();
            if (hits.length) setActiveHit(activeHitIdx + (ev.shiftKey ? -1 : 1), true);
        }
    });
    findPrev?.addEventListener('click', () => {
        if (hits.length) setActiveHit(activeHitIdx - 1, true);
    });
    findNext?.addEventListener('click', () => {
        if (hits.length) setActiveHit(activeHitIdx + 1, true);
    });
    findFilterBtn?.addEventListener('click', () => {
        filterMode = !filterMode;
        findFilterBtn.classList.toggle('active', filterMode);
        applyNoteSearch(false);
    });

    hlPrev?.addEventListener('click', () => {
        if (hits.length) setActiveHit(activeHitIdx - 1, true);
    });
    hlNext?.addEventListener('click', () => {
        if (hits.length) setActiveHit(activeHitIdx + 1, true);
    });
    hlClear?.addEventListener('click', () => {
        clearMarks();
        clearGlobalHighlightBanner();
    });

    if (hasBody && initialQuery && initialQuery.trim()) {
        findBar?.classList.remove('hidden');
        findToggle?.classList.add('active');
        findFilterBtn?.classList.toggle('active', filterMode);
        if (findInput) findInput.value = initialQuery.trim();
        applyNoteSearch(true);
    } else if (highlightQuery && highlightQuery.trim()) {
        applyGlobalHighlight(highlightQuery.trim());
    }

    const jumpToNote = (target) => {
        if (!target) {
            toast(L('Nota collegata eliminata o non accessibile', 'Linked note was deleted or is not accessible', 'La nota enlazada fue eliminada o no es accesible'), 'warn');
            return;
        }
        if (Number(target.id) === Number(note.id)) return;
        window.removeEventListener('keydown', onModalKeydown, true);
        const nextStack = [...navStack.slice(-15), Number(note.id)];
        openNoteViewModal(target, '', false, nextStack);
    };

    document.getElementById('nt-v-back')?.addEventListener('click', () => {
        const prevStack = navStack.slice(0, -1);
        const prevId = navStack[navStack.length - 1];
        const prevNote = findAccessibleNote(prevId);
        if (!prevNote) {
            handleClose();
            return;
        }
        window.removeEventListener('keydown', onModalKeydown, true);
        openNoteViewModal(prevNote, '', false, prevStack);
    });

    document.getElementById('nt-v-close')?.addEventListener('click', handleClose);
    document.getElementById('nt-v-done')?.addEventListener('click', handleClose);
    document.getElementById('nt-v-copy')?.addEventListener('click', () => {
        if (navigator.clipboard) {
            navigator.clipboard.writeText(note.reference_code).then(() => toast(`${L('Copiato', 'Copied', 'Copiado')}: ${note.reference_code}`, 'ok'));
        }
    });
    document.getElementById('nt-v-tolog')?.addEventListener('click', () => {
        handleClose();
        sendNoteToLogbook(note);
    });
    document.getElementById('nt-v-edit')?.addEventListener('click', () => {
        window.removeEventListener('keydown', onModalKeydown, true);
        openNoteModal(rawNote);
    });
    bodyEl?.querySelectorAll('.md-task-cb').forEach(cb => {
        cb.addEventListener('change', async () => {
            await handleToggleNoteTask(note.id, Number(cb.dataset.mdTaskIdx), true, navStack);
        });
    });
    bodyEl?.querySelectorAll('.md-note-link').forEach(btn => {
        btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const target = findAccessibleNote(Number(btn.dataset.noteLink), btn.dataset.noteTitle);
            jumpToNote(target);
        });
    });
    document.querySelectorAll('[data-nt-backlink]').forEach(btn => {
        btn.addEventListener('click', () => {
            const target = findAccessibleNote(Number(btn.dataset.ntBacklink));
            jumpToNote(target);
        });
    });
    if (imgAtts.length > 0) {
        const lbItems = imgAtts.map(a => ({
            id: a.id,
            src: attachmentUrl(a.id, false),
            downloadSrc: attachmentUrl(a.id, true),
            name: a.orig_name,
            size: a.size_bytes,
        }));
        document.querySelectorAll('[data-nt-lb]').forEach(btn => {
            btn.addEventListener('click', () => openImageLightbox(lbItems, Number(btn.dataset.ntLb)));
        });
    }
    document.querySelectorAll('[data-nt-pdf-open]').forEach(el => {
        el.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const attId = Number(el.dataset.ntPdfOpen);
            if (!attId) return;
            openPdfViewer({
                url: attachmentUrl(attId, false),
                downloadUrl: attachmentUrl(attId, true),
                name: el.dataset.ntPdfName || 'document.pdf',
                size: Number(el.dataset.ntPdfSize || 0),
            });
        });
    });
    document.querySelectorAll('[data-nt-dl]').forEach(btn => {
        btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            triggerAttachmentDownload(Number(btn.dataset.ntDl), btn.dataset.ntDlName || 'attachment', btn);
        });
    });
}

function openNoteModal(rawNote) {
    const isEdit = Boolean(rawNote);
    const note = isEdit ? localizeStarterNote(rawNote) : null;
    const defaultOrgID = (!isEdit && state.filters.scope.startsWith('ORG:'))
        ? Number(state.filters.scope.slice(4))
        : null;
    const d = isEdit ? note : {
        kind: state.filters.kind !== 'ALL' ? state.filters.kind : 'NOTE',
        org_id: defaultOrgID,
        title: '',
        reference_code: '',
        ata: '',
        aircraft_type: '',
        reg_marks: '',
        body: '',
        pinned: false,
    };

    const aircraftHints = Array.from(new Set([...state.savedAircraft, ...COMMON_AIRCRAFT]));
    const ataObj = lookupATA(d.ata);
    const isOthersOrgNote = isEdit && d.org_id && d.user_id !== currentCtx?.user?.id;
    const showScopePicker = state.orgs.length > 0 || Boolean(d.org_id);

    openModal(`
        <div class="modal-card">
            <div class="modal-header">
                <span class="panel-label" style="margin:0;">${isEdit ? L('MODIFICA NOTA / REF', 'EDIT NOTE / REF', 'EDITAR NOTA / REF') : L('NUOVA NOTA / REF', 'NEW NOTE / REF', 'NUEVA NOTA / REF')}</span>
                <button type="button" class="btn-icon" id="nt-m-close">✕</button>
            </div>
            <form id="nt-form" style="display:flex; flex-direction:column; flex:1; min-height:0;">
                <div class="modal-body">
                    ${showScopePicker ? `
                        <div class="field-group" style="margin-bottom:10px;">
                            <label class="field-label" for="nt-org">${L('VISIBILITÀ / ORGANIZZAZIONE', 'VISIBILITY / ORGANIZATION', 'VISIBILIDAD / ORGANIZACIÓN')}</label>
                            <select id="nt-org" class="field-select" ${isOthersOrgNote ? 'disabled' : ''}>
                                ${!isOthersOrgNote ? `<option value="" ${!d.org_id ? 'selected' : ''}>🔒 ${L('Personale (visibile solo a me)', 'Personal (only visible to me)', 'Personal (visible solo para mí)')}</option>` : ''}
                                ${state.orgs.map(o => `
                                    <option value="${o.id}" ${Number(d.org_id) === o.id ? 'selected' : ''}>
                                        👥 ${esc(o.code ? `${o.code} — ${o.name}` : o.name)} (${L('condivisa con il team', 'shared with team', 'compartida con el equipo')})
                                    </option>
                                `).join('')}
                                ${d.org_id && !state.orgs.some(o => o.id === Number(d.org_id))
                                    ? `<option value="${d.org_id}" selected>👥 ${esc(d.org_name || 'ORG')}</option>`
                                    : ''}
                            </select>
                        </div>
                    ` : ''}

                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="nt-kind">${L('TIPO', 'TYPE', 'TIPO')}</label>
                            <select id="nt-kind" class="field-select">
                                <option value="NOTE" ${d.kind === 'NOTE' ? 'selected' : ''}>NOTE</option>
                                <option value="REF" ${d.kind === 'REF' ? 'selected' : ''}>REF</option>
                                <option value="PN" ${d.kind === 'PN' ? 'selected' : ''}>P/N</option>
                                <option value="DRAFT" ${d.kind === 'DRAFT' ? 'selected' : ''}>${L('BOZZA', 'DRAFT', 'BORRADOR')}</option>
                            </select>
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="nt-ref">${L('CODICE REF / P/N', 'REF CODE / P/N', 'CÓDIGO REF / P/N')}</label>
                            <input type="text" id="nt-ref" class="field-input" placeholder="${L('es.', 'e.g.', 'ej.')} AMM 32-41-11 · P/N MS28775" value="${esc(d.reference_code)}">
                        </div>
                    </div>

                    <div class="field-group" style="margin-top:10px;">
                        <label class="field-label" for="nt-title">${L('TITOLO *', 'TITLE *', 'TÍTULO *')}</label>
                        <input type="text" id="nt-title" class="field-input" required placeholder="${L('es. Coppia serraggio ruota MLG / Difetto aperto EC-XXX', 'e.g. MLG wheel torque / Open snag EC-XXX', 'ej. Par de apriete rueda MLG / Defecto abierto EC-XXX')}" value="${esc(d.title)}">
                    </div>

                    <div class="form-grid-3" style="margin-top:10px;">
                        <div class="field-group">
                            <label class="field-label" for="nt-ata">ATA <span class="field-hint" id="nt-ata-hint">${esc(ataObj ? ataObj.title.slice(0, 16) : '')}</span></label>
                            <input type="text" id="nt-ata" list="nt-dl-ata" class="field-input" placeholder="32" value="${esc(d.ata)}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="nt-ac">${L('AEROMOBILE', 'AIRCRAFT', 'AERONAVE')}</label>
                            <input type="text" id="nt-ac" list="nt-dl-ac" class="field-input" placeholder="Airbus A320-200 (CFM56-5B)" value="${esc(d.aircraft_type)}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="nt-reg">${L('REG MARKS', 'REG MARKS', 'MATRÍCULA')}</label>
                            <input type="text" id="nt-reg" class="field-input" placeholder="EC-MTD" value="${esc(d.reg_marks)}" style="text-transform:uppercase;">
                        </div>
                    </div>

                    <div class="field-group" style="margin-top:10px;">
                        <div class="md-editor-head">
                            <label class="field-label" for="nt-body" style="margin:0;">${L('CONTENUTO / DETTAGLI', 'CONTENT / DETAILS', 'CONTENIDO / DETALLES')} <span class="field-hint">MARKDOWN</span></label>
                            <div class="md-mode-tabs">
                                <button type="button" class="toggle-btn active" id="nt-mode-write">${L('SCRIVI', 'WRITE', 'ESCRIBIR')}</button>
                                <button type="button" class="toggle-btn" id="nt-mode-preview">${L('ANTEPRIMA', 'PREVIEW', 'VISTA PREVIA')}</button>
                            </div>
                        </div>
                        <div class="md-toolbar" id="nt-md-toolbar">
                            <button type="button" class="md-tb-btn" data-md-act="bold" title="${L('Grassetto (**testo**)', 'Bold (**text**)', 'Negrita (**texto**)')}"><strong>B</strong></button>
                            <button type="button" class="md-tb-btn" data-md-act="italic" title="${L('Corsivo (*testo*)', 'Italic (*text*)', 'Cursiva (*texto*)')}"><em>I</em></button>
                            <button type="button" class="md-tb-btn" data-md-act="heading" title="${L('Titolo (## )', 'Heading (## )', 'Encabezado (## )')}">H</button>
                            <button type="button" class="md-tb-btn" data-md-act="ul" title="${L('Elenco puntato (- )', 'Bullet list (- )', 'Lista con viñetas (- )')}">•</button>
                            <button type="button" class="md-tb-btn" data-md-act="task" title="${L('Checklist (- [ ] )', 'Checklist (- [ ] )', 'Checklist (- [ ] )')}">☑</button>
                            <button type="button" class="md-tb-btn" data-md-act="code" title="${L('Codice (`ref` o blocco)', 'Code (`ref` or block)', 'Código (`ref` o bloque)')}">&lt;/&gt;</button>
                            <button type="button" class="md-tb-btn" data-md-act="quote" title="${L('Nota / Caution (> )', 'Callout / Quote (> )', 'Nota / Caution (> )')}">&gt;</button>
                            <button type="button" class="md-tb-btn" data-md-act="table" title="${L('Inserisci tabella', 'Insert table', 'Insertar tabla')}">▦</button>
                            <button type="button" class="md-tb-btn md-tb-link" id="nt-md-link-btn" title="${L('Collega un\'altra nota ([Titolo](note:ID))', 'Link another note ([Title](note:ID))', 'Enlazar otra nota ([Título](note:ID))')}" aria-expanded="false">🔗</button>
                            <button type="button" class="md-tb-btn md-tb-help" id="nt-md-help-btn" title="${L('Guida rapida Markdown', 'Markdown Quick Guide', 'Guía rápida de Markdown')}" aria-expanded="false">?</button>
                        </div>
                        <div id="nt-md-link-picker" class="md-link-picker hidden">
                            <div class="md-cs-head">
                                <span>🔗 ${L('COLLEGA UN\'ALTRA NOTA', 'LINK ANOTHER NOTE', 'ENLAZAR OTRA NOTA')}</span>
                                <button type="button" class="btn-icon" id="nt-md-link-close" style="width:20px; height:20px; font-size:10px;" aria-label="Close">✕</button>
                            </div>
                            <input type="text" id="nt-md-link-search" class="field-input" autocomplete="off"
                                   placeholder="${L('Cerca nota per titolo, codice REF/P/N o ATA...', 'Search note by title, REF/P/N code or ATA...', 'Buscar nota por título, código REF/P/N o ATA...')}"
                                   style="padding:6px 9px; font-size:11.5px;">
                            <div id="nt-md-link-warn" class="md-lp-warn hidden"></div>
                            <div id="nt-md-link-list" class="md-lp-list"></div>
                        </div>
                        <div id="nt-md-cheatsheet" class="md-cheatsheet hidden">
                            <div class="md-cs-head">
                                <span>${L('GUIDA RAPIDA MARKDOWN', 'MARKDOWN QUICK GUIDE', 'GUÍA RÁPIDA DE MARKDOWN')}</span>
                                <button type="button" class="btn-icon" id="nt-md-help-close" style="width:20px; height:20px; font-size:10px;" aria-label="Close">✕</button>
                            </div>
                            <div class="md-cs-grid">
                                <div class="md-cs-item"><code>**${L('testo', 'text', 'texto')}**</code><span><strong>${L('Grassetto', 'Bold', 'Negrita')}</strong></span></div>
                                <div class="md-cs-item"><code>*${L('testo', 'text', 'texto')}*</code><span><em>${L('Corsivo', 'Italic', 'Cursiva')}</em></span></div>
                                <div class="md-cs-item"><code>~~${L('testo', 'text', 'texto')}~~</code><span><del>${L('Barrato', 'Strikethrough', 'Tachado')}</del></span></div>
                                <div class="md-cs-item"><code>\`AMM 32-41\`</code><span>${L('Codice / P/N', 'Code / P/N', 'Código / P/N')}</span></div>
                                <div class="md-cs-item"><code>## ${L('Sezione', 'Section', 'Sección')}</code><span>${L('Titolo (# – ####)', 'Heading (# – ####)', 'Encabezado (# – ####)')}</span></div>
                                <div class="md-cs-item"><code>- ${L('Voce', 'Item', 'Elemento')}</code><span>${L('Elenco (- o 1.)', 'List (- or 1.)', 'Lista (- o 1.)')}</span></div>
                                <div class="md-cs-item"><code>- [ ] Step</code><span>${L('Checklist cliccabile', 'Clickable checklist', 'Checklist clicable')}</span></div>
                                <div class="md-cs-item"><code>&gt; CAUTION: ...</code><span>${L('Box avviso / nota', 'Caution / callout box', 'Cuadro aviso / nota')}</span></div>
                                <div class="md-cs-item"><code>| A | B |</code><span>${L('Tabella (+ | --- | --- |)', 'Table (+ | --- | --- |)', 'Tabla (+ | --- | --- |)')}</span></div>
                                <div class="md-cs-item"><code>\`\`\` ... \`\`\`</code><span>${L('Blocco preformattato', 'Code / text block', 'Bloque preformateado')}</span></div>
                                <div class="md-cs-item"><code>[EASA](https://...)</code><span>${L('Link esterno', 'External link', 'Enlace externo')}</span></div>
                                <div class="md-cs-item"><code>[[${L('Titolo', 'Title', 'Título')}]] · 🔗</code><span>${L('Link ad altra nota', 'Link to another note', 'Enlace a otra nota')}</span></div>
                            </div>
                            <div class="md-cs-foot">${L('Usa i bottoni sopra (incluso 🔗 per collegare altre note), poi controlla in ANTEPRIMA.', 'Use the toolbar buttons above (including 🔗 to link other notes), then check PREVIEW.', 'Usa los botones de arriba (incluido 🔗 para enlazar otras notas) y revísalo en VISTA PREVIA.')}</div>
                        </div>
                        <textarea id="nt-body" class="field-textarea mono" rows="7" placeholder="${L('Supporta Markdown: **grassetto**, `codice`, ## Titolo, - [ ] checklist, > CAUTION, tabelle | col | col |...', 'Supports Markdown: **bold**, `code`, ## Heading, - [ ] checklist, > CAUTION, tables | col | col |...', 'Admite Markdown: **negrita**, `código`, ## Encabezado, - [ ] checklist, > CAUTION, tablas | col | col |...')}">${esc(d.body)}</textarea>
                        <div id="nt-body-preview" class="md-preview-box md-content hidden"></div>
                    </div>

                    <div class="field-group" style="margin-top:12px;">
                        <div class="md-editor-head">
                            <label class="field-label" style="margin:0;">📎 ${L('ALLEGATI (FOTO & PDF)', 'ATTACHMENTS (PHOTOS & PDF)', 'ADJUNTOS (FOTOS Y PDF)')}</label>
                            <span class="dim-small tabular" id="nt-att-counter">0/${state.maxAttachmentsPerNote} · max ${state.maxAttachmentMB} MB</span>
                        </div>
                        ${state.canUploadAttachments ? `
                            <div class="nt-att-dropzone" id="nt-att-drop">
                                <input type="file" id="nt-att-file" class="hidden" accept="image/jpeg,image/png,image/webp,application/pdf" multiple>
                                <input type="file" id="nt-att-cam" class="hidden" accept="image/*" capture="environment">
                                <div class="nt-att-drop-btns">
                                    <button type="button" class="btn-ghost btn-sm" id="nt-att-pick-btn">📎 ${L('ALLEGA FOTO / PDF', 'ATTACH PHOTO / PDF', 'ADJUNTAR FOTO / PDF')}</button>
                                    <button type="button" class="btn-ghost btn-sm" id="nt-att-cam-btn">📷 ${L('SCATTA FOTO', 'TAKE PHOTO', 'HACER FOTO')}</button>
                                </div>
                                <div class="dim-small" id="nt-att-hint">
                                    ${L(`Trascina o incolla (Ctrl+V) · JPG/PNG/WebP/PDF · max ${state.maxAttachmentMB} MB · foto ottimizzate auto`, `Drop or paste (Ctrl+V) · JPG/PNG/WebP/PDF · max ${state.maxAttachmentMB} MB · auto photo optimization`, `Arrastra o pega (Ctrl+V) · JPG/PNG/WebP/PDF · máx. ${state.maxAttachmentMB} MB · fotos optimizadas auto`)}
                                </div>
                            </div>
                        ` : `
                            <div class="nt-att-demo-lock">
                                🔒 ${L('Upload di foto e PDF disabilitato sull\'account demo pubblico.', 'Photo & PDF uploads are disabled on the public demo account.', 'La subida de fotos y PDF está deshabilitada en la cuenta demo pública.')}
                            </div>
                        `}
                        <div id="nt-att-editor-list" class="nt-att-editor-list"></div>
                    </div>

                    <label class="check-row" style="margin-top:12px;">
                        <input type="checkbox" id="nt-pinned" ${d.pinned ? 'checked' : ''}>
                        <span>${L('Fissa in alto (★)', 'Pin to top (★)', 'Fijar arriba (★)')}</span>
                    </label>

                    <div id="nt-form-error" class="error-msg"></div>

                    <datalist id="nt-dl-ata">${ATA_CHAPTERS.map(a => `<option value="${a.code}">${a.code} — ${esc(a.title)}</option>`).join('')}</datalist>
                    <datalist id="nt-dl-ac">${aircraftHints.map(v => `<option value="${esc(v)}">`).join('')}</datalist>
                </div>

                <div class="modal-footer">
                    <button type="button" class="btn-ghost" id="nt-m-cancel">${L('ANNULLA', 'CANCEL', 'CANCELAR')}</button>
                    <button type="submit" class="btn-primary" id="nt-m-save">${L('SALVA NOTA', 'SAVE NOTE', 'GUARDAR NOTA')}</button>
                </div>
            </form>
        </div>
    `);

    const existingAtts = Array.isArray(d.attachments) ? d.attachments.map(a => ({ ...a })) : [];
    const removedAttIds = new Set();
    const pendingFiles = []; // { id, file, previewUrl, isImage, compressed, origSize }
    let pendingSeq = 0;

    const cleanupPendingPreviews = () => {
        for (const item of pendingFiles) {
            if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        }
    };
    const normalizePastedFile = (file, index = 0) => {
        const orig = (file?.name || '').trim();
        const isGeneric = !orig || /^(image|blob|screenshot|clipboard)(\.[a-z0-9]+)?$/i.test(orig);
        if (!isGeneric) return file;
        const mime = (file?.type || '').toLowerCase();
        const ext = mime === 'image/jpeg' ? '.jpg'
            : mime === 'image/webp' ? '.webp'
            : mime === 'application/pdf' ? '.pdf'
            : '.png';
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
        const suffix = index > 0 ? `_${index + 1}` : '';
        const nextName = `screenshot_${stamp}${suffix}${ext}`;
        try {
            return new File([file], nextName, { type: file.type || 'image/png', lastModified: Date.now() });
        } catch {
            return file;
        }
    };
    const onEditorPaste = async (ev) => {
        if (!document.getElementById('nt-form')) {
            document.removeEventListener('paste', onEditorPaste);
            return;
        }
        const cd = ev.clipboardData;
        if (!cd) return;
        const pasted = [];
        if (cd.items && cd.items.length > 0) {
            for (const item of Array.from(cd.items)) {
                if (item.kind === 'file') {
                    const f = item.getAsFile();
                    if (f) pasted.push(f);
                }
            }
        }
        if (pasted.length === 0 && cd.files && cd.files.length > 0) {
            for (const f of Array.from(cd.files)) pasted.push(f);
        }
        if (pasted.length === 0) return;

        if (!state.canUploadAttachments) {
            if (!cd.getData('text/plain')) ev.preventDefault();
            toast(L('Upload di foto e PDF disabilitato sull\'account demo pubblico.', 'Photo & PDF uploads are disabled on the public demo account.', 'La subida de fotos y PDF está deshabilitada en la cuenta demo pública.'), 'warn');
            return;
        }

        ev.preventDefault();
        const beforeCount = pendingFiles.length;
        const named = pasted.map((f, i) => normalizePastedFile(f, i));
        await enqueueFiles(named);
        const added = pendingFiles.length - beforeCount;
        if (added > 0) {
            toast(
                added === 1
                    ? L('Screenshot / allegato incollato', 'Screenshot / attachment pasted', 'Captura / adjunto pegado')
                    : L(`${added} allegati incollati`, `${added} attachments pasted`, `${added} adjuntos pegados`),
                'ok'
            );
        }
    };
    document.addEventListener('paste', onEditorPaste);

    const closeEditorModal = () => {
        document.removeEventListener('paste', onEditorPaste);
        cleanupPendingPreviews();
        closeModal();
    };

    document.getElementById('nt-m-close').addEventListener('click', closeEditorModal);
    document.getElementById('nt-m-cancel').addEventListener('click', closeEditorModal);

    const attListEl = document.getElementById('nt-att-editor-list');
    const attCounterEl = document.getElementById('nt-att-counter');
    const attDropEl = document.getElementById('nt-att-drop');
    const attFileInput = document.getElementById('nt-att-file');
    const attCamInput = document.getElementById('nt-att-cam');

    const activeAttCount = () => existingAtts.filter(a => !removedAttIds.has(a.id)).length + pendingFiles.length;

    const renderEditorAttachments = () => {
        if (attCounterEl) {
            attCounterEl.textContent = `${activeAttCount()}/${state.maxAttachmentsPerNote} · max ${state.maxAttachmentMB} MB`;
        }
        if (!attListEl) return;

        const visibleExisting = existingAtts.filter(a => !removedAttIds.has(a.id));
        if (visibleExisting.length === 0 && pendingFiles.length === 0) {
            attListEl.innerHTML = '';
            return;
        }

        const existingHtml = visibleExisting.map(a => `
            <div class="nt-att-ed-row">
                ${a.is_image
                    ? `<img class="nt-att-ed-thumb" src="${attachmentUrl(a.id)}" alt="">`
                    : `<span class="badge badge-warn nt-att-ed-pdf-ico">PDF</span>`}
                <div class="nt-att-ed-info">
                    <div class="nt-att-ed-name" title="${esc(a.orig_name)}">${esc(a.orig_name)}</div>
                    <div class="dim-small tabular">${formatFileSize(a.size_bytes)}</div>
                </div>
                <div class="nt-att-ed-actions">
                    ${!a.is_image ? `<button type="button" class="btn-icon" data-att-open-existing="${a.id}" data-att-dl-name="${esc(a.orig_name)}" data-att-size="${a.size_bytes}" title="${L('Apri PDF in-app', 'Open PDF in-app', 'Abrir PDF en la app')}">👁</button>` : ''}
                    <button type="button" class="btn-icon" data-att-dl-existing="${a.id}" data-att-dl-name="${esc(a.orig_name)}" title="${L('Scarica allegato', 'Download attachment', 'Descargar adjunto')}">↓</button>
                    ${state.canUploadAttachments ? `<button type="button" class="btn-icon danger" data-att-rm-existing="${a.id}" title="${L('Rimuovi allegato', 'Remove attachment', 'Eliminar adjunto')}">✕</button>` : ''}
                </div>
            </div>
        `).join('');

        const pendingHtml = pendingFiles.map(item => `
            <div class="nt-att-ed-row is-new">
                ${item.isImage && item.previewUrl
                    ? `<img class="nt-att-ed-thumb" src="${item.previewUrl}" alt="">`
                    : `<span class="badge badge-warn nt-att-ed-pdf-ico">PDF</span>`}
                <div class="nt-att-ed-info">
                    <div class="nt-att-ed-name" title="${esc(item.file.name)}">${esc(item.file.name)}</div>
                    <div class="dim-small tabular">
                        ${formatFileSize(item.file.size)}
                        ${item.compressed ? ` · <span class="text-ok">${L('ottimizzata da', 'optimized from', 'optimizada de')} ${formatFileSize(item.origSize)}</span>` : ''}
                        · <span class="text-label">${L('NUOVO', 'NEW', 'NUEVO')}</span>
                    </div>
                </div>
                <button type="button" class="btn-icon danger" data-att-rm-pending="${item.id}" title="${L('Rimuovi dalla coda', 'Remove from queue', 'Quitar de la cola')}">✕</button>
            </div>
        `).join('');

        attListEl.innerHTML = existingHtml + pendingHtml;

        attListEl.querySelectorAll('[data-att-open-existing]').forEach(btn => {
            btn.addEventListener('click', () => {
                const attId = Number(btn.dataset.attOpenExisting);
                if (!attId) return;
                openPdfViewer({
                    url: attachmentUrl(attId, false),
                    downloadUrl: attachmentUrl(attId, true),
                    name: btn.dataset.attDlName || 'document.pdf',
                    size: Number(btn.dataset.attSize || 0),
                });
            });
        });
        attListEl.querySelectorAll('[data-att-dl-existing]').forEach(btn => {
            btn.addEventListener('click', () => {
                triggerAttachmentDownload(Number(btn.dataset.attDlExisting), btn.dataset.attDlName || 'attachment', btn);
            });
        });
        attListEl.querySelectorAll('[data-att-rm-existing]').forEach(btn => {
            btn.addEventListener('click', () => {
                removedAttIds.add(Number(btn.dataset.attRmExisting));
                renderEditorAttachments();
            });
        });
        attListEl.querySelectorAll('[data-att-rm-pending]').forEach(btn => {
            btn.addEventListener('click', () => {
                const pid = Number(btn.dataset.attRmPending);
                const idx = pendingFiles.findIndex(x => x.id === pid);
                if (idx >= 0) {
                    if (pendingFiles[idx].previewUrl) URL.revokeObjectURL(pendingFiles[idx].previewUrl);
                    pendingFiles.splice(idx, 1);
                    renderEditorAttachments();
                }
            });
        });
    };

    const enqueueFiles = async (rawFiles) => {
        if (!state.canUploadAttachments || !rawFiles || rawFiles.length === 0) return;
        const maxBytes = state.maxAttachmentMB * 1024 * 1024;
        const errEl = document.getElementById('nt-form-error');
        if (errEl) errEl.textContent = '';

        for (const raw of Array.from(rawFiles)) {
            if (activeAttCount() >= state.maxAttachmentsPerNote) {
                toast(L(`Massimo ${state.maxAttachmentsPerNote} allegati per nota`, `Maximum ${state.maxAttachmentsPerNote} attachments per note`, `Máximo ${state.maxAttachmentsPerNote} adjuntos por nota`), 'warn');
                break;
            }
            const isPdf = isPDFFile(raw);
            const isImg = isImageFile(raw);
            if (!isPdf && !isImg) {
                toast(L(`"${raw.name}": consentiti solo JPG, PNG, WebP e PDF`, `"${raw.name}": only JPG, PNG, WebP and PDF allowed`, `"${raw.name}": solo se permiten JPG, PNG, WebP y PDF`), 'error');
                continue;
            }
            try {
                let finalFile = raw;
                let compressed = false;
                let origSize = raw.size;
                if (isImg) {
                    const opt = await optimizeImageFile(raw, maxBytes);
                    finalFile = opt.file;
                    compressed = opt.compressed;
                    origSize = opt.origSize;
                }
                if (finalFile.size > maxBytes) {
                    toast(L(`"${raw.name}" supera il limite di ${state.maxAttachmentMB} MB`, `"${raw.name}" exceeds the ${state.maxAttachmentMB} MB limit`, `"${raw.name}" supera el límite de ${state.maxAttachmentMB} MB`), 'error');
                    continue;
                }
                pendingFiles.push({
                    id: ++pendingSeq,
                    file: finalFile,
                    previewUrl: isImg ? URL.createObjectURL(finalFile) : '',
                    isImage: isImg,
                    compressed,
                    origSize,
                });
            } catch (err) {
                toast(err.message || L('Errore elaborazione file', 'File processing failed', 'Error al procesar el archivo'), 'error');
            }
        }
        renderEditorAttachments();
    };

    document.getElementById('nt-att-pick-btn')?.addEventListener('click', () => attFileInput?.click());
    document.getElementById('nt-att-cam-btn')?.addEventListener('click', () => attCamInput?.click());
    attFileInput?.addEventListener('change', async () => {
        await enqueueFiles(attFileInput.files);
        attFileInput.value = '';
    });
    attCamInput?.addEventListener('change', async () => {
        await enqueueFiles(attCamInput.files);
        attCamInput.value = '';
    });
    if (attDropEl) {
        attDropEl.addEventListener('dragover', (e) => {
            e.preventDefault();
            attDropEl.classList.add('dragover');
        });
        attDropEl.addEventListener('dragleave', () => attDropEl.classList.remove('dragover'));
        attDropEl.addEventListener('drop', async (e) => {
            e.preventDefault();
            attDropEl.classList.remove('dragover');
            if (e.dataTransfer?.files?.length) {
                await enqueueFiles(e.dataTransfer.files);
            }
        });
    }
    renderEditorAttachments();

    document.getElementById('nt-ata').addEventListener('input', (ev) => {
        const hit = lookupATA(ev.target.value);
        document.getElementById('nt-ata-hint').textContent = hit ? hit.title.slice(0, 16) : '';
    });

    // Markdown editor toolbar & live preview toggle
    const bodyEl = document.getElementById('nt-body');
    const previewEl = document.getElementById('nt-body-preview');
    const toolbarEl = document.getElementById('nt-md-toolbar');
    const writeBtn = document.getElementById('nt-mode-write');
    const previewBtn = document.getElementById('nt-mode-preview');
    const helpBtn = document.getElementById('nt-md-help-btn');
    const helpBox = document.getElementById('nt-md-cheatsheet');
    const helpCloseBtn = document.getElementById('nt-md-help-close');
    const linkBtn = document.getElementById('nt-md-link-btn');
    const linkBox = document.getElementById('nt-md-link-picker');
    const linkCloseBtn = document.getElementById('nt-md-link-close');
    const linkSearchEl = document.getElementById('nt-md-link-search');
    const linkListEl = document.getElementById('nt-md-link-list');
    const linkWarnEl = document.getElementById('nt-md-link-warn');
    let helpOpen = false;
    let linkOpen = false;
    let savedSelStart = bodyEl ? bodyEl.value.length : 0;
    let savedSelEnd = savedSelStart;

    const rememberBodySelection = () => {
        if (!bodyEl) return;
        savedSelStart = bodyEl.selectionStart ?? bodyEl.value.length;
        savedSelEnd = bodyEl.selectionEnd ?? bodyEl.value.length;
    };
    ['keyup', 'mouseup', 'select', 'blur'].forEach(evName => {
        bodyEl?.addEventListener(evName, rememberBodySelection);
    });

    const renderLinkPickerList = () => {
        if (!linkListEl) return;
        const tokens = parseSearchTokens(linkSearchEl?.value || '');
        const editingOrgId = Number(document.getElementById('nt-org')?.value || 0);
        const candidates = getNoteIndex().filter(item => {
            if (isEdit && Number(item.id) === Number(note.id)) return false;
            if (!tokens.length) return true;
            return matchesSearchTokens(
                tokens,
                item.ata,
                item.title,
                item.rawTitle,
                item.reference_code,
                item.reg_marks,
                item.org_code,
                item.org_name,
                item.attachment_names || '',
            );
        });

        const hasPrivateWarn = editingOrgId > 0 && candidates.some(c => !c.org_id || Number(c.org_id) !== editingOrgId);
        if (linkWarnEl) {
            linkWarnEl.classList.toggle('hidden', !hasPrivateWarn);
            if (hasPrivateWarn) {
                linkWarnEl.textContent = L(
                    'Nota condivisa: eventuali link a note 🔒 personali o di altri team saranno visibili solo a chi ha già accesso.',
                    'Shared note: links to 🔒 personal notes or other teams will only open for teammates who have access.',
                    'Nota compartida: los enlaces a notas 🔒 personales o de otros equipos solo se abrirán para quien tenga acceso.'
                );
            }
        }

        if (candidates.length === 0) {
            linkListEl.innerHTML = `<div class="dim-small" style="padding:8px 4px;">${L('Nessun\'altra nota trovata.', 'No other notes found.', 'No se encontraron otras notas.')}</div>`;
            return;
        }

        linkListEl.innerHTML = candidates.slice(0, 30).map(item => {
            const km = getKindMeta(item.kind);
            const scopeTag = item.org_id ? `👥 ${esc(item.org_code || item.org_name || 'ORG')}` : '🔒';
            const metaParts = [item.reference_code, item.ata ? `ATA ${item.ata}` : '', item.reg_marks].filter(Boolean).join(' · ');
            return `
                <button type="button" class="md-lp-item" data-pick-note-id="${item.id}">
                    <span class="${km.badgeClass}" style="font-size:8.5px; padding:1px 5px; flex-shrink:0;">${km.label}</span>
                    <span class="md-lp-main">
                        <span class="md-lp-title">${esc(item.title)}</span>
                        ${metaParts ? `<span class="md-lp-meta">${esc(metaParts)}</span>` : ''}
                    </span>
                    <span class="md-lp-scope">${scopeTag}</span>
                </button>
            `;
        }).join('');

        linkListEl.querySelectorAll('[data-pick-note-id]').forEach(btn => {
            btn.addEventListener('click', () => {
                if (!bodyEl) return;
                const picked = candidates.find(c => Number(c.id) === Number(btn.dataset.pickNoteId));
                if (!picked) return;
                const start = Math.min(savedSelStart, bodyEl.value.length);
                const end = Math.min(Math.max(savedSelEnd, start), bodyEl.value.length);
                const sel = bodyEl.value.slice(start, end).trim();
                const safeLabel = (sel || picked.title).replace(/[\[\]]/g, '');
                const ins = `[${safeLabel}](note:${picked.id})`;
                bodyEl.value = bodyEl.value.slice(0, start) + ins + bodyEl.value.slice(end);
                linkOpen = false;
                syncAuxPanels(false);
                bodyEl.focus();
                const pos = start + ins.length;
                bodyEl.setSelectionRange(pos, pos);
                savedSelStart = pos;
                savedSelEnd = pos;
            });
        });
    };

    const syncAuxPanels = (isPreview = false) => {
        helpBtn?.classList.toggle('active', helpOpen);
        helpBtn?.setAttribute('aria-expanded', helpOpen ? 'true' : 'false');
        helpBox?.classList.toggle('hidden', isPreview || !helpOpen);

        linkBtn?.classList.toggle('active', linkOpen);
        linkBtn?.setAttribute('aria-expanded', linkOpen ? 'true' : 'false');
        linkBox?.classList.toggle('hidden', isPreview || !linkOpen);
    };
    helpBtn?.addEventListener('click', () => {
        helpOpen = !helpOpen;
        if (helpOpen) linkOpen = false;
        syncAuxPanels(false);
    });
    helpCloseBtn?.addEventListener('click', () => {
        helpOpen = false;
        syncAuxPanels(false);
    });
    linkBtn?.addEventListener('click', () => {
        rememberBodySelection();
        linkOpen = !linkOpen;
        if (linkOpen) {
            helpOpen = false;
            renderLinkPickerList();
            syncAuxPanels(false);
            setTimeout(() => linkSearchEl?.focus(), 15);
        } else {
            syncAuxPanels(false);
        }
    });
    linkCloseBtn?.addEventListener('click', () => {
        linkOpen = false;
        syncAuxPanels(false);
    });
    linkSearchEl?.addEventListener('input', renderLinkPickerList);
    document.getElementById('nt-org')?.addEventListener('change', () => {
        if (linkOpen) renderLinkPickerList();
    });

    const setEditorMode = (isPreview) => {
        writeBtn?.classList.toggle('active', !isPreview);
        previewBtn?.classList.toggle('active', isPreview);
        bodyEl?.classList.toggle('hidden', isPreview);
        toolbarEl?.classList.toggle('hidden', isPreview);
        syncAuxPanels(isPreview);
        previewEl?.classList.toggle('hidden', !isPreview);
        if (isPreview && previewEl) {
            const val = bodyEl?.value || '';
            previewEl.innerHTML = val.trim()
                ? renderMarkdown(val, { noteIndex: getNoteIndex() })
                : `<span class="dim-small">${L('Nessun contenuto da visualizzare.', 'Nothing to preview yet.', 'Aún no hay contenido para previsualizar.')}</span>`;
        }
    };
    writeBtn?.addEventListener('click', () => setEditorMode(false));
    previewBtn?.addEventListener('click', () => setEditorMode(true));

    toolbarEl?.querySelectorAll('[data-md-act]').forEach(btn => {
        btn.addEventListener('click', () => {
            if (!bodyEl) return;
            const act = btn.dataset.mdAct;
            const start = bodyEl.selectionStart ?? bodyEl.value.length;
            const end = bodyEl.selectionEnd ?? bodyEl.value.length;
            const sel = bodyEl.value.slice(start, end);
            const before = bodyEl.value.slice(0, start);
            const after = bodyEl.value.slice(end);
            const needNL = before.length > 0 && !before.endsWith('\n') ? '\n' : '';

            let ins = '';
            let cursorOffset = 0;
            switch (act) {
                case 'bold':
                    ins = `**${sel || L('testo', 'text', 'texto')}**`;
                    cursorOffset = sel ? ins.length : 2;
                    break;
                case 'italic':
                    ins = `*${sel || L('testo', 'text', 'texto')}*`;
                    cursorOffset = sel ? ins.length : 1;
                    break;
                case 'heading':
                    ins = `${needNL}## ${sel || L('Sezione', 'Section', 'Sección')}`;
                    cursorOffset = ins.length;
                    break;
                case 'ul':
                    ins = `${needNL}- ${sel || L('Voce', 'Item', 'Elemento')}`;
                    cursorOffset = ins.length;
                    break;
                case 'task':
                    ins = `${needNL}- [ ] ${sel || L('Verifica / Step', 'Check / Step', 'Verificación / Paso')}`;
                    cursorOffset = ins.length;
                    break;
                case 'code':
                    if (sel.includes('\n')) {
                        ins = `${needNL}\`\`\`\n${sel}\n\`\`\`\n`;
                    } else {
                        ins = `\`${sel || 'AMM 32-41-11'}\``;
                    }
                    cursorOffset = ins.length;
                    break;
                case 'quote':
                    ins = `${needNL}> ${sel || 'CAUTION: '}`;
                    cursorOffset = ins.length;
                    break;
                case 'table':
                    ins = `${needNL}| ${L('Voce', 'Item', 'Elemento')} | ${L('Valore', 'Value', 'Valor')} |\n| --- | --- |\n|  |  |\n`;
                    cursorOffset = ins.length;
                    break;
            }
            bodyEl.value = before + ins + after;
            bodyEl.focus();
            const pos = start + cursorOffset;
            bodyEl.setSelectionRange(pos, pos);
        });
    });

    document.getElementById('nt-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const errEl = document.getElementById('nt-form-error');
        errEl.textContent = '';

        const orgSel = document.getElementById('nt-org');
        const orgVal = orgSel ? Number(orgSel.value) : 0;

        const payload = {
            org_id: orgVal > 0 ? orgVal : null,
            kind: document.getElementById('nt-kind').value,
            title: document.getElementById('nt-title').value.trim(),
            reference_code: document.getElementById('nt-ref').value.trim(),
            ata: document.getElementById('nt-ata').value.trim(),
            aircraft_type: document.getElementById('nt-ac').value.trim(),
            reg_marks: document.getElementById('nt-reg').value.trim().toUpperCase(),
            body: document.getElementById('nt-body').value.trim(),
            pinned: document.getElementById('nt-pinned').checked,
        };

        const saveBtn = document.getElementById('nt-m-save');
        const origSaveText = saveBtn ? saveBtn.textContent : '';
        if (saveBtn) saveBtn.disabled = true;

        try {
            let savedNoteId = isEdit ? note.id : 0;
            if (isEdit) {
                await apiFetch(`/api/notes/${note.id}`, { method: 'PUT', body: JSON.stringify(payload) });
            } else {
                const created = await apiFetch('/api/notes', { method: 'POST', body: JSON.stringify(payload) });
                savedNoteId = created?.note?.id || 0;
            }

            // Apply queued attachment deletions
            for (const attId of Array.from(removedAttIds)) {
                await apiFetch(`/api/notes/attachments/${attId}`, { method: 'DELETE' });
                removedAttIds.delete(attId);
            }

            // Upload newly queued attachments
            if (savedNoteId > 0 && pendingFiles.length > 0) {
                let uploaded = 0;
                const total = pendingFiles.length;
                while (pendingFiles.length > 0) {
                    const item = pendingFiles[0];
                    uploaded++;
                    if (saveBtn) {
                        saveBtn.textContent = `↑ ${L('ALLEGATI', 'UPLOADING', 'SUBIENDO')} ${uploaded}/${total}...`;
                    }
                    await uploadAttachmentFile(savedNoteId, item.file);
                    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
                    pendingFiles.shift();
                }
            }

            toast(
                isEdit
                    ? L('Nota aggiornata', 'Note updated', 'Nota actualizada')
                    : L('Nota salvata', 'Note saved', 'Nota guardada'),
                'ok'
            );
            closeEditorModal();
            await fetchNotes(true);
        } catch (err) {
            errEl.textContent = err.message;
            renderEditorAttachments();
            await fetchNotes(true);
        } finally {
            if (saveBtn) {
                saveBtn.disabled = false;
                saveBtn.textContent = origSaveText;
            }
        }
    });
}
