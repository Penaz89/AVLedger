// Pure-JS, zero-dependency, XSS-safe Markdown renderer tailored for AVLedger Notes & Ref.

function escHTML(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function isSafeURL(raw) {
    const u = String(raw || '').trim();
    return /^(https?:\/\/|mailto:)/i.test(u);
}

function formatInline(rawText) {
    // 1. Escape raw HTML first so no arbitrary HTML/JS can ever pass through
    let text = escHTML(rawText);

    // 2. Protect inline `code` spans before applying emphasis/links
    const codeTokens = [];
    text = text.replace(/`([^`\n]+)`/g, (_, inner) => {
        const idx = codeTokens.length;
        codeTokens.push(`<code class="md-code">${inner}</code>`);
        return `\u0000CODE${idx}\u0000`;
    });

    // 3. Links: [label](url) — strictly whitelist http(s) and mailto
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
        const decoded = url.replace(/&amp;/g, '&');
        if (!isSafeURL(decoded)) {
            return label;
        }
        return `<a class="md-link" href="${escHTML(decoded)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });

    // 4. Bold + Italic, Bold, Strikethrough, Italic
    text = text.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

    // 5. Restore protected inline code tokens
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
            out.push(`<h${lvl} class="md-h md-h${lvl}">${formatInline(hm[2])}</h${lvl}>`);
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
            out.push(`<blockquote class="md-quote">${qLines.map(formatInline).join('<br>')}</blockquote>`);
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
                `<th style="text-align:${aligns[idx] || 'left'};">${formatInline(h)}</th>`
            ).join('')}</tr></thead>`;
            const tbody = bodyRows.length > 0
                ? `<tbody>${bodyRows.map(row =>
                    `<tr>${headers.map((_, idx) =>
                        `<td style="text-align:${aligns[idx] || 'left'};">${formatInline(row[idx] || '')}</td>`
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
                    items.push(`<li class="md-task-item ${checked ? 'done' : ''}">${boxHtml}<span>${formatInline(tm[2])}</span></li>`);
                    i++;
                    continue;
                }
                const um = tl.match(UL_RE);
                if (um) {
                    items.push(`<li>${formatInline(um[1])}</li>`);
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
                items.push(`<li>${formatInline(om[1])}</li>`);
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
            pLines.push(formatInline(cur));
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

// stripMarkdown turns Markdown notes into clean plain text (ideal for Logbook task prefill).
export function stripMarkdown(src) {
    return String(src ?? '')
        .replace(/\r\n?/g, '\n')
        .replace(/```[^\n]*\n([\s\S]*?)```/g, '$1')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/^>\s?/gm, '')
        .replace(/^[-*+]\s+\[[ xX]\]\s+/gm, '- ')
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
        .replace(/\*\*\*([^*]+)\*\*\*/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\*([^*\n]+)\*/g, '$1')
        .replace(/~~([^~]+)~~/g, '$1')
        .replace(/`([^`\n]+)`/g, '$1')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}
