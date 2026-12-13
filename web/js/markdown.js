// Pure-JS, zero-dependency, XSS-safe Markdown renderer tailored for AVLedger Notes & Ref.

function escHTML(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function unescHTML(str) {
    return String(str ?? '')
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&gt;/g, '>')
        .replace(/&lt;/g, '<')
        .replace(/&amp;/g, '&');
}

function isSafeURL(raw) {
    const u = String(raw || '').trim();
    return /^(https?:\/\/|mailto:)/i.test(u);
}

function buildNoteLookup(noteIndex) {
    if (!Array.isArray(noteIndex) || noteIndex.length === 0) return null;
    const byId = new Map();
    const byTitle = new Map();
    const byRef = new Map();
    for (const n of noteIndex) {
        if (!n || n.id == null) continue;
        const id = Number(n.id);
        if (!Number.isFinite(id) || id <= 0) continue;
        byId.set(id, n);
        const t = String(n.title || '').trim().toLowerCase();
        if (t && !byTitle.has(t)) byTitle.set(t, n);
        const rt = String(n.rawTitle || '').trim().toLowerCase();
        if (rt && !byTitle.has(rt)) byTitle.set(rt, n);
        const r = String(n.reference_code || '').trim().toLowerCase();
        if (r && !byRef.has(r)) byRef.set(r, n);
    }
    return { byId, byTitle, byRef };
}

function resolveWikiTarget(rawTarget, lookup) {
    if (!lookup) return null;
    const clean = String(rawTarget || '').trim();
    if (!clean) return null;
    const idMatch = clean.match(/^#?(\d+)$/);
    if (idMatch) {
        const hit = lookup.byId.get(Number(idMatch[1]));
        if (hit) return hit;
    }
    const key = clean.toLowerCase();
    return lookup.byTitle.get(key) || lookup.byRef.get(key) || null;
}

function formatInline(rawText, noteLookup = null) {
    // 1. Escape raw HTML first so no arbitrary HTML/JS can ever pass through
    let text = escHTML(rawText);

    // 2. Protect inline `code` spans before applying emphasis/links
    const codeTokens = [];
    text = text.replace(/`([^`\n]+)`/g, (_, inner) => {
        const idx = codeTokens.length;
        codeTokens.push(`<code class="md-code">${inner}</code>`);
        return `\u0000CODE${idx}\u0000`;
    });

    // 3. Protect links (external http/mailto + internal note:ID + wiki [[Title]])
    const linkTokens = [];
    const pushLink = (html) => {
        const idx = linkTokens.length;
        linkTokens.push(html);
        return `\u0000LINK${idx}\u0000`;
    };

    // 3a. Wiki-links: [[Note Title]] or [[Note Title|Custom Label]] or [[#42|Label]]
    text = text.replace(/\[\[([^\]\n|]+?)(?:\|([^\]\n]+?))?\]\]/g, (_, rawTgt, rawLbl) => {
        const targetDecoded = unescHTML(rawTgt).trim();
        const hit = resolveWikiTarget(targetDecoded, noteLookup);
        const labelHtml = rawLbl ? rawLbl.trim() : (hit ? escHTML(hit.title) : rawTgt.trim());
        if (hit) {
            return pushLink(
                `<button type="button" class="md-note-link" data-note-link="${hit.id}" title="${escHTML(hit.title)}"><span class="md-nl-ico" aria-hidden="true">↗</span>${labelHtml}</button>`
            );
        }
        const missingCls = noteLookup ? ' md-note-link-missing' : '';
        return pushLink(
            `<button type="button" class="md-note-link${missingCls}" data-note-title="${escHTML(targetDecoded)}" title="${escHTML(targetDecoded)}"><span class="md-nl-ico" aria-hidden="true">↗</span>${labelHtml}</button>`
        );
    });

    // 3b. Markdown links: [label](note:ID) and [label](https://... | mailto:...)
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
        const decoded = unescHTML(url).trim();
        const noteMatch = decoded.match(/^note:(\d+)$/i);
        if (noteMatch) {
            const id = Number(noteMatch[1]);
            const hit = noteLookup ? noteLookup.byId.get(id) : null;
            const missingCls = noteLookup && !hit ? ' md-note-link-missing' : '';
            const titleAttr = hit ? escHTML(hit.title) : `#${id}`;
            return pushLink(
                `<button type="button" class="md-note-link${missingCls}" data-note-link="${id}" title="${titleAttr}"><span class="md-nl-ico" aria-hidden="true">↗</span>${label}</button>`
            );
        }
        if (!isSafeURL(decoded)) {
            return label;
        }
        return pushLink(
            `<a class="md-link" href="${escHTML(decoded)}" target="_blank" rel="noopener noreferrer">${label}</a>`
        );
    });

    // 4. Bold + Italic, Bold, Strikethrough, Italic
    text = text.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

    // 5. Restore protected link and inline code tokens
    text = text.replace(/\u0000LINK(\d+)\u0000/g, (_, i) => linkTokens[Number(i)] || '');
    text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeTokens[Number(i)] || '');
    return text;
}

function splitTableRow(line) {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    return s.split('|').map(cell => cell.trim());
}

function isTableSeparator(line) {
    const s = line.trim();
    if (!s.includes('|') && !s.includes('-')) return false;
    const cells = splitTableRow(s);
    if (cells.length === 0) return false;
    return cells.every(c => /^:?-{3,}:?$/.test(c));
}

function parseTableAlign(line) {
    return splitTableRow(line).map(c => {
        const left = c.startsWith(':');
        const right = c.endsWith(':');
        if (left && right) return 'center';
        if (right) return 'right';
        return 'left';
    });
}

const TASK_RE = /^[-*+]\s+\[([ xX])\]\s+(.*)$/;
const UL_RE = /^[-*+]\s+(.*)$/;
const OL_RE = /^\d+\.\s+(.*)$/;
const HEADING_RE = /^(#{1,4})\s+(.*)$/;
const HR_RE = /^(\*{3,}|-{3,}|_{3,})\s*$/;
const QUOTE_RE = /^>\s?(.*)$/;

export function renderMarkdown(src, opts = {}) {
    const raw = String(src ?? '').replace(/\r\n?/g, '\n');
    if (!raw.trim()) return '';

    const interactive = Boolean(opts.interactiveChecklists);
    const noteAttr = opts.noteId != null ? ` data-md-note="${escHTML(opts.noteId)}"` : '';
    const noteLookup = buildNoteLookup(opts.noteIndex);
    const inline = (s) => formatInline(s, noteLookup);
    const lines = raw.split('\n');
    const out = [];
    let i = 0;
    let taskCounter = 0;

    while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        // Blank line
        if (trimmed === '') {
            i++;
            continue;
        }

        // Fenced code block ```
        if (trimmed.startsWith('```')) {
            const lang = trimmed.slice(3).trim();
            i++;
            const codeLines = [];
            while (i < lines.length && !lines[i].trim().startsWith('```')) {
                codeLines.push(lines[i]);
                i++;
            }
            if (i < lines.length) i++; // consume closing ```
            const langBadge = lang ? `<div class="md-pre-lang">${escHTML(lang)}</div>` : '';
            out.push(`<div class="md-pre-wrap">${langBadge}<pre class="md-pre"><code>${escHTML(codeLines.join('\n'))}</code></pre></div>`);
            continue;
        }

        // Horizontal rule
        if (HR_RE.test(trimmed)) {
            out.push('<hr class="md-hr">');
            i++;
            continue;
        }

        // Heading (# .. ####)
        const hm = trimmed.match(HEADING_RE);
        if (hm) {
            const lvl = hm[1].length;
            out.push(`<h${lvl} class="md-h md-h${lvl}">${inline(hm[2])}</h${lvl}>`);
            i++;
            continue;
        }

        // Blockquote (> ...)
        if (QUOTE_RE.test(trimmed)) {
            const qLines = [];
            while (i < lines.length && QUOTE_RE.test(lines[i].trim())) {
                qLines.push(lines[i].trim().replace(QUOTE_RE, '$1'));
                i++;
            }
            out.push(`<blockquote class="md-quote">${qLines.map(inline).join('<br>')}</blockquote>`);
            continue;
        }

        // Markdown Table (header + separator)
        if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
            const headers = splitTableRow(line);
            const aligns = parseTableAlign(lines[i + 1]);
            i += 2;
            const bodyRows = [];
            while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
                bodyRows.push(splitTableRow(lines[i]));
                i++;
            }
            const thead = `<thead><tr>${headers.map((h, idx) =>
                `<th style="text-align:${aligns[idx] || 'left'};">${inline(h)}</th>`
            ).join('')}</tr></thead>`;
            const tbody = bodyRows.length > 0
                ? `<tbody>${bodyRows.map(row =>
                    `<tr>${headers.map((_, idx) =>
                        `<td style="text-align:${aligns[idx] || 'left'};">${inline(row[idx] || '')}</td>`
                    ).join('')}</tr>`
                ).join('')}</tbody>`
                : '';
            out.push(`<div class="md-table-wrap"><table class="md-table">${thead}${tbody}</table></div>`);
            continue;
        }

        // Unordered list or Task checklist
        if (TASK_RE.test(trimmed) || UL_RE.test(trimmed)) {
            const items = [];
            let hasTasks = false;
            while (i < lines.length) {
                const tl = lines[i].trim();
                const tm = tl.match(TASK_RE);
                if (tm) {
                    hasTasks = true;
                    const checked = tm[1].toLowerCase() === 'x';
                    const idx = taskCounter++;
                    const boxHtml = interactive
                        ? `<input type="checkbox" class="md-task-cb" data-md-task-idx="${idx}"${noteAttr} ${checked ? 'checked' : ''}>`
                        : `<span class="md-task-box ${checked ? 'checked' : ''}">${checked ? '✓' : ''}</span>`;
                    items.push(`<li class="md-task-item ${checked ? 'done' : ''}">${boxHtml}<span>${inline(tm[2])}</span></li>`);
                    i++;
                    continue;
                }
                const um = tl.match(UL_RE);
                if (um) {
                    items.push(`<li>${inline(um[1])}</li>`);
                    i++;
                    continue;
                }
                break;
            }
            out.push(`<ul class="md-ul ${hasTasks ? 'md-checklist' : ''}">${items.join('')}</ul>`);
            continue;
        }

        // Ordered list (1. ...)
        if (OL_RE.test(trimmed)) {
            const items = [];
            while (i < lines.length && OL_RE.test(lines[i].trim())) {
                const om = lines[i].trim().match(OL_RE);
                items.push(`<li>${inline(om[1])}</li>`);
                i++;
            }
            out.push(`<ol class="md-ol">${items.join('')}</ol>`);
            continue;
        }

        // Paragraph: collect contiguous normal text lines
        const pLines = [];
        while (i < lines.length) {
            const cur = lines[i];
            const ct = cur.trim();
            if (
                ct === '' ||
                ct.startsWith('```') ||
                HR_RE.test(ct) ||
                HEADING_RE.test(ct) ||
                QUOTE_RE.test(ct) ||
                TASK_RE.test(ct) ||
                UL_RE.test(ct) ||
                OL_RE.test(ct) ||
                (cur.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
            ) {
                break;
            }
            pLines.push(inline(cur));
            i++;
        }
        if (pLines.length > 0) {
            out.push(`<p class="md-p">${pLines.join('<br>')}</p>`);
        }
    }

    return out.join('');
}

// toggleMarkdownTask toggles the N-th checklist item (- [ ] <-> - [x]) outside fenced code blocks.
export function toggleMarkdownTask(src, targetIdx) {
    const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
    let inFence = false;
    let idx = 0;

    for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (trimmed.startsWith('```')) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;
        if (TASK_RE.test(trimmed)) {
            if (idx === targetIdx) {
                lines[i] = lines[i].replace(/\[([ xX])\]/, (_, mark) => (mark.toLowerCase() === 'x' ? '[ ]' : '[x]'));
                break;
            }
            idx++;
        }
    }
    return lines.join('\n');
}

// extractNoteLinks returns a Set of note IDs referenced via [label](note:ID) or [[Title]] outside code blocks.
export function extractNoteLinks(src, noteIndex = []) {
    const ids = new Set();
    const raw = String(src ?? '').replace(/\r\n?/g, '\n');
    if (!raw) return ids;

    const lookup = buildNoteLookup(noteIndex);
    const lines = raw.split('\n');
    let inFence = false;

    for (const line of lines) {
        if (line.trim().startsWith('```')) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;

        // Strip inline `code` spans before matching links
        const cleaned = line.replace(/`[^`\n]+`/g, '');

        for (const m of cleaned.matchAll(/\[[^\]]+\]\(note:(\d+)\)/gi)) {
            const id = Number(m[1]);
            if (Number.isFinite(id) && id > 0) ids.add(id);
        }
        if (lookup) {
            for (const m of cleaned.matchAll(/\[\[([^\]\n|]+?)(?:\|[^\]\n]+?)?\]\]/g)) {
                const hit = resolveWikiTarget(m[1], lookup);
                if (hit) ids.add(Number(hit.id));
            }
        }
    }
    return ids;
}

// stripMarkdown turns Markdown notes into clean plain text (ideal for Logbook task prefill).
export function stripMarkdown(src) {
    return String(src ?? '')
        .replace(/\r\n?/g, '\n')
        .replace(/```[^\n]*\n([\s\S]*?)```/g, '$1')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/^>\s?/gm, '')
        .replace(/^[-*+]\s+\[[ xX]\]\s+/gm, '- ')
        .replace(/\[\[([^\]\n|]+?)\|([^\]\n]+?)\]\]/g, '$2')
        .replace(/\[\[([^\]\n]+?)\]\]/g, '$1')
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
        .replace(/\*\*\*([^*]+)\*\*\*/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\*([^*\n]+)\*/g, '$1')
        .replace(/~~([^~]+)~~/g, '$1')
        .replace(/`([^`\n]+)`/g, '$1')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}
