import { apiFetch, esc, toast, openModal, closeModal } from '../api.js';
import { L } from '../i18n.js';

const state = {
    orgs: [],
    canCreate: false,
    isDemo: false,
    candidates: [],
};

let currentCtx = null;

export async function renderOrgs(root, ctx) {
    currentCtx = ctx;

    root.innerHTML = `
        <div class="header-bar">
            <div>
                <div class="header-title">${L('ORGANIZZAZIONI', 'ORGANIZATIONS', 'ORGANIZACIONES')}</div>
                <div class="header-sub">${L(
                    'TEAM COMPAGNIE · GILDE STAZIONE · NOTE & REF CONDIVISE · CODICI INVITO',
                    'AIRLINE TEAMS · STATION GUILDS · SHARED NOTES & REF · INVITE CODES',
                    'EQUIPOS DE AEROLÍNEA · GRUPOS DE ESTACIÓN · NOTES & REF COMPARTIDAS · CÓDIGOS DE INVITACIÓN'
                )}</div>
            </div>
            <div class="header-actions" id="org-header-actions"></div>
        </div>

        <div id="org-demo-banner"></div>

        <div class="panel" id="org-join-panel" style="margin-bottom:14px;">
            <form id="org-join-form" style="display:flex; flex-wrap:wrap; align-items:flex-end; gap:10px;">
                <div class="field-group" style="flex:1 1 220px; margin:0;">
                    <label class="field-label" for="org-join-code">${L('UNISCITI CON CODICE INVITO', 'JOIN WITH INVITE CODE', 'UNIRSE CON CÓDIGO DE INVITACIÓN')}</label>
                    <input type="text" id="org-join-code" class="field-input mono" placeholder="${L('es. ALP-7K9P3M', 'e.g. ALP-7K9P3M', 'ej. ALP-7K9P3M')}" style="text-transform:uppercase;">
                </div>
                <button type="submit" class="btn-amber" id="org-join-btn">${L('+ ENTRA NELL\'ORG', '+ JOIN ORG', '+ UNIRSE A LA ORG')}</button>
            </form>
        </div>

        <div id="org-list-wrap" class="orgs-grid"></div>
    `;

    document.getElementById('org-join-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const input = document.getElementById('org-join-code');
        const code = (input?.value || '').trim().toUpperCase();
        if (!code) {
            toast(L('Inserisci un codice invito', 'Enter an invite code', 'Introduce un código de invitación'), 'error');
            return;
        }
        try {
            const res = await apiFetch('/api/orgs/join', {
                method: 'POST',
                body: JSON.stringify({ invite_code: code }),
            });
            if (input) input.value = '';
            if (res.already_member) {
                toast(L(`Fai già parte di "${res.org_name}"`, `Already a member of "${res.org_name}"`, `Ya eres miembro de "${res.org_name}"`), 'warn');
            } else {
                toast(L(`Sei entrato in "${res.org_name}"!`, `Joined "${res.org_name}"!`, `¡Te has unido a "${res.org_name}"!`), 'ok');
            }
            await loadOrgs();
        } catch (err) {
            toast(err.message, 'error');
        }
    });

    await loadOrgs();
}

async function loadOrgs() {
    try {
        const res = await apiFetch('/api/orgs');
        state.orgs = res.orgs || [];
        state.canCreate = Boolean(res.can_create);
        state.isDemo = Boolean(res.is_demo);

        const memberCount = state.orgs.filter(o => o.is_member).length;
        currentCtx?.updateOrgsBadge?.(memberCount);

        renderHeaderAndBanner();
        renderOrgsGrid();
    } catch (err) {
        toast(err.message, 'error');
    }
}

function renderHeaderAndBanner() {
    const actionsEl = document.getElementById('org-header-actions');
    if (actionsEl) {
        actionsEl.innerHTML = state.canCreate
            ? `<button type="button" class="btn-primary" id="org-create-btn">${L('+ NUOVA ORGANIZZAZIONE', '+ NEW ORGANIZATION', '+ NUEVA ORGANIZACIÓN')}</button>`
            : '';
        document.getElementById('org-create-btn')?.addEventListener('click', () => openOrgFormModal(null));
    }

    const demoEl = document.getElementById('org-demo-banner');
    const joinPanel = document.getElementById('org-join-panel');
    if (state.isDemo) {
        if (joinPanel) joinPanel.classList.add('hidden');
        if (demoEl) {
            demoEl.innerHTML = `
                <div class="panel" style="margin-bottom:14px; border-left:3px solid var(--warn);">
                    <div class="memo warn">
                        <span>▸</span>
                        <span>${L(
                            'Le organizzazioni condivise sono disabilitate sull\'account <strong>demo</strong> pubblico per proteggere i dati dei team reali.',
                            'Shared organizations are disabled on the public <strong>demo</strong> account to protect real team data.',
                            'Las organizaciones compartidas están deshabilitadas en la cuenta <strong>demo</strong> pública para proteger los datos de equipos reales.'
                        )}</span>
                    </div>
                </div>
            `;
        }
    } else {
        if (joinPanel) joinPanel.classList.remove('hidden');
        if (demoEl) demoEl.innerHTML = '';
    }
}

function renderOrgsGrid() {
    const wrap = document.getElementById('org-list-wrap');
    if (!wrap) return;

    if (state.orgs.length === 0) {
        wrap.innerHTML = `
            <div class="empty-state" style="grid-column:1/-1;">
                ${state.isDemo
                    ? L('Account demo isolato: crea un account personale per unirti o gestire organizzazioni.', 'Isolated demo account: use a personal account to join or manage organizations.', 'Cuenta demo aislada: utiliza una cuenta personal para unirte o gestionar organizaciones.')
                    : (state.canCreate
                        ? L('Nessuna organizzazione ancora presente.<br>Crea la prima organizzazione per condividere <strong>Notes &amp; Ref</strong> con i colleghi di compagnia o stazione.', 'No organizations yet.<br>Create your first organization to share <strong>Notes &amp; Ref</strong> with airline or station teammates.', 'Aún no hay organizaciones.<br>Crea tu primera organización para compartir <strong>Notes &amp; Ref</strong> con compañeros de aerolínea o estación.')
                        : L('Non fai ancora parte di nessuna organizzazione.<br>Inserisci sopra il <strong>codice invito</strong> fornito dal moderatore o chiedigli di aggiungerti per username.', 'You are not in any organization yet.<br>Enter an <strong>invite code</strong> above or ask your moderator to add your username.', 'Aún no perteneces a ninguna organización.<br>Introduce arriba un <strong>código de invitación</strong> o pide a tu moderador que te añada por usuario.'))}
            </div>
        `;
        return;
    }

    wrap.innerHTML = state.orgs.map(o => {
        const roleBadge = o.my_role === 'LEAD'
            ? `<span class="badge badge-warn">★ LEAD</span>`
            : (o.my_role === 'MEMBER'
                ? `<span class="badge badge-ok">MEMBER</span>`
                : `<span class="badge badge-dim">${L('ADMIN VIEW', 'ADMIN VIEW', 'VISTA ADMIN')}</span>`);

        return `
            <article class="org-card ${o.my_role === 'LEAD' ? 'is-lead' : ''}">
                <div class="org-card-top">
                    <div style="display:flex; align-items:center; gap:8px; min-width:0; flex-wrap:wrap;">
                        ${o.code ? `<span class="badge badge-org">${esc(o.code)}</span>` : ''}
                        ${roleBadge}
                    </div>
                    ${o.can_manage ? `
                        <div style="display:flex; gap:5px; flex-shrink:0;">
                            <button type="button" class="btn-icon" data-org-edit="${o.id}" title="${L('Modifica', 'Edit', 'Editar')}">✎</button>
                            <button type="button" class="btn-icon danger" data-org-del="${o.id}" title="${L('Elimina', 'Delete', 'Eliminar')}">✕</button>
                        </div>
                    ` : ''}
                </div>

                <div class="org-card-name">${esc(o.name)}</div>
                ${o.description ? `<div class="org-card-desc">${esc(o.description)}</div>` : ''}

                <div class="org-meta-strip">
                    <span>👥 <strong>${o.member_count}</strong> ${o.member_count === 1 ? L('membro', 'member', 'miembro') : L('membri', 'members', 'miembros')}</span>
                    <span>✎ <strong>${o.notes_count}</strong> ${L('note', 'notes', 'notas')}</span>
                    <span>⚒ <strong>${o.tools_count || 0}</strong> ${L('strumenti', 'tools', 'herramientas')}</span>
                </div>

                ${o.can_manage && o.invite_code ? `
                    <div class="org-invite-chip">
                        <div style="min-width:0;">
                            <div class="dim-small">${L('CODICE INVITO', 'INVITE CODE', 'CÓDIGO DE INVITACIÓN')}</div>
                            <div class="mono text-warn" style="font-size:12.5px; font-weight:700; letter-spacing:0.08em;">${esc(o.invite_code)}</div>
                        </div>
                        <div style="display:flex; gap:5px; flex-shrink:0;">
                            <button type="button" class="btn-ghost btn-sm" data-org-copy="${esc(o.invite_code)}">${L('COPIA', 'COPY', 'COPIAR')}</button>
                            <button type="button" class="btn-icon" data-org-regen="${o.id}" title="${L('Rigenera codice invito', 'Regenerate invite code', 'Regenerar código de invitación')}">↻</button>
                        </div>
                    </div>
                ` : ''}

                <div class="org-card-foot">
                    <button type="button" class="btn-ghost btn-sm" data-org-members="${o.id}">
                        👥 ${L('MEMBRI', 'MEMBERS', 'MIEMBROS')} (${o.member_count})
                    </button>
                    ${o.is_member ? `
                        <div style="display:flex; gap:6px; flex-wrap:wrap;">
                            <button type="button" class="btn-primary btn-sm" data-org-notes="${o.id}">
                                ✎ ${L('NOTE →', 'NOTES →', 'NOTAS →')}
                            </button>
                            <button type="button" class="btn-amber btn-sm" data-org-tools="${o.id}">
                                ⚒ ${L('TOOLING →', 'TOOLING →', 'TOOLING →')}
                            </button>
                        </div>
                    ` : ''}
                </div>
            </article>
        `;
    }).join('');

    wrap.querySelectorAll('[data-org-copy]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const code = btn.dataset.orgCopy;
            try {
                await navigator.clipboard.writeText(code);
                toast(`${L('Codice copiato', 'Code copied', 'Código copiado')}: ${code}`, 'ok');
            } catch {
                toast(code, 'ok');
            }
        });
    });

    wrap.querySelectorAll('[data-org-regen]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const id = Number(btn.dataset.orgRegen);
            if (!confirm(L(
                'Generare un nuovo codice invito? Il codice precedente non sarà più valido.',
                'Generate a new invite code? The previous code will stop working.',
                '¿Generar un nuevo código de invitación? El código anterior dejará de funcionar.'
            ))) return;
            try {
                await apiFetch(`/api/orgs/${id}/regenerate-code`, { method: 'POST' });
                toast(L('Codice invito rigenerato', 'Invite code regenerated', 'Código de invitación regenerado'), 'ok');
                await loadOrgs();
            } catch (err) {
                toast(err.message, 'error');
            }
        });
    });

    wrap.querySelectorAll('[data-org-edit]').forEach(btn => {
        btn.addEventListener('click', () => {
            const org = state.orgs.find(x => x.id === Number(btn.dataset.orgEdit));
            if (org) openOrgFormModal(org);
        });
    });

    wrap.querySelectorAll('[data-org-del]').forEach(btn => {
        btn.addEventListener('click', () => {
            const org = state.orgs.find(x => x.id === Number(btn.dataset.orgDel));
            if (org) openDeleteOrgModal(org, loadOrgs);
        });
    });

    wrap.querySelectorAll('[data-org-members]').forEach(btn => {
        btn.addEventListener('click', () => {
            const org = state.orgs.find(x => x.id === Number(btn.dataset.orgMembers));
            if (org) openMembersModal(org);
        });
    });

    wrap.querySelectorAll('[data-org-notes]').forEach(btn => {
        btn.addEventListener('click', () => {
            currentCtx?.navigate?.('notes', { scope: `ORG:${btn.dataset.orgNotes}` });
        });
    });

    wrap.querySelectorAll('[data-org-tools]').forEach(btn => {
        btn.addEventListener('click', () => {
            currentCtx?.navigate?.('tooling', { scope: `ORG:${btn.dataset.orgTools}` });
        });
    });
}

export function openDeleteOrgModal(org, onDeleted) {
    const notesCnt = org.notes_count || 0;
    const toolsCnt = org.tools_count || 0;
    const hasShared = (notesCnt + toolsCnt) > 0;
    const itemsLabelIT = [
        notesCnt > 0 ? `${notesCnt} ${notesCnt === 1 ? 'nota' : 'note'}` : '',
        toolsCnt > 0 ? `${toolsCnt} ${toolsCnt === 1 ? 'strumento' : 'strumenti'}` : '',
    ].filter(Boolean).join(' e ');
    const itemsLabelEN = [
        notesCnt > 0 ? `${notesCnt} ${notesCnt === 1 ? 'note' : 'notes'}` : '',
        toolsCnt > 0 ? `${toolsCnt} ${toolsCnt === 1 ? 'tool' : 'tools'}` : '',
    ].filter(Boolean).join(' and ');
    const itemsLabelES = [
        notesCnt > 0 ? `${notesCnt} ${notesCnt === 1 ? 'nota' : 'notas'}` : '',
        toolsCnt > 0 ? `${toolsCnt} ${toolsCnt === 1 ? 'herramienta' : 'herramientas'}` : '',
    ].filter(Boolean).join(' y ');

    openModal(`
        <div class="modal-card modal-sm">
            <div class="modal-header">
                <span class="panel-label text-crit" style="margin:0;">${L('ELIMINA ORGANIZZAZIONE', 'DELETE ORGANIZATION', 'ELIMINAR ORGANIZACIÓN')}</span>
                <button type="button" class="btn-icon" id="org-del-close">✕</button>
            </div>
            <div class="modal-body">
                <div style="font-size:13px; color:var(--text); line-height:1.5;">
                    ${L(
                        `Stai per eliminare definitivamente <strong>${esc(org.name)}</strong> (${org.member_count || 0} membri).`,
                        `You are about to permanently delete <strong>${esc(org.name)}</strong> (${org.member_count || 0} members).`,
                        `Estás a punto de eliminar definitivamente <strong>${esc(org.name)}</strong> (${org.member_count || 0} miembros).`
                    )}
                </div>

                ${hasShared ? `
                    <div class="field-group" style="margin-top:12px;">
                        <label class="field-label">${L(`COSA FARE CON I CONTENUTI CONDIVISI (${itemsLabelIT})?`, `WHAT TO DO WITH SHARED ITEMS (${itemsLabelEN})?`, `¿QUÉ HACER CON LOS ELEMENTOS COMPARTIDOS (${itemsLabelES})?`)}</label>
                        <div style="display:flex; flex-direction:column; gap:8px; margin-top:4px;">
                            <label class="org-del-opt">
                                <input type="radio" name="org-del-notes" value="keep" checked>
                                <div>
                                    <div class="mono" style="font-size:11.5px; font-weight:600; color:var(--ok);">
                                        🔒 ${L('Mantieni come personali', 'Keep as personal', 'Mantener como personales')}
                                    </div>
                                    <div class="dim-small" style="margin-top:2px;">
                                        ${L(
                                            'Note e strumenti condivisi tornano nello spazio Personale dei rispettivi autori.',
                                            'Shared notes and tools return to their original authors\' Personal space.',
                                            'Las notas y herramientas compartidas volverán al espacio Personal de sus respectivos autores.'
                                        )}
                                    </div>
                                </div>
                            </label>
                            <label class="org-del-opt danger">
                                <input type="radio" name="org-del-notes" value="delete">
                                <div>
                                    <div class="mono" style="font-size:11.5px; font-weight:600; color:var(--crit);">
                                        ✕ ${L(`Elimina anche ${itemsLabelIT}`, `Also delete ${itemsLabelEN}`, `Eliminar también ${itemsLabelES}`)}
                                    </div>
                                    <div class="dim-small" style="margin-top:2px;">
                                        ${L(
                                            'Tutti gli elementi condivisi dell\'organizzazione verranno cancellati definitivamente.',
                                            'All shared items in this organization will be permanently removed.',
                                            'Todos los elementos compartidos de esta organización se eliminarán definitivamente.'
                                        )}
                                    </div>
                                </div>
                            </label>
                        </div>
                    </div>
                ` : `
                    <div class="dim-small" style="margin-top:10px;">
                        ${L('Questa organizzazione non contiene note o strumenti condivisi.', 'This organization has no shared notes or tools.', 'Esta organización no contiene notas ni herramientas compartidas.')}
                    </div>
                `}
            </div>
            <div class="modal-footer">
                <button type="button" class="btn-ghost" id="org-del-cancel">${L('ANNULLA', 'CANCEL', 'CANCELAR')}</button>
                <button type="button" class="btn-danger" id="org-del-confirm">${L('ELIMINA', 'DELETE', 'ELIMINAR')}</button>
            </div>
        </div>
    `);

    document.getElementById('org-del-close')?.addEventListener('click', closeModal);
    document.getElementById('org-del-cancel')?.addEventListener('click', closeModal);
    document.getElementById('org-del-confirm')?.addEventListener('click', async () => {
        const mode = document.querySelector('input[name="org-del-notes"]:checked')?.value || 'delete';
        const keep = hasShared && mode === 'keep';
        const btn = document.getElementById('org-del-confirm');
        if (btn) btn.disabled = true;
        try {
            await apiFetch(`/api/orgs/${org.id}?keep_notes=${keep ? '1' : '0'}`, { method: 'DELETE' });
            toast(
                keep
                    ? L('Organizzazione eliminata (note e strumenti convertiti in personali)', 'Organization deleted (items kept as personal)', 'Organización eliminada (elementos conservados como personales)')
                    : L('Organizzazione eliminata', 'Organization deleted', 'Organización eliminada'),
                'warn'
            );
            closeModal();
            if (onDeleted) await onDeleted();
        } catch (err) {
            toast(err.message, 'error');
            if (btn) btn.disabled = false;
        }
    });
}

function openOrgFormModal(org) {
    const isEdit = Boolean(org);
    openModal(`
        <div class="modal-card modal-sm">
            <div class="modal-header">
                <span class="panel-label" style="margin:0;">${isEdit ? L('MODIFICA ORGANIZZAZIONE', 'EDIT ORGANIZATION', 'EDITAR ORGANIZACIÓN') : L('NUOVA ORGANIZZAZIONE', 'NEW ORGANIZATION', 'NUEVA ORGANIZACIÓN')}</span>
                <button type="button" class="btn-icon" id="org-fm-close">✕</button>
            </div>
            <form id="org-fm-form" style="display:flex; flex-direction:column; flex:1; min-height:0;">
                <div class="modal-body">
                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="org-fm-name">${L('NOME *', 'NAME *', 'NOMBRE *')}</label>
                            <input type="text" id="org-fm-name" class="field-input" required value="${esc(org?.name || '')}" placeholder="${L('es. Line Maintenance MXP', 'e.g. Line Maintenance MXP', 'ej. Line Maintenance MAD')}">
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="org-fm-code">${L('CODICE BREVE (MAX 12)', 'SHORT CODE (MAX 12)', 'CÓDIGO CORTO (MÁX. 12)')}</label>
                            <input type="text" id="org-fm-code" class="field-input mono" maxlength="12" value="${esc(org?.code || '')}" placeholder="${L('es. AZ-MXP', 'e.g. AZ-MXP', 'ej. IB-MAD')}" style="text-transform:uppercase;">
                        </div>
                    </div>
                    <div class="field-group" style="margin-top:10px;">
                        <label class="field-label" for="org-fm-desc">${L('DESCRIZIONE / STAZIONE / FLOTTA', 'DESCRIPTION / STATION / FLEET', 'DESCRIPCIÓN / ESTACIÓN / FLOTA')}</label>
                        <textarea id="org-fm-desc" class="field-textarea" rows="3" placeholder="${L('es. Team linea A320/B737 — consegne turno, PN e riferimenti AMM condivisi', 'e.g. Line team A320/B737 — shared handovers, PNs & AMM refs', 'ej. Equipo línea A320/B737 — relevos de turno, P/N y referencias AMM compartidas')}">${esc(org?.description || '')}</textarea>
                    </div>
                    <div id="org-fm-err" class="error-msg"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-ghost" id="org-fm-cancel">${L('ANNULLA', 'CANCEL', 'CANCELAR')}</button>
                    <button type="submit" class="btn-primary">${isEdit ? L('SALVA MODIFICHE', 'SAVE CHANGES', 'GUARDAR CAMBIOS') : L('CREA ORGANIZZAZIONE', 'CREATE ORGANIZATION', 'CREAR ORGANIZACIÓN')}</button>
                </div>
            </form>
        </div>
    `);

    document.getElementById('org-fm-close')?.addEventListener('click', closeModal);
    document.getElementById('org-fm-cancel')?.addEventListener('click', closeModal);

    document.getElementById('org-fm-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const errEl = document.getElementById('org-fm-err');
        errEl.textContent = '';
        const payload = {
            name: document.getElementById('org-fm-name').value.trim(),
            code: document.getElementById('org-fm-code').value.trim().toUpperCase(),
            description: document.getElementById('org-fm-desc').value.trim(),
        };
        try {
            if (isEdit) {
                await apiFetch(`/api/orgs/${org.id}`, { method: 'PUT', body: JSON.stringify(payload) });
                toast(L('Organizzazione aggiornata', 'Organization updated', 'Organización actualizada'), 'ok');
            } else {
                await apiFetch('/api/orgs', { method: 'POST', body: JSON.stringify(payload) });
                toast(L('Organizzazione creata', 'Organization created', 'Organización creada'), 'ok');
            }
            closeModal();
            await loadOrgs();
        } catch (err) {
            errEl.textContent = err.message;
        }
    });
}

async function openMembersModal(org) {
    openModal(`
        <div class="modal-card">
            <div class="modal-header">
                <span class="panel-label" style="margin:0;">👥 ${esc(org.name)} — ${L('MEMBRI', 'MEMBERS', 'MIEMBROS')}</span>
                <button type="button" class="btn-icon" id="org-mb-close">✕</button>
            </div>
            <div class="modal-body" id="org-mb-body">
                <div class="dim-small mono">${L('CARICAMENTO MEMBRI...', 'LOADING MEMBERS...', 'CARGANDO MIEMBROS...')}</div>
            </div>
            <div class="modal-footer" id="org-mb-foot">
                <button type="button" class="btn-ghost" id="org-mb-done">${L('CHIUDI', 'CLOSE', 'CERRAR')}</button>
            </div>
        </div>
    `);
    document.getElementById('org-mb-close')?.addEventListener('click', closeModal);
    document.getElementById('org-mb-done')?.addEventListener('click', closeModal);

    await refreshMembersModalBody(org);
}

function highlightAcMatch(text, query) {
    const raw = String(text || '');
    const q = String(query || '').trim();
    if (!q) return esc(raw);
    const lower = raw.toLowerCase();
    const ql = q.toLowerCase();
    let pos = 0;
    let idx;
    let out = '';
    while ((idx = lower.indexOf(ql, pos)) !== -1) {
        if (idx > pos) out += esc(raw.slice(pos, idx));
        out += `<mark class="org-ac-hit">${esc(raw.slice(idx, idx + q.length))}</mark>`;
        pos = idx + q.length;
    }
    if (pos < raw.length) out += esc(raw.slice(pos));
    return out;
}

function rankCandidates(list, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return list.slice(0, 25);

    const scored = [];
    for (const c of list) {
        const u = (c.username || '').toLowerCase();
        const fn = (c.full_name || '').toLowerCase();
        const org = (c.organization || '').toLowerCase();
        let score = -1;
        if (u === q) score = 0;
        else if (u.startsWith(q)) score = 1;
        else if (fn.startsWith(q)) score = 2;
        else if (u.includes(q)) score = 3;
        else if (fn.includes(q) || org.includes(q)) score = 4;
        if (score >= 0) scored.push({ c, score });
    }
    scored.sort((a, b) => (a.score - b.score) || a.c.username.localeCompare(b.c.username));
    return scored.slice(0, 25).map(x => x.c);
}

function setupUserAutocomplete(input, listEl, clearBtn, availCandidates) {
    if (!input || !listEl) return;
    let isOpen = false;
    let activeIdx = -1;
    let currentMatches = [];

    const syncClearBtn = () => {
        if (!clearBtn) return;
        clearBtn.classList.toggle('hidden', !input.value);
    };

    const closeDropdown = () => {
        isOpen = false;
        activeIdx = -1;
        listEl.classList.add('hidden');
        input.setAttribute('aria-expanded', 'false');
    };

    const pickUser = (username) => {
        input.value = username;
        syncClearBtn();
        closeDropdown();
        input.focus();
    };

    const syncActiveRow = () => {
        const items = listEl.querySelectorAll('.org-ac-item');
        items.forEach((el, i) => el.classList.toggle('active', i === activeIdx));
        if (activeIdx >= 0 && items[activeIdx]) {
            items[activeIdx].scrollIntoView({ block: 'nearest' });
        }
    };

    const renderDropdown = () => {
        const q = input.value.trim();
        currentMatches = rankCandidates(availCandidates, q);
        activeIdx = currentMatches.length > 0 && q ? 0 : -1;

        if (availCandidates.length === 0) {
            listEl.innerHTML = `<div class="org-ac-empty">${L(
                'Tutti gli utenti approvati fanno già parte di questa organizzazione.',
                'All approved users are already members of this organization.',
                'Todos los usuarios aprobados ya pertenecen a esta organización.'
            )}</div>`;
        } else if (currentMatches.length === 0) {
            listEl.innerHTML = `<div class="org-ac-empty">${L(
                `Nessun utente trovato per "${esc(q)}"`,
                `No matching users for "${esc(q)}"`,
                `No se encontraron usuarios para "${esc(q)}"`
            )}</div>`;
        } else {
            const countText = q
                ? `${currentMatches.length} ${L(currentMatches.length === 1 ? 'risultato' : 'risultati', currentMatches.length === 1 ? 'match' : 'matches', currentMatches.length === 1 ? 'resultado' : 'resultados')}`
                : `${availCandidates.length} ${L(availCandidates.length === 1 ? 'utente disponibile' : 'utenti disponibili', availCandidates.length === 1 ? 'available user' : 'available users', availCandidates.length === 1 ? 'usuario disponible' : 'usuarios disponibles')}`;

            listEl.innerHTML = `
                <div class="org-ac-head">
                    <span>${esc(countText)}</span>
                    <span class="dim-small">↑↓ · ↵</span>
                </div>
                ${currentMatches.map((c, idx) => {
                    const subParts = [];
                    if (c.full_name) subParts.push(highlightAcMatch(c.full_name, q));
                    if (c.organization) subParts.push(`<span class="org-ac-org">${highlightAcMatch(c.organization, q)}</span>`);
                    return `
                        <button type="button" class="org-ac-item ${idx === activeIdx ? 'active' : ''}" role="option" data-ac-uname="${esc(c.username)}" data-ac-idx="${idx}">
                            <div class="org-ac-main">
                                <div class="org-ac-user">${highlightAcMatch(c.username, q)}</div>
                                ${subParts.length ? `<div class="org-ac-sub">${subParts.join(' · ')}</div>` : ''}
                            </div>
                            <span class="org-ac-pick">+</span>
                        </button>
                    `;
                }).join('')}
            `;

            listEl.querySelectorAll('.org-ac-item').forEach(btn => {
                btn.addEventListener('mousedown', (ev) => {
                    ev.preventDefault();
                    pickUser(btn.dataset.acUname);
                });
                btn.addEventListener('click', () => {
                    pickUser(btn.dataset.acUname);
                });
            });
        }

        isOpen = true;
        listEl.classList.remove('hidden');
        input.setAttribute('aria-expanded', 'true');
    };

    input.addEventListener('focus', renderDropdown);
    input.addEventListener('click', () => {
        if (!isOpen) renderDropdown();
    });
    input.addEventListener('input', () => {
        syncClearBtn();
        renderDropdown();
    });

    input.addEventListener('keydown', (ev) => {
        if (ev.key === 'ArrowDown') {
            ev.preventDefault();
            if (!isOpen) {
                renderDropdown();
                return;
            }
            if (currentMatches.length > 0) {
                activeIdx = (activeIdx + 1) % currentMatches.length;
                syncActiveRow();
            }
        } else if (ev.key === 'ArrowUp') {
            ev.preventDefault();
            if (!isOpen) {
                renderDropdown();
                return;
            }
            if (currentMatches.length > 0) {
                activeIdx = ((activeIdx <= 0 ? currentMatches.length : activeIdx) - 1) % currentMatches.length;
                syncActiveRow();
            }
        } else if (ev.key === 'Enter' && isOpen) {
            const target = activeIdx >= 0 ? currentMatches[activeIdx] : (currentMatches.length === 1 ? currentMatches[0] : null);
            if (target && target.username.toLowerCase() !== input.value.trim().toLowerCase()) {
                ev.preventDefault();
                pickUser(target.username);
            } else {
                closeDropdown();
            }
        } else if (ev.key === 'Escape' && isOpen) {
            ev.preventDefault();
            ev.stopPropagation();
            closeDropdown();
        }
    });

    clearBtn?.addEventListener('mousedown', (ev) => ev.preventDefault());
    clearBtn?.addEventListener('click', () => {
        input.value = '';
        syncClearBtn();
        input.focus();
        renderDropdown();
    });

    const onDocDown = (ev) => {
        if (!input.isConnected) {
            document.removeEventListener('mousedown', onDocDown);
            return;
        }
        const wrap = input.closest('.org-ac-wrap');
        if (wrap && !wrap.contains(ev.target)) {
            closeDropdown();
        }
    };
    document.addEventListener('mousedown', onDocDown);
    syncClearBtn();
}

async function refreshMembersModalBody(org) {
    const bodyEl = document.getElementById('org-mb-body');
    const footEl = document.getElementById('org-mb-foot');
    if (!bodyEl) return;

    try {
        const canFetchCandidates = Boolean(org.can_manage || currentCtx?.user?.is_admin);
        const reqs = [apiFetch(`/api/orgs/${org.id}/members`)];
        if (canFetchCandidates) {
            reqs.push(apiFetch(`/api/orgs/candidates?org_id=${org.id}`).catch(() => ({ users: [] })));
        }
        const [memRes, candRes] = await Promise.all(reqs);
        if (candRes && Array.isArray(candRes.users)) {
            state.candidates = candRes.users;
        }
        const members = memRes.members || [];
        const canManage = Boolean(memRes.can_manage);
        const myID = currentCtx?.user?.id;
        const memberSet = new Set(members.map(m => m.username.toLowerCase()));
        const availCandidates = state.candidates.filter(c => !memberSet.has(c.username.toLowerCase()));

        bodyEl.classList.toggle('org-mb-manage', canManage);

        bodyEl.innerHTML = `
            ${canManage ? `
                <form id="org-add-mem-form" style="padding-bottom:12px; margin-bottom:12px; border-bottom:1px solid var(--line);">
                    <div class="form-grid-2">
                        <div class="field-group">
                            <label class="field-label" for="org-add-uname">${L('AGGIUNGI UTENTE (USERNAME / NOME)', 'ADD USER (USERNAME / NAME)', 'AÑADIR USUARIO (USERNAME / NOMBRE)')}</label>
                            <div class="org-ac-wrap">
                                <input type="text" id="org-add-uname" class="field-input org-ac-input" required autocomplete="off" spellcheck="false"
                                       role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="org-ac-list"
                                       placeholder="${L('Clicca o digita username / nome...', 'Click or type username / name...', 'Haz clic o escribe usuario / nombre...')}">
                                <button type="button" id="org-ac-clear" class="org-ac-clear hidden" tabindex="-1" aria-label="${L('Pulisci', 'Clear', 'Limpiar')}">✕</button>
                                <div id="org-ac-list" class="org-ac-list hidden" role="listbox"></div>
                            </div>
                        </div>
                        <div class="field-group">
                            <label class="field-label" for="org-add-role">${L('RUOLO', 'ROLE', 'ROL')}</label>
                            <select id="org-add-role" class="field-select">
                                <option value="MEMBER">MEMBER</option>
                                <option value="LEAD">LEAD</option>
                            </select>
                        </div>
                    </div>
                    <div style="display:flex; justify-content:flex-end; margin-top:8px;">
                        <button type="submit" class="btn-primary btn-sm">${L('+ AGGIUNGI MEMBRO', '+ ADD MEMBER', '+ AÑADIR MIEMBRO')}</button>
                    </div>
                </form>
            ` : ''}

            <div style="display:flex; flex-direction:column; gap:6px;">
                ${members.length === 0
                    ? `<div class="empty-state">${L('Nessun membro in questa organizzazione.', 'No members in this organization.', 'No hay miembros en esta organización.')}</div>`
                    : members.map(m => `
                        <div class="admin-user-row">
                            <div style="min-width:0;">
                                <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                                    <span class="mono" style="font-size:12.5px; font-weight:600;">${esc(m.username)}</span>
                                    ${m.role === 'LEAD'
                                        ? `<span class="badge badge-warn">★ LEAD</span>`
                                        : `<span class="badge badge-dim">MEMBER</span>`}
                                    ${m.is_admin ? `<span class="badge badge-warn">ADMIN</span>` : (m.is_moderator ? `<span class="badge">MOD</span>` : '')}
                                </div>
                                <div class="dim-small">
                                    ${esc(m.full_name || '—')}${m.licence_number ? ` · AML ${esc(m.licence_number)}` : ''}
                                </div>
                            </div>
                            ${canManage ? `
                                <div style="display:flex; gap:5px; flex-shrink:0;">
                                    <button type="button" class="btn-ghost btn-sm" data-mb-role="${m.user_id}" data-mb-next="${m.role === 'LEAD' ? 'MEMBER' : 'LEAD'}" title="${L('Cambia ruolo', 'Toggle role', 'Cambiar rol')}">
                                        ${m.role === 'LEAD' ? '↓ MEMBER' : '★ LEAD'}
                                    </button>
                                    <button type="button" class="btn-icon danger" data-mb-rm="${m.user_id}" data-mb-name="${esc(m.username)}" title="${L('Rimuovi', 'Remove', 'Quitar')}">✕</button>
                                </div>
                            ` : ''}
                        </div>
                    `).join('')}
            </div>
        `;

        if (footEl) {
            const amMember = members.some(m => m.user_id === myID);
            footEl.innerHTML = `
                ${amMember ? `<button type="button" class="btn-danger" id="org-mb-leave">${L('ESCI DALL\'ORG', 'LEAVE ORG', 'SALIR DE LA ORG')}</button>` : ''}
                <button type="button" class="btn-ghost" id="org-mb-done">${L('CHIUDI', 'CLOSE', 'CERRAR')}</button>
            `;
            document.getElementById('org-mb-done')?.addEventListener('click', closeModal);
            document.getElementById('org-mb-leave')?.addEventListener('click', async () => {
                if (!confirm(L(`Uscire dall'organizzazione "${org.name}"? Perderai l'accesso alle note condivise del team.`, `Leave "${org.name}"? You will lose access to its shared notes.`, `¿Salir de la organización "${org.name}"? Perderás el acceso a las notas compartidas del equipo.`))) return;
                try {
                    await apiFetch(`/api/orgs/${org.id}/members/${myID}`, { method: 'DELETE' });
                    toast(L('Sei uscito dall\'organizzazione', 'Left organization', 'Has salido de la organización'), 'warn');
                    closeModal();
                    await loadOrgs();
                } catch (err) {
                    toast(err.message, 'error');
                }
            });
        }

        if (canManage) {
            setupUserAutocomplete(
                document.getElementById('org-add-uname'),
                document.getElementById('org-ac-list'),
                document.getElementById('org-ac-clear'),
                availCandidates
            );
        }

        document.getElementById('org-add-mem-form')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const username = document.getElementById('org-add-uname').value.trim();
            const role = document.getElementById('org-add-role').value;
            if (!username) return;
            try {
                await apiFetch(`/api/orgs/${org.id}/members`, {
                    method: 'POST',
                    body: JSON.stringify({ username, role }),
                });
                toast(L(`Membro "${username}" aggiunto`, `Added member "${username}"`, `Miembro "${username}" añadido`), 'ok');
                await loadOrgs();
                await refreshMembersModalBody(org);
            } catch (err) {
                toast(err.message, 'error');
            }
        });

        bodyEl.querySelectorAll('[data-mb-role]').forEach(btn => {
            btn.addEventListener('click', async () => {
                try {
                    await apiFetch(`/api/orgs/${org.id}/members/${btn.dataset.mbRole}`, {
                        method: 'PUT',
                        body: JSON.stringify({ role: btn.dataset.mbNext }),
                    });
                    toast(L('Ruolo aggiornato', 'Role updated', 'Rol actualizado'), 'ok');
                    await loadOrgs();
                    await refreshMembersModalBody(org);
                } catch (err) {
                    toast(err.message, 'error');
                }
            });
        });

        bodyEl.querySelectorAll('[data-mb-rm]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const name = btn.dataset.mbName;
                if (!confirm(L(`Rimuovere "${name}" da "${org.name}"?`, `Remove "${name}" from "${org.name}"?`, `¿Quitar a "${name}" de "${org.name}"?`))) return;
                try {
                    await apiFetch(`/api/orgs/${org.id}/members/${btn.dataset.mbRm}`, { method: 'DELETE' });
                    toast(L(`"${name}" rimosso`, `Removed "${name}"`, `"${name}" retirado`), 'warn');
                    await loadOrgs();
                    await refreshMembersModalBody(org);
                } catch (err) {
                    toast(err.message, 'error');
                }
            });
        });
    } catch (err) {
        bodyEl.innerHTML = `<div class="error-msg">${esc(err.message)}</div>`;
    }
}
