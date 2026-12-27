import { apiFetch, esc, openModal, closeModal, toast } from './api.js';
import { L } from './i18n.js';

let cachedPrivacyInfo = null;

export async function fetchPrivacyInfo(force = false) {
    if (cachedPrivacyInfo && !force) return cachedPrivacyInfo;
    try {
        const res = await fetch('/api/auth/privacy', { cache: 'no-store' });
        if (res.ok) {
            cachedPrivacyInfo = await res.json();
            return cachedPrivacyInfo;
        }
    } catch {
        // Offline or unreachable — fall back to sensible defaults
    }
    return cachedPrivacyInfo || {
        privacy_url: '',
        controller: '',
        hosting: '',
        contact_email: '',
        backup_enabled: true,
        backup_retention_days: 14,
        session_ttl_days: 30,
        demo_enabled: false,
        demo_reset_hours: 24,
        registration_mode: 'closed',
    };
}

export async function openPrivacyModal(opts = {}) {
    const info = await fetchPrivacyInfo(true);

    // If operator configured an external Privacy Policy URL, open it directly unless modal was forced
    if (info.privacy_url && !opts.forceModal) {
        const win = window.open(info.privacy_url, '_blank', 'noopener,noreferrer');
        if (win) return;
    }

    const controller = info.controller || L(
        'Amministratore di questa istanza AVLedger',
        'Administrator of this AVLedger instance',
        'Administrador de esta instancia de AVLedger'
    );
    const hosting = info.hosting || L(
        'Server self-hosted gestito dal titolare di questa istanza',
        'Self-hosted server managed by the operator of this instance',
        'Servidor self-hosted gestionado por el titular de esta instancia'
    );
    const email = info.contact_email || '';
    const retentionDays = Number(info.backup_retention_days || 14);
    const sessionDays = Number(info.session_ttl_days || 30);
    const demoHours = Number(info.demo_reset_hours || 24);
    const cloudCount = Number(info.cloud_backup_retention_count || 14);
    const cloudDays = Number(info.cloud_backup_retention_days || 14);
    const cloudDaysIT = `${cloudDays} ${cloudDays === 1 ? 'giorno' : 'giorni'}`;
    const cloudDaysEN = `${cloudDays} ${cloudDays === 1 ? 'day' : 'days'}`;
    const cloudDaysES = `${cloudDays} ${cloudDays === 1 ? 'día' : 'días'}`;
    const cloudCountIT = cloudCount === 1 ? 'l\'ultimo <strong>1 backup</strong>' : `gli ultimi <strong>${cloudCount} backup</strong>`;
    const cloudCountEN = cloudCount === 1 ? 'the latest <strong>1 backup</strong>' : `the latest <strong>${cloudCount} backups</strong>`;
    const cloudCountES = cloudCount === 1 ? 'el último <strong>1 backup</strong>' : `los últimos <strong>${cloudCount} backups</strong>`;
    const cloudBackupItem = info.cloud_backup_enabled
        ? `<li>${info.cloud_backup_encrypted
            ? L(
                `Copie di sicurezza off-site (<strong>cifrate AES-256-GCM</strong> prima dell'upload su storage S3-compatibile) vengono ruotate automaticamente dopo ${cloudCountIT} (circa <strong>${cloudDaysIT}</strong>).`,
                `Off-site disaster-recovery backups (<strong>AES-256-GCM encrypted</strong> before upload to S3-compatible storage) rotate out automatically after ${cloudCountEN} (approx. <strong>${cloudDaysEN}</strong>).`,
                `Las copias de seguridad externas (<strong>cifradas con AES-256-GCM</strong> antes de subirlas a almacenamiento S3) rotan automáticamente tras ${cloudCountES} (aprox. <strong>${cloudDaysES}</strong>).`
            )
            : L(
                `Copie di sicurezza off-site su storage S3-compatibile vengono ruotate automaticamente dopo ${cloudCountIT} (circa <strong>${cloudDaysIT}</strong>).`,
                `Off-site disaster-recovery backups on S3-compatible storage rotate out automatically after ${cloudCountEN} (approx. <strong>${cloudDaysEN}</strong>).`,
                `Las copias de seguridad externas en almacenamiento S3 rotan automáticamente tras ${cloudCountES} (aprox. <strong>${cloudDaysES}</strong>).`
            )}</li>`
        : '';

    const extBanner = info.privacy_url ? `
        <div class="priv-ext-banner">
            <span>${L('Informativa estesa pubblicata dal titolare:', 'Extended Privacy Policy published by the operator:', 'Política de privacidad ampliada publicada por el titular:')}</span>
            <a href="${esc(info.privacy_url)}" target="_blank" rel="noopener noreferrer" class="btn-primary btn-sm">${L('APRI INFORMATIVA ↗', 'OPEN FULL POLICY ↗', 'ABRIR POLÍTICA ↗')}</a>
        </div>
    ` : '';

    const demoSection = info.demo_enabled ? `
        <div class="priv-sec priv-sec-warn">
            <div class="priv-sec-title">⚠ ${L('ACCOUNT DEMO PUBBLICO', 'PUBLIC DEMO SANDBOX', 'CUENTA DEMO PÚBLICA')}</div>
            <p>${L(
                `L'account <code>demo</code> è condiviso tra i visitatori a scopo dimostrativo${demoHours > 0 ? ` e viene ripristinato automaticamente ogni <strong>${demoHours} ore</strong>` : ''}. Non inserire dati personali, aziendali o di licenza reali nella sandbox demo. Le sessioni e gli IP degli altri visitatori sono nascosti automaticamente.`,
                `The <code>demo</code> account is shared among visitors for evaluation${demoHours > 0 ? ` and automatically resets every <strong>${demoHours} hours</strong>` : ''}. Do not enter real personal, employer, or licence details in the demo sandbox. Other visitors' sessions and IP addresses are automatically hidden.`,
                `La cuenta <code>demo</code> es compartida entre visitantes con fines de prueba${demoHours > 0 ? ` y se restablece automáticamente cada <strong>${demoHours} horas</strong>` : ''}. No introduzcas datos personales, de empresa o de licencia reales en la sandbox demo. Las sesiones y direcciones IP de otros visitantes se ocultan automáticamente.`
            )}</p>
        </div>
    ` : '';

    openModal(`
        <div class="modal-card priv-modal-card">
            <div class="modal-header">
                <div>
                    <div class="panel-label text-label" style="margin:0;">🔒 ${L('INFORMATIVA PRIVACY & DATI (GDPR)', 'PRIVACY & DATA NOTICE (GDPR)', 'AVISO DE PRIVACIDAD Y DATOS (RGPD)')}</div>
                    <div class="dim-small" style="margin-top:3px;">${L('Art. 13–20 Reg. (UE) 2016/679 · Zero tracker · Self-Hosted', 'Art. 13–20 Reg. (EU) 2016/679 · Zero trackers · Self-Hosted', 'Art. 13–20 Reg. (UE) 2016/679 · Sin rastreadores · Self-Hosted')}</div>
                </div>
            </div>
            <div class="modal-body priv-modal-body">
                ${extBanner}

                <div class="priv-sec">
                    <div class="priv-sec-title">1. ${L('TITOLARE DEL TRATTAMENTO & INFRASTRUTTURA', 'DATA CONTROLLER & INFRASTRUCTURE', 'RESPONSABLE DEL TRATAMIENTO E INFRAESTRUCTURA')}</div>
                    <div class="priv-kv-grid">
                        <div><span class="priv-k">${L('Titolare / Gestore', 'Controller / Operator', 'Responsable / Gestor')}:</span> <strong>${esc(controller)}</strong></div>
                        ${email ? `<div><span class="priv-k">${L('Contatto Privacy', 'Privacy Contact', 'Contacto Privacidad')}:</span> <a href="mailto:${esc(email)}?subject=AVLedger%20Privacy%20%2F%20GDPR" class="priv-mail-link">${esc(email)}</a></div>` : ''}
                        <div><span class="priv-k">${L('Hosting / Server', 'Hosting / Server', 'Alojamiento / Servidor')}:</span> ${esc(hosting)}</div>
                    </div>
                </div>

                <div class="priv-sec">
                    <div class="priv-sec-title">2. ${L('DATI TRATTATI & BASI GIURIDICHE', 'DATA PROCESSED & LEGAL BASIS', 'DATOS TRATADOS Y BASES LEGALES')}</div>
                    <ul class="priv-list">
                        <li><strong>${L('Esecuzione del servizio (Art. 6(1)(b) GDPR)', 'Service delivery (GDPR Art. 6(1)(b))', 'Ejecución del servicio (Art. 6(1)(b) RGPD)')}:</strong> ${L(
                            'username, password cifrata (bcrypt), profilo facoltativo (nome, licenza AML, compagnia), eventuali endpoint di notifica push configurati volontariamente (ntfy, Gotify, Telegram, Discord, Webhook) e dati operativi inseriti volontariamente (Logbook, Note & allegati, Certificati, Tooling, Roster, Organizzazioni).',
                            'username, bcrypt-hashed password, optional profile details (full name, AML licence, organization), optional push notification endpoints you voluntarily configure (ntfy, Gotify, Telegram, Discord, Webhook), and operational records you voluntarily enter (Logbook, Notes & attachments, Certs, Tooling, Roster, Organizations).'
                        , 'nombre de usuario, contraseña cifrada (bcrypt), perfil opcional (nombre, licencia AML, organización), endpoints opcionales de notificación push configurados voluntariamente (ntfy, Gotify, Telegram, Discord, Webhook) y registros operativos introducidos voluntariamente (Logbook, Notas y adjuntos, Certificados, Tooling, Roster, Organizaciones).')}</li>
                        <li><strong>${L('Sicurezza, sessioni & log di audit (Art. 6(1)(f) GDPR)', 'Security, sessions & audit logs (GDPR Art. 6(1)(f))', 'Seguridad, sesiones y registros de auditoría (Art. 6(1)(f) RGPD)')}:</strong> ${L(
                            'indirizzo IP, tipo di browser/dispositivo (User-Agent) e timestamp degli eventi di sicurezza (accessi, tentativi falliti, modifiche account/2FA) per proteggere l\'account da abusi (rate-limiting), prevenire intrusioni e consentirti di vedere e disconnettere da remoto i tuoi dispositivi in Impostazioni.',
                            'IP address, browser/device string (User-Agent), and security audit timestamps (sign-ins, failed attempts, account/2FA changes) strictly for rate-limiting, abuse prevention, security auditing, and letting you inspect and remotely sign out your devices in Settings.',
                            'dirección IP, navegador/dispositivo (User-Agent) y marcas de eventos de seguridad (accesos, intentos fallidos, cambios de cuenta/2FA) estrictamente para limitación de intentos, prevención de abusos, auditoría de seguridad y gestión remota de tus dispositivos en Ajustes.'
                        )}</li>
                        <li><strong>${L('Destinatari', 'Intended audience', 'Destinatarios')}:</strong> ${L(
                            'servizio rivolto a professionisti maggiorenni (18+) del settore aeronautico; non inserire dati particolari/sanitari (Art. 9 GDPR) o informazioni riservate di terzi senza autorizzazione.',
                            'intended for adult (18+) aviation professionals; do not store special-category/health data (GDPR Art. 9) or confidential third-party data without authorization.',
                            'dirigido a profesionales adultos (18+) del sector aeronáutico; no almacenes datos especiales/de salud (Art. 9 RGPD) ni información confidencial de terceros sin autorización.'
                        )}</li>
                    </ul>
                </div>

                <div class="priv-sec">
                    <div class="priv-sec-title">3. ${L('COOKIE & ZERO TRACCIAMENTO', 'COOKIES & ZERO TRACKING', 'COOKIES Y CERO RASTREO')}</div>
                    <p>${L(
                        'AVLedger utilizza <strong>un solo cookie strettamente tecnico</strong> (<code>avledger_session</code>, <code>HttpOnly</code>, <code>SameSite=Lax</code>) necessario per mantenere l\'accesso, più il <code>localStorage</code> del browser per salvare tema e stile interfaccia (ECAM / Modern / Glass), lingua e preferenze locali. <strong>Non utilizza cookie di profilazione, analytics di terze parti, pubblicità o CDN esterni</strong> (anche i font e il viewer PDF sono self-hosted).',
                        'AVLedger uses <strong>only one strictly necessary technical cookie</strong> (<code>avledger_session</code>, <code>HttpOnly</code>, <code>SameSite=Lax</code>) to keep you signed in, plus browser <code>localStorage</code> for UI theme & style (ECAM / Modern / Glass), language, and local preferences. <strong>Zero advertising, zero third-party analytics, zero external CDNs</strong> (PDF viewer and all assets are self-hosted).',
                        'AVLedger utiliza <strong>una única cookie estrictamente técnica</strong> (<code>avledger_session</code>, <code>HttpOnly</code>, <code>SameSite=Lax</code>) para mantener la sesión, más <code>localStorage</code> del navegador para tema y estilo de interfaz (ECAM / Modern / Glass), idioma y preferencias locales. <strong>Cero publicidad, cero analíticas de terceros y cero CDN externos</strong> (el visor PDF y los recursos son self-hosted).'
                    )}</p>
                </div>

                <div class="priv-sec">
                    <div class="priv-sec-title">4. ${L('CONSERVAZIONE DEI DATI & BACKUP', 'DATA RETENTION & BACKUPS', 'CONSERVACIÓN DE DATOS Y COPIAS')}</div>
                    <ul class="priv-list">
                        <li>${L(
                            `I dati del tuo account restano salvati finché l'account è attivo. Le sessioni scadute, i log di sicurezza/audit e i relativi IP (max <strong>${sessionDays} giorni</strong>) vengono ripuliti automaticamente.`,
                            `Your account data is kept while your account remains active. Expired sessions, security audit logs, and their IP metadata (max <strong>${sessionDays} days</strong>) are automatically purged.`,
                            `Los datos de tu cuenta se conservan mientras esté activa. Las sesiones caducadas, los registros de auditoría de seguridad y sus IP (máx. <strong>${sessionDays} días</strong>) se eliminan automáticamente.`
                        )}</li>
                        <li>${info.backup_enabled
                            ? L(
                                `Quando elimini il tuo account, tutti i record dal database e i file allegati su disco vengono rimossi immediatamente; eventuali copie residue nei backup automatici SQLite vengono sovrascritte entro <strong>${retentionDays} giorni</strong>.`,
                                `When you delete your account, all database records and disk attachments are erased immediately; any residual copies inside automatic SQLite backups rotate out within <strong>${retentionDays} days</strong>.`,
                                `Al eliminar tu cuenta, todos los registros de la base de datos y los archivos adjuntos se borran al instante; las copias residuales en respaldos automáticos SQLite se sobrescriben en un máximo de <strong>${retentionDays} días</strong>.`
                            )
                            : L(
                                'Quando elimini il tuo account, tutti i record dal database e i file allegati su disco vengono rimossi immediatamente.',
                                'When you delete your account, all database records and disk attachments are erased immediately.',
                                'Al eliminar tu cuenta, todos los registros de la base de datos y los adjuntos en disco se borran inmediatamente.'
                            )}</li>
                        ${cloudBackupItem}
                    </ul>
                </div>

                <div class="priv-sec">
                    <div class="priv-sec-title">5. ${L('I TUOI DIRITTI GDPR (ART. 15–20)', 'YOUR GDPR RIGHTS (ART. 15–20)', 'TUS DERECHOS RGPD (ART. 15–20)')}</div>
                    <p>${L(
                        'Puoi esercitare in autonomia i tuoi diritti direttamente da <strong>Impostazioni</strong>: consultare/modificare il profilo (Art. 15–16), scaricare l\'intero archivio portabile in <code>.ZIP</code> / <code>.JSON</code> / <code>.CSV</code> (Art. 20), disconnettere sessioni remote ed <strong>eliminare definitivamente il tuo account</strong> (Art. 17). Hai inoltre diritto di proporre reclamo all\'Autorità Garante per la protezione dei dati personali del tuo Paese.',
                        'You can exercise your rights directly from <strong>Settings</strong> at any time: access/edit your profile (Art. 15–16), export your entire portable archive as <code>.ZIP</code> / <code>.JSON</code> / <code>.CSV</code> (Art. 20), revoke remote sessions, and <strong>permanently delete your account</strong> (Art. 17). You also have the right to lodge a complaint with your local EU Data Protection Authority.',
                        'Puedes ejercer tus derechos directamente desde <strong>Ajustes</strong> en cualquier momento: consultar/editar tu perfil (Art. 15–16), exportar tu archivo portable completo en <code>.ZIP</code> / <code>.JSON</code> / <code>.CSV</code> (Art. 20), revocar sesiones remotas y <strong>eliminar permanentemente tu cuenta</strong> (Art. 17). También tienes derecho a reclamar ante tu Autoridad de Protección de Datos.'
                    )}</p>
                </div>

                ${demoSection}
            </div>
            <div class="modal-footer">
                <button type="button" class="btn-primary btn-sm" id="priv-modal-ok">${L('HO CAPITO', 'GOT IT', 'ENTENDIDO')}</button>
            </div>
        </div>
    `);

    document.getElementById('priv-modal-ok')?.addEventListener('click', closeModal);
}

export function openDeleteAccountModal(user, onDeleted) {
    const uname = String(user?.username || '');
    openModal(`
        <div class="modal-card" style="max-width:500px;">
            <div class="modal-header">
                <span class="panel-label text-crit" style="margin:0;">⚠ ${L('ELIMINA DEFINITIVAMENTE ACCOUNT', 'PERMANENTLY DELETE ACCOUNT', 'ELIMINAR CUENTA PERMANENTEMENTE')}</span>
            </div>
            <form id="del-acc-form">
                <div class="modal-body">
                    <div class="mig-replace-warn" style="margin-top:0; margin-bottom:12px;">
                        ${L(
                            'Questa operazione è <strong>irreversibile</strong>. Verranno eliminati immediatamente il tuo profilo, tutte le task del Logbook, Flotta, Assessors, Note & allegati (foto/PDF), Certificati, Tooling, Roster e sessioni attive.',
                            'This action is <strong>irreversible</strong>. Your profile, all Logbook entries, Fleet, Assessors, Notes & attachments (photos/PDFs), Certs, Tooling, Roster, and active sessions will be permanently erased immediately.',
                            'Esta acción es <strong>irreversible</strong>. Se eliminarán de inmediato tu perfil, todas las tareas del Logbook, Flota, Assessors, Notas y adjuntos (fotos/PDF), Certificados, Tooling, Roster y sesiones activas.'
                        )}
                    </div>
                    <div class="dim-small" style="margin-bottom:12px; line-height:1.45;">
                        💡 ${L(
                            'Consiglio: prima di procedere, puoi scaricare una copia completa dei tuoi dati dal pannello <strong>Portabilità Dati (.ZIP)</strong> in Impostazioni.',
                            'Tip: before deleting, you can download a complete backup of your data from <strong>Data Portability (.ZIP)</strong> in Settings.',
                            'Consejo: antes de eliminar, puedes descargar una copia completa de tus datos desde <strong>Portabilidad de Datos (.ZIP)</strong> en Ajustes.'
                        )}
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="del-acc-confirm-user">
                            ${L(`DIGITA IL TUO USERNAME (${esc(uname)}) PER CONFERMARE`, `TYPE YOUR USERNAME (${esc(uname)}) TO CONFIRM`, `ESCRIBE TU USUARIO (${esc(uname)}) PARA CONFIRMAR`)}
                        </label>
                        <input type="text" id="del-acc-confirm-user" class="field-input" autocomplete="off" spellcheck="false" required placeholder="${esc(uname)}">
                    </div>
                    <div class="field-group">
                        <label class="field-label" for="del-acc-password">${L('PASSWORD ATTUALE', 'CURRENT PASSWORD', 'CONTRASEÑA ACTUAL')}</label>
                        <input type="password" id="del-acc-password" class="field-input" autocomplete="current-password" required placeholder="••••••••">
                    </div>
                    <div id="del-acc-error" class="error-msg"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-ghost" id="del-acc-cancel">${L('ANNULLA', 'CANCEL', 'CANCELAR')}</button>
                    <button type="submit" class="btn-danger" id="del-acc-submit">${L('ELIMINA ACCOUNT E DATI', 'DELETE ACCOUNT & DATA', 'ELIMINAR CUENTA Y DATOS')}</button>
                </div>
            </form>
        </div>
    `);

    document.getElementById('del-acc-cancel')?.addEventListener('click', closeModal);

    const form = document.getElementById('del-acc-form');
    const errEl = document.getElementById('del-acc-error');
    const subBtn = document.getElementById('del-acc-submit');
    form?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (errEl) errEl.textContent = '';

        const confirmUser = (document.getElementById('del-acc-confirm-user')?.value || '').trim();
        const password = document.getElementById('del-acc-password')?.value || '';
        if (confirmUser.toLowerCase() !== uname.toLowerCase()) {
            if (errEl) {
                errEl.textContent = L(
                    'Lo username inserito non corrisponde al tuo account.',
                    'Entered username does not match your account.',
                    'El nombre de usuario introducido no coincide con tu cuenta.'
                );
            }
            return;
        }
        if (subBtn) subBtn.disabled = true;
        try {
            await apiFetch('/api/auth/delete-account', {
                method: 'POST',
                body: JSON.stringify({
                    password,
                    confirm_username: confirmUser,
                }),
            });
            closeModal();
            toast(L(
                'Account e dati eliminati definitivamente',
                'Account and data permanently deleted',
                'Cuenta y datos eliminados permanentemente'
            ), 'ok');
            if (typeof onDeleted === 'function') onDeleted();
        } catch (err) {
            if (errEl) errEl.textContent = err.message || L('Errore eliminazione account', 'Failed to delete account', 'Error al eliminar la cuenta');
            if (subBtn) subBtn.disabled = false;
        }
    });

    setTimeout(() => document.getElementById('del-acc-confirm-user')?.focus(), 20);
}
