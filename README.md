<div align="center">

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/AVLedger-wordmark-dark-720.png" />
  <source media="(prefers-color-scheme: light)" srcset="assets/AVLedger-wordmark-light-720.png" />
  <img src="assets/AVLedger-wordmark-dark-720.png" alt="AVLedger" height="56" />
</picture>

<br /><br />

**Free & Open Source (FOSS) Self-Hosted Operations Hub for Aircraft Maintenance Engineers (EASA Part-66)**

*ECAM · Modern · Liquid Glass UI (Dark & Light) · Zero SaaS lock-in · Offline-first Mobile PWA · Single static Go binary · Pure-Go PDF engine*

<p>
  <a href="https://github.com/Penaz89/AVLedger/releases"><img src="https://img.shields.io/github/v/release/Penaz89/AVLedger?style=flat-square&color=0B2545&label=Release" alt="Latest Release" /></a>
  <a href="https://github.com/Penaz89/AVLedger/actions/workflows/ci-docker.yml"><img src="https://github.com/Penaz89/AVLedger/actions/workflows/ci-docker.yml/badge.svg" alt="CI &amp; Docker" /></a>
  <img src="https://img.shields.io/badge/Go-1.25+-00ADD8?style=flat-square&logo=go&logoColor=white" alt="Go 1.25+" />
  <img src="https://img.shields.io/badge/SQLite-WAL%20Mode-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite WAL" />
  <img src="https://img.shields.io/badge/i18n-EN%20%7C%20IT%20%7C%20ES-FFA51F?style=flat-square" alt="EN | IT | ES" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-38D94A?style=flat-square" alt="AGPL-3.0" /></a>
</p>

<p>
  <a href="https://avledger.app"><strong>Live Demo</strong></a> ·
  <a href="#screenshots"><strong>Screenshots</strong></a> ·
  <a href="#quick-start"><strong>Quick Start</strong></a> ·
  <a href="DEPLOY_GUIDE.md"><strong>Deploy Guide</strong></a> ·
  <a href="https://github.com/Penaz89/AVLedger/issues"><strong>Issues &amp; Ideas</strong></a>
</p>

<br />

<img src="docs/screenshots/AVL_Hub.webp" alt="AVLedger Operations Hub — ECAM Dark UI" width="84%" />

</div>

---

> [!TIP]
> **Try AVLedger in 10 seconds:** Visit **[avledger.app](https://avledger.app)** and sign in with **`demo`** / **`demo`** *(isolated sandbox, automatically reset periodically)*.

## Why AVLedger?

**AVLedger** (`AVL`) was born out of real day-to-day needs as an **Aircraft Maintenance Engineer**, built with one clear goal: **complete independence from proprietary SaaS platforms**. No subscriptions, no third-party cloud lock-in, no tracking — your logbook, roster, certifications, calibrated tooling, and technical notes stay 100% under your control in a single portable SQLite database.

| | Feature | What You Get |
| :--- | :--- | :--- |
| 🔒 | **Zero SaaS Lock-In, S3 Cloud Backup & 1-Click Migration** | Self-hosted SQLite (WAL mode), automated `VACUUM INTO` hot snapshots, **1-click Full Instance `.ZIP` Backup & Restore** (DB + all PDF/photo attachments), optional **pure-Go S3 Cloud Backup** (Cloudflare R2, Backblaze B2, **Garage**, MinIO, Hetzner/AWS S3 with scheduled uploads, retention pruning, **optional client-side AES-256-GCM encryption**, and 1-click cloud restore right from the Admin Console), plus **full per-user `.ZIP` Migration Bundles** in Settings. |
| 🔔 | **Self-Hosted Push Notifications (`ntfy` / `Gotify` / `Telegram` / `Discord` / `Webhook`)** | 100% pure-Go push engine with **zero third-party SaaS brokers**: each user can enable automatic deduplicated **Deadline Alerts** in Settings (Certs & AML `30/14/7/1d/expired`, personal & org Tooling calibrations, EASA `6/24M` recency `< 6` months) with built-in anti-SSRF protection, while Admins get **Real-Time Push Alerts** for `CRIT` security/backup events, pending user approvals, and S3 uploads (supporting both HTTPS and local Docker/LAN `http://` endpoints). |
| 📱 | **Built for the Ramp (Offline PWA & 6 Themes across 3 UI Styles)** | Installable iOS/Android PWA with adaptive 5-tab thumb bar, live UTC/Zulu clock, horizontal tab scroll hints (`‹ ›` fades & active-tab centering), and **6 selectable themes across 3 pure-CSS UI styles** in Settings (**ECAM Dark / Light** cockpit style, **Modern Dark / Light** sleek rounded EFB style, and **Glass Dark / Light** translucent Liquid Glass style for macOS/iOS with GPU-accelerated blur & ambient mesh) — plus a 1-tap **☀️/🌙** Light ↔ Dark toggle within your chosen style. **Utilities** & **MEL/DD** work 100% offline; operational modules stay readable from cache with Network-First asset updates. |
| 🧩 | **Two-Tier Modular Hub (Admin & User Toggles)** | Tailor AVLedger to your exact workflow without losing a single record: **Admins** control which of the 8 modules are enabled instance-wide (enforced in both UI and server APIs), while each **User** can hide or show any allowed module in **Settings → Active Modules** — synced across desktop & mobile, dynamically adapting the sidebar, Hub, mobile bottom bar, and `Ctrl+K` Global Search. |
| 📥 | **AMOS & Universal CSV Import** | Native 2-step dry-run importer tailored for **Swiss-AS AMOS Experience Reports** (auto-skipping banners/footers, parsing `HH:MM`, sub-ATA, `AC`/`AC Type`) plus custom column mapping. |
| 📄 | **Pure-Go Vector PDFs & In-App Viewer** | Built-in PDF 1.4 generator for **Part-66 Maintenance Experience Record** (A4 Landscape, standard 11-col or 10-col personal layout, backed by a live **Export Quality Check** for missing `Verified By`, `Work Order`, `ATA`, `0h` duration & footer fields), **3 self-declared Personal Experience Cover Sheets** (standalone or prepended as Page 1 in `EN`/`IT`/`ES`), and **trilingual Monthly Roster Timesheets**, paired with an embedded self-hosted **PDF.js multi-page lightbox** (native pinch-to-zoom, double-tap, 90° schematic rotation, 1-tap download) so PDFs never kick you out of the PWA. |
| 👥 | **Multi-Airline Organizations** | Guild-style teams for engineers across multiple airlines/stations to collaborate on shared **Notes & Ref** boards and **Tooling** cribs while keeping personal items private. |
| 🔎 | **Smart Multi-Word Global Search (`Ctrl+K`)** | Instant **multi-word AND** command palette across Logbook, Notes & Ref, Tooling, Certs (including **attachment filenames** across all three), Roster, ATA 100 chapters, and Utilities — supports cross-field queries (e.g. `A320 torque`), `"quoted exact phrases"`, smart `ATA XX` chapter matching, and automatic multi-term highlighting when opening matched notes. |
| 🌐 | **Trilingual (`EN` / `IT` / `ES`)** | 1-tap 3-flag switcher across every module, command palette, default Roster shift types, built-in Markdown guide, and Roster PDFs. |
| 🛡️ | **Hardened Security, 2FA, Live Audit & Zero-CDN GDPR** | Multi-arch (`amd64`/`arm64`) Alpine image (`10001:10001`, `read_only` rootfs, `cap_drop: [ALL]`), **strict CSP (`script-src 'self'`)**, `Permissions-Policy`, `COOP`, conditional HSTS, **100% zero external CDNs** (self-hosted Inter & JetBrains Mono fonts + PDF.js), **optional pure-Go 2FA (TOTP Authenticator + SVG QR + 8 recovery codes)**, **Active Sessions & Remote Logout**, **Live Security & Audit Console (SSE)** with automatic 30-day GDPR retention, **4-mode self-registration** with GDPR consent, built-in trilingual **Privacy & Data Notice**, and **self-service Account Deletion** (Art. 17). |

---

## Screenshots

### Mobile-First PWA (Nightshift &amp; Split-Cockpit Dayshift)

Designed primarily for **one-handed smartphone use on the ramp** — switch between **Nightshift ECAM** and high-contrast **Split-Cockpit Dayshift** in one tap.

| Operations Hub | Part-66 Summary | Notes &amp; Attachments | Split-Cockpit Dayshift | Quick Drawer &amp; UTC |
| :---: | :---: | :---: | :---: | :---: |
| <img src="docs/screenshots/AVL_Hub_Mobile.webp" alt="AVLedger Mobile Hub" width="175" /> | <img src="docs/screenshots/AVL_Logbook_Mobile.webp" alt="AVLedger Mobile Part-66 Summary" width="175" /> | <img src="docs/screenshots/AVL_Notes_Mobile.webp" alt="AVLedger Mobile Notes &amp; Attachments" width="175" /> | <img src="docs/screenshots/AVL_Dayshift_Mobile.webp" alt="AVLedger Mobile Split-Cockpit Dayshift" width="175" /> | <img src="docs/screenshots/AVL_Drawer_Mobile.webp" alt="AVLedger Mobile Quick Drawer" width="175" /> |

### Desktop Modules

| Part-66 Logbook &amp; Telemetry | Part-66 Summary &amp; PDF Cover Sheets |
| :---: | :---: |
| <img src="docs/screenshots/AVL_Logbook.webp" alt="AVLedger Logbook Desktop" width="100%" /> | <img src="docs/screenshots/AVL_Summary.webp" alt="AVLedger Part-66 Summary Desktop" width="100%" /> |

| Notes, Attachments &amp; Inter-Note Links | Certs &amp; EASA 6/24M Recency Monitor |
| :---: | :---: |
| <img src="docs/screenshots/AVL_Notes.webp" alt="AVLedger Notes &amp; Ref Desktop" width="100%" /> | <img src="docs/screenshots/AVL_Certs.webp" alt="AVLedger Certs &amp; Currency Desktop" width="100%" /> |

<div align="center">
  <img src="docs/screenshots/AVL_Roster.webp" alt="AVLedger Roster Desktop" width="74%" />
  <br />
  <sub><strong>Multi-Shift Roster &amp; Earnings</strong> — Supershift-style calendar, overtime stacking, daily/weekly/monthly earnings, monthly PDF timesheet &amp; <code>.ics</code> export</sub>
</div>

---

## Modules

| Code | Module | Route | Purpose |
| :--- | :--- | :--- | :--- |
| **`HUB`** | **Operations Overview** | `/` | Live KPIs, Today/Tomorrow shift strip, **customizable modular launcher** (`⚙ Modules`), **Global Search (`Ctrl+K`)**, ECAM cert/tooling expiry alert banners, and recent logbook feed |
| **`MOD-01`** | **LOGBOOK** | `/logbook` | Paginated Maintenance Experience Record (`Mech`, `A`, `B1`, `B2`, `C`) with **Export Quality Check**, **Part-66 Experience Summary & Personal PDF Cover Sheets**, pure-Go Logbook PDF export, **AMOS / CSV Import Wizard**, ATA 100 Ref, Fleet & Assessors |
| **`MOD-02`** | **UTILITIES** | `/tools` | Offline-first AME toolbox: Torque & Crowfoot (`+ Drag`), Refuel Uplift & converters, N₂ tire comp (`UNLOADED ↔ LOADED ±4%`), Hardware/Sheet Metal/Lockwire (`AN/NAS`, `BA/SB`, `MS20995C`), Avionics (`AWG`, Ohm, `400Hz 3Φ`, **ARINC 429 Decoder**, `VSWR`), **Persistent Ramp Multi-Timers & Leak Rate**, **2-Part Sealant Mix**, and **Air Data / ATA Zones / NATO & Acronyms** |
| **`MOD-03`** | **MEL & DD** | `/mel` | MEL rectification expiry calculator (Cat A/B/C/D) & Deferred Defects expiry calculator (60-day standard / custom) with dual UTC/Local clocks |
| **`MOD-04`** | **NOTES & REF** | `/notes` | Personal & organization-shared **Markdown** notes (interactive checklists, tables, **photo & PDF attachments**, **inter-note hyperlinks & backlinks**, **in-note search & filter**, built-in **`?` cheatsheet** & trilingual starter guide), AMM/FIM/IPC refs, P/Ns, and Logbook drafts |
| **`MOD-05`** | **CERTS & CURRENCY** | `/certs` | Part-66 AML & recurrent training tracker (HF, EWIS, FTS, badges) with **inline PDF & photo attachments** + live EASA **6-in-24 month recency** from Logbook |
| **`MOD-06`** | **TOOLING** | `/tooling` | Personal & organization-shared calibrated tools inventory (torque wrenches, gauges, multimeters) with **calibration certificate PDF/photo attachments**, `DO NOT USE` expiry alerts & 1-click Work Order copy |
| **`MOD-07`** | **ROSTER** | `/roster` | Multi-shift Supershift-style calendar (e.g. `Day + Overtime` same day), localized default shift types (`IT`/`EN`/`ES`), auto-calculated hours, `5-5`/`7-7` presets, hourly rates & earnings, **trilingual monthly PDF timesheet**, **live WebCal `.ics` calendar sync** & static `.ics` export |
| **`MOD-08`** | **ORG / TEAM** | `/orgs` | Multi-airline guild organizations with Moderators & Leads, invite codes + live searchable username autocomplete onboarding, and shared **Notes & Ref** + **Tooling** spaces |
| **`SYS`** | **ADMIN CONSOLE** | `/admin` | *Admin-only* control panel for Users, Approvals & Registration Invites, **Instance Modules policy**, Demo reset, **Full Instance `.ZIP` & S3 Cloud Backup/Restore (AES-256)**, Organizations, and **Live Security & Audit Console (SSE) + Real-Time Push Alerts** |

<details>
<summary><strong>Explore detailed capabilities of every module</strong></summary>

### `MOD-01` · LOGBOOK
- Full CRUD (Create, Edit, Duplicate, Delete) with smart defaults from your profile and live ECAM telemetry gauges.
- **Integrated Sub-Tabs**:
  - **Task Register**: Search, date range, category (`Mech`, `A`, `B1.1`, `B2`, `C`...), job type, ATA, and **`⚠ INCOMPLETE` Export Quality Check** filters (drilling down by missing `Verified By`, `Work Order`, `ATA`, or `0h` duration), client-side **pagination (`25 / 50 / 100 / All` with persisted page size & page jump)**, multi-select bulk PDF export & bulk delete (separate current-page checkbox vs 1-tap select-all across all filtered tasks on desktop & mobile), desktop table + mobile cards.
  - **Part-66 Summary**: Dedicated analytics view filterable by **Aircraft/Engine**, **Category**, and **Period** (with 1-tap *All Time*, *Last 24 Months `6/24M`*, *Last 12 Months*, and *This Year* presets), showing a live **Export Quality Check readiness banner** (reacting to personal mode and jumping straight to incomplete tasks in the Register), live KPIs & EASA `6-in-24M` recency status, Line/Base/Category/Task Type/Privilege breakdowns, a **monthly activity bar chart**, clickable fleet & assessors tables, and a **visual 48-chapter ATA 100 coverage grid** (click any covered chapter to jump straight to those filtered tasks).
  - **ATA 100 Quick Ref**: Complete ATA 05–80 directory with live logbook coverage highlighting and 1-click filtering.
  - **Aircraft Fleet**: Save your aircraft & engine combinations (e.g., `Airbus A320-200 (CFM56-5B)`) for instant dropdown selection — fleet engine updates automatically propagate to existing entries and enrich PDF/CSV exports.
  - **Assessors**: Save certifying staff & auth numbers for the `VERIFIED BY` dropdown.
- **Export Quality Check**: Built directly into the **Export PDF** modal, **Part-66 Summary**, and **Task Register** — audits every task in the selected export scope (`All`, `Filtered`, or `Selected`) plus footer `NAME`/`LICENCE` for missing `Verified By`, `Work Order`, `ATA`, or `0h` duration. Automatically treats `Verified By` as optional when *Personal Log* mode (`Exclude STAMP / SIGNATURE`) is checked, remains strictly non-blocking, and lets you fix incomplete entries inline (`✎`) returning right back to the PDF modal or filter them in the Register in 1 click.
- **Logbook PDF & Personal Cover Sheets** (`internal/pdf`): 100% pure-Go vector PDF generator producing A4 Landscape **Maintenance Experience Record** sheets (standard 11-column EASA layout or optional **10-column personal layout** omitting `STAMP / SIGNATURE` to give extra width to `TASK DETAIL`, Aircraft/Engine & `VERIFIED BY`, 2-line Aircraft + Engine formatting, 10-row zebra layout, automatic pagination `AVLedger - Page X of Y`, profile Name/Licence footer) plus **3 self-declared personal Experience Summary Cover Sheets** (*General Summary*, *24-Month Continuity `6-in-24M`* with vector monthly bar chart, and *Aircraft Type & ATA Breakdown* with all 8 Task Types) in `EN`/`IT`/`ES` — exportable standalone or automatically prepended as **Page 1** of your Logbook PDF (explicitly framed as self-declared personal attachments, never replacing official MRO/Authority forms).
- **AMOS Experience Report & CSV Import Wizard (`AMOS / CSV ↑`)**:
  - **Live Dry-Run Preview (`/api/logbook/import/preview`)**: Auto-detects **Swiss-AS AMOS Experience Reports** (skipping report preambles, summary headers, multi-page repeated headers, and `produced by,AMOS,www.swiss-as.com` footers), AVLedger CSVs, and generic Excel CSVs (`,`, `;`, `TAB`, UTF-8 / Windows-1252).
  - **AMOS-Ready Normalization**: Converts `HH:MM` durations (e.g. `01:30` → `1.5h`), parses `DD.MM.YYYY` / `DD.Mon.YYYY` / `08DEC2026` dates, cleans multi-line descriptions, preserves sub-ATA chapters (`29-16`, `73-11`), and maps `AC` / `AC Type` / `WO / Task-No.` / `Scope` / `Skill`.
  - **Defaults, Overrides & Deduplication**: Fill empty `Category`, `Job Type`, `Privilege`, `Station`, or `Verified By` with persisted defaults, optionally replace generic `AC Type` codes, prepend an optional prefix to 3-letter AMOS `AC` codes, filter out `FOR TRAINING PURPOSE` rows, customize column mapping for any MRO export, skip duplicates atomically, and auto-sync Fleet & Assessors lists.
- **CSV Export (`CSV ↓`)**: UTF-8 BOM Excel-compatible export of all or filtered tasks.

### `MOD-02` · UTILITIES
- **Torque & Crowfoot**: Live schematic + exact formula $T_W = \frac{(T_A + T_{\text{drag}}) \cdot L}{L + E \cdot \cos(\theta)}$ with optional **+ Drag / Run-on torque** for self-locking nuts, multi-unit converter (`N·m`, `daN·m`, `lbf·in`, `lbf·ft`, `kgf·m`), and AMM Min–Max range midpoint converter (with drag support).
- **Aviation Converters & Refuel Uplift Check**: Pressure (`PSI`, `bar`, `kPa`, `hPa`, `inHg`), Fuel Mass ↔ Volume (`kg`, `lb`, `L`, `US Gal`, `Imp Gal` with Jet A-1 density selector), **Turnaround Refuel Uplift & Discrepancy Check** (`FOB Before + Uplift × Ticket Density` vs `FQIS Indicated` with ECAM `%` alerts), Temperature & ISA Deviation, and `mm ↔ in` with AN/NAS/Rivet dash fraction table.
- **Tires / N₂**: Ideal gas law pressure-temperature compensation on absolute pressure (`PSI` ↔ `bar` auto-converting), **`UNLOADED → LOADED (+4%)` / `LOADED → UNLOADED (−4%)`** toggle, `0% / +5%` cold service band, and `−10%` underinflation alert threshold.
- **Hardware, Sheet Metal & Lockwire**: Nearest drill finder (`#1–#60`, `A–Z`, fractions, `mm`), searchable `AN3–AN12` bolt/socket/clearance drill/torque table (`AC 43.13-1B`), Solid Rivet / `Hi-Lok` grip length calculator, **Sheet Metal Bend Allowance (`BA`), Setback (`SB`) & Bend Deduction (`BD`)** + **Rivet Patch Layout** (`2D` edge distance, `4D–6D` pitch & `75%` transverse), and **`MS20995C` Safety Wire / Lockwire** quick reference.
- **Avionics / Electrical (B2 Bench)**: `AWG 24–00` wire gauge & voltage drop calculator (`28V DC` / `115V AC` per `AS50881` bundle ratings), DC / 1Φ Ohm's Law & Power solver, **`PIDG` / `M39029`** contact/extraction/crimp reference, **ARINC 429 32-Bit Word Decoder** (visual bit strip, Odd Parity check, `SSM` BNR/BCD, 19-bit Data, `SDI`, bus bit-reversed/direct octal Label lookup across 45 standard labels), **3-Phase `115/200V 400Hz` AC Power** (`kVA / kW / kVAR`), and **RF / Coax `VSWR ↔ Return Loss dB`** calculator.
- **Ramp Multi-Timers & Pressure Decay (`TIMERS & LEAK`)**: Persistent `localStorage` parallel ramp timers with optional Web Audio beep, 1-tap aviation presets (**`ENG RUN (5m)`**, 2-phase **`Oil Check (5→30m)`** wait-to-open window, `Fuel Settle (15m)`, `Leak Check (10m)`, `Sealant B-1/2 (30m)`, `Brake/Tire Cool (20m)`) & custom timers, paired with a **Pressure Decay / Leak Rate** calculator (`PSI`, `bar`, `hPa`, `inHg`, and Pitot-Static `ft/min`) with optional AMM pass/fail limit check.
- **2-Part Sealant / Epoxy Mixing (`SEALANT / MIX`)**: Weight-ratio mixing calculator (`g` / `oz`) with aviation presets (`100:10`, `100:12`, `100:15`, `100:18`, `5:1`, `2:1`, `1:1`), **Target Total** or **Base Already Poured** modes, cumulative digital-scale readout (`0 → A → A+B`), `±5%` Part B tolerance band, **Class A/B/C** sealant guide, and 1-tap work-life timers.
- **Air Data & Ramp Pocket Reference (`AIR DATA & REF`)**: Live `hPa ↔ inHg ↔ mmHg` (`STD 1013.25`), `ft ↔ m ↔ FL`, `kt ↔ km/h ↔ Mach` with `SAT/OAT` speed-of-sound calculation, **ATA 100 Major Zones (`100–800`)**, **ICAO / NATO Phonetic Alphabet**, and a searchable **55-entry AMM / TSM / MEL / Avionics acronyms glossary**.

### `MOD-03` · MEL & DD
- **Dual Clocks**: Live **UTC / ZULU** and **Local Time** readouts always visible at the top.
- **MEL Calculator**: EASA ORO.MLR.105 calendar rectification calculator (`Cat A Custom / B 3d / C 10d / D 120d`) with live countdown and 1-click copy.
- **DD Calculator**: Instant **60-day standard Deferred Defect** expiry date from today (UTC) + **Custom days** mode for non-standard intervals, with 1-click copy.

### `MOD-04` · NOTES & REF
- **Personal & Team-Shared Spaces**: Choose at creation (or edit) whether a note is **`🔒 Personal`** or **`👥 Shared`** with any of your organizations, with quick space filter pills (`ALL`, `PERSONAL`, per-org tabs) and author attribution on shared cards.
- **Full XSS-Safe Markdown, Interactive Checklists, Inter-Note Links & Backlinks, Built-In Guide & In-Note Find/Filter**: Pure-JS Markdown rendering (headings, bold/italic, inline/fenced code, caution blockquotes, responsive tables, safe external links, **clickable `- [ ]` / `- [x]` checklists** that auto-save directly from cards or the expanded read modal, and **inter-note hyperlinks** via `[Label](note:ID)`, `[[Note Title]]`, or `[[REF/P/N]]` with a toolbar **`🔗` note picker**, `← Back` navigation stack, and automatic **`Linked From` backlinks**), complete with a quick formatting toolbar, collapsible trilingual **`?` Markdown cheatsheet**, live Write/Preview toggle, an **in-note search & filter bar** (`Ctrl+F` / magnifying glass icon) with match highlighting, `↑`/`↓` jump navigation, and **`FILTER`** mode to isolate matching table rows, list items, or paragraphs — plus a **starter Markdown guide note** automatically created for new users (dynamically localized in `IT`/`EN`/`ES` while untouched, and freely editable or deletable).
- **Photo & PDF Attachments**: Attach wiring diagrams, maintenance photos, or AMM/SB PDF extracts directly to any personal or shared note (up to `10 MB/file`, configurable via `MAX_ATTACHMENT_MB`). Features drag & drop, **`Ctrl+V` clipboard screenshot paste**, mobile camera capture, smart client-side photo optimization (preserves original sharpness on technical labels while shrinking large phone photos), full-screen **photo lightbox & in-app multi-page PDF.js viewer** (smooth scroll, native 2-finger pinch-to-zoom, double-tap & `Ctrl+Wheel` zoom synced with `−`/`FIT`/`+`, 1-finger pan, 90° rotation for landscape schematics, instant download without leaving the PWA), **attachment filename search** across Notes, `Ctrl+K` Global Search & `🔗` note link picker, direct 1-tap download buttons in both view and edit modals, clickable `📎 N` card counters, automatic disk cleanup on note/org/user deletion, and upload protection on the public `demo` account.
- Categorized cards (`NOTE`, `REF`, `P/N`, `DRAFT`), star pinning (`★`), 1-click copy for AMM/IPC/P/N codes, role-aware edit/pin/delete controls (Author, Org `LEAD`, or Admin), and **`→ LOGBOOK`** button (auto-stripping Markdown into clean plain text) to turn any shift note or draft directly into a pre-filled Logbook entry.

### `MOD-05` · CERTS & CURRENCY
- 1-click AME presets (`Part-66 AML`, `Company Auth`, `Human Factors`, `EWIS`, `FTS`, `Continuation`, `Airport Badge`, `Run-Up / Towing`), custom warning thresholds, quick renewal (`+1 / +2 / +5 years`), and a **24-month ECAM recency timeline** automatically computed from your Logbook entries (overall & per aircraft type).
- **PDF & Photo Certificate Portfolio**: Attach AML scans, EWIS/HF/FTS training certificates, Company Auth sheets, or airport badge photos directly to each entry (drag & drop, mobile camera, `Ctrl+V` screenshot paste, auto photo optimization, max `10 MB/file`). Open any attached PDF or photo in **1 tap** straight from the card using the in-app PDF.js / photo lightbox, search by attachment filename via `Ctrl+K`, and carry every file inside `.ZIP` migration bundles.
- **Automatic Push Deadline Alerts**: Optionally receive deduplicated mobile push digests via **ntfy**, **Gotify**, **Telegram**, **Discord**, or **Generic Webhook** (configured in **Settings → Push Deadline Alerts**) at `30 / 14 / 7 / 1` days before expiry, on expiration, and monthly whenever EASA `6/24M` recency drops below 6 active months.

### `MOD-06` · TOOLING
- **Personal & Team-Shared Cribs**: Choose at creation (or edit) whether a tool is **`🔒 Personal`** or **`👥 Shared`** with any of your organizations, with space filter pills, live Hub calibration alerts across shared tools, and role-aware edit/recalibrate/delete controls (Author, Org `LEAD`, or Admin).
- **Calibration Certificate PDF & Photo Attachments**: Attach lab calibration certificates (PDF) or calibration sticker photos to personal or organization-shared tools (up to `10 MB/file`, drag & drop, camera, `Ctrl+V` paste). All Org teammates can preview and download shared calibration PDFs in 1 tap directly from the tool card, search tools by attachment filename in Tooling & `Ctrl+K`, and export/import personal attachments inside `.ZIP` migration bundles.
- Track calibrated tools (`TORQUE`, `PRESSURE`, `ELECTRICAL`, `DIMENSIONAL`, `SPECIAL`) with `P/N`, `S/N`, `Tool ID`, range, location, `CAL DUE` countdown, quick recalibration (`+6M / +1Y / +2Y`), and **`COPY WO`** button formatting a ready-to-paste string for Work Orders.

### `MOD-07` · ROSTER
- **Multi-Shift Same-Day & Overtime Support**: Stack multiple shifts on the same date (e.g., `D` 11h + `OT` 3h = 14h total with distinct hourly rates), with dedicated **`OVERTIME`** shift category, per-entry edit/delete in the day modal, and smart **Paint Mode** that appends `OVERTIME` shifts without overwriting the primary shift.
- **Auto-Calculated Hours & `OFF` Safety**: Entering **Start & End** times automatically computes duration (including overnight midnight crossover) while remaining freely editable; **`OFF`** rest days are strictly enforced at `0h` / `€0`.
- **Automatic Rotations (up to 2 years)**: 1-tap aviation presets (*Continental*, *4-on/4-off*, *5-on/5-off*, *7-on/7-off*, *2-2-3 Pitman*, *5-on/2-off*) or custom visual sequence builder with option to preserve existing leave, sick days, AOG, travelling, overtime & notes.
- **Hourly Rates & Clear Earnings**: Set an hourly rate (`€/h`) per shift type (or per entry) to see live **Daily (Today)**, **Current Week**, **Per-Week (`W1–W5`)**, **Monthly**, and **Annual** totals broken down into **Base + Overtime** hours and earnings.
- **Monthly Timesheet PDF, Live WebCal Sync & `.ics` Export**: Pure-Go A4 Portrait **Monthly Timesheet & Overtime PDF** (1–31 calendar, Base/OT/Total hours, optional earnings column for payroll vs HR submission, shift breakdown, weekly summary & signature line, preview or download), multi-shift Today/Tomorrow badges on the Hub (`D+OT`), **Live Calendar Sync (`WebCal` / `.ics` Subscription)** with a revocable 256-bit private URL (1-tap `webcal://` for Apple Calendar + HTTPS URL for Google Calendar, Outlook, Thunderbird & Android `ICSx⁵`, rolling `-3 / +24M` window, toggleable `OFF` days & private shift notes for family sharing, instant rotate/revoke, and last-synced timestamp), plus static `.ics` calendar export (separate events per shift + overnight handling).

### `MOD-08` · ORG / TEAM
- **Multi-Organization Membership**: Engineers working across multiple airlines or line/base stations can belong to multiple organizations simultaneously.
- **Guild Roles & Onboarding**: Administrators appoint **Moderators** (`MOD`) who can create and lead organizations; **Org Leads** & **Admins** can onboard teammates via **copyable/regeneratable Invite Codes** (e.g. `ALP-7K9P3M`) or a **live searchable username autocomplete combobox** (filtering approved users by username, full name, or organization), promote co-Leads, or remove members.
- **Safe Org Deletion**: Deleting an organization prompts whether to **keep shared notes & tools by converting them back to Personal** for each original author (default) or **delete them permanently**.
- **Demo Isolation**: The public `demo` account is strictly blocked from creating, joining, or being added to real organizations.

### `SYS` · ADMIN CONSOLE *(Admin Only)*
- Visible exclusively to users with `is_admin` (hidden in sidebar, mobile drawer, Hub, and protected by both route guards and server-side `RequireAdmin` middleware).
- **Live Server KPIs**: Total users (with live online count & role breakdown), organizations & shared notes/tools, cumulative Logbook tasks, SQLite DB + attachments storage size & snapshot count.
- **Tabbed Management**: **Users & Roles** (live green/gray online presence dot + last seen, amber **Pending Approval Queue** with 1-click Approve/Reject, `🔐 2FA` status badges, per-user organization membership badges, create users, 1-click `+ MOD` / `★ MOD` toggle, password reset, emergency **`RESET 2FA`** rescue, delete, **`↺ Reset Demo Now`**), **Registration Invites** (generate single/multi-use `AVL-XXXX-XXXX` codes with optional expiry, copy code or direct `/?invite=...` sign-up link, revoke), **Instance Modules** (enable/disable any of the 8 Hub modules instance-wide with server-side `403` API enforcement and zero data deletion), **Backup & Restore** (**Full Instance `.ZIP` download** bundling `avledger.db` + all referenced PDF/photo attachments, hot `.db` snapshots, live `.db` download, **1-click auto-detect restore** from `.zip`, encrypted `.zip.enc`, or `.db` with automatic pre-restore safety snapshot, and optional **pure-Go S3 Cloud Backup** for Cloudflare R2, Backblaze B2, Garage, MinIO & AWS/Hetzner S3 with scheduled uploads, retention pruning, client-side AES-256-GCM encryption, connection test, and 1-click remote restore), **Organizations** overview, and **Security & Audit Live Console** (real-time Server-Sent Events ECAM terminal tracking auth/2FA/rate-limit, user lifecycle, backups/S3, module changes & unexpected HTTP `5xx`/panic events with severity/category/text filtering, pause-and-queue buffer, cursor pagination, CSV export, automatic demo IP masking, 30-day GDPR retention, and **Real-Time Admin Push Alerts** via `ntfy`/`Gotify`/`Telegram`/`Discord`/`Webhook`).

</details>

---

## Architecture & Tech Stack

Zero external databases, zero message brokers, zero runtime dependencies — **one static Go binary** serving an embedded offline-first PWA and storing everything in a single WAL-mode SQLite file.

```mermaid
flowchart LR
    Client["Mobile PWA / Desktop Browser\n(Service Worker + Offline Cache)"] <-->|HTTPS| Proxy["Reverse Proxy\n(NPM / Traefik / Caddy)"]
    Proxy <-->|HTTP :8090| App["AVLedger Single Go Binary\n(Embedded UI · REST API · Pure-Go PDF)"]
    App <-->|WAL Mode| DB[("SQLite DB\n/app/data/avledger.db")]
    App <-->|Photos & PDFs| Att["Attachments\n/app/data/attachments/"]
    App -->|Scheduled VACUUM INTO| Bak["Hot Snapshots\n/app/data/backups/"]
    App -.->|Optional S3 · AES-256| S3["Cloud / Self-Hosted S3\n(R2 · B2 · Garage · MinIO)"]
    App -.->|Optional Push Alerts| Push["Push Notifications\n(ntfy · Gotify · Telegram · Discord)"]
```

| Layer | Choice | Why |
| :--- | :--- | :--- |
| **Back-end** | Go (`net/http`, Go 1.25+) | Single static binary (`CGO_ENABLED=0`), minimal RAM footprint, graceful shutdown |
| **Database** | SQLite (`modernc.org/sqlite`) | Pure-Go driver (no CGO), WAL mode, foreign keys, single-file backup |
| **PDF Engine** | Custom Pure-Go (`internal/pdf`) | Vector PDF 1.4 with WinAnsi encoding — zero Chromium/external dependencies |
| **Front-end** | Semantic HTML5 + Modular CSS + ES6 | Embedded via `//go:embed`, zero build step, instant loads, PWA ready |
| **Deployment** | Hardened Multi-stage Alpine Docker | Pinned `alpine:3.21`, non-root (`10001:10001`), `read_only` rootfs, `cap_drop: ALL`, healthcheck (`/api/health`), Portainer ready |

---

## Quick Start

### Docker Compose / Portainer *(Recommended)*

**Option A — Prebuilt Multi-Arch Image (`linux/amd64` + `linux/arm64`):**

```bash
curl -O https://raw.githubusercontent.com/Penaz89/AVLedger/main/docker-compose.yml
docker compose up -d
```

**Option B — Build locally from source:**

```bash
git clone https://github.com/Penaz89/AVLedger.git avledger
cd avledger
docker build -t avledger:latest .
# In docker-compose.yml set `image: avledger:latest` and `pull_policy: never`
docker compose up -d
```

The app will be available at `http://<server-ip>:8090` with persistent SQLite storage in the `avledger_data` Docker volume (`/app/data/avledger.db`). See **[DEPLOY_GUIDE.md](DEPLOY_GUIDE.md)** for full Portainer, HTTPS reverse proxy, and restore instructions.

> [!IMPORTANT]
> **First Login:** Username **`admin`**, Password **`admin`** — a mandatory password change is prompted on first sign-in.

> [!NOTE]
> **Non-Root Container Permissions:** AVLedger runs strictly as non-root UID/GID `10001:10001` with a read-only root filesystem (`read_only: true` + `tmpfs /tmp`). Fresh Docker volumes work automatically; if you mount an existing host directory or a root-owned `avledger_data` volume, set ownership once before starting:
> ```bash
> docker run --rm -v avledger_data:/app/data alpine:3.21 chown -R 10001:10001 /app/data
> ```

<details>
<summary><strong>Portainer deployment notes &amp; troubleshooting</strong></summary>

- **Prebuilt GHCR image (`ghcr.io/penaz89/avledger:latest`)**: Published automatically for `linux/amd64` and `linux/arm64` via GitHub Actions. In Portainer, simply update the stack with **"Re-pull image and redeploy"** enabled.
- **Local host builds (`pull_policy: never`)**: If you build locally on your host (`docker build -t avledger:latest .`), set `image: avledger:latest` + `pull_policy: never` and keep `build: .` out of Portainer Web Editor stacks to avoid Docker Hub `pull access denied` errors and Portainer's BuildKit HTTP/2 `listing workers for Build` issue.
- **Read-only rootfs & SQLite temp files**: Keep `tmpfs: - /tmp:size=128m,mode=1777` enabled in `docker-compose.yml` so live SQLite backup/restore operations have writable RAM temp storage while the container filesystem remains read-only.

</details>

### Local Development

```bash
go run .
# Open http://localhost:8080

# Run the full test suite (with race detector)
go test -race -count=1 ./...
```

---

## Configuration

| Environment Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8080` | Internal HTTP listen port |
| `DB_PATH` | `./data/avledger.db` | Path to the SQLite database file |
| `COOKIE_SECURE` | `false` | Set to `true` when running behind an HTTPS reverse proxy (NPM, Traefik, Caddy) |
| `TZ` | `Europe/Rome` | Container timezone for local timestamps & PDF export dates |
| `ADMIN_EMAIL` | *(empty)* | Optional administrator/privacy contact email shown in Settings, mobile drawer, and the built-in GDPR Privacy Notice (hidden when blank) |
| `PRIVACY_CONTROLLER` | *(empty)* | Optional Data Controller / instance operator name displayed in the built-in trilingual GDPR Privacy modal |
| `PRIVACY_HOSTING` | *(empty)* | Optional server location / infrastructure note shown in the Privacy modal (e.g. `European Union (Germany) · Hetzner Cloud`) |
| `PRIVACY_URL` | *(empty)* | Optional external Privacy Policy URL (`https://...`); when set, the Privacy link opens it in a new tab |
| `DEFAULT_ADMIN_USER` | `admin` | Initial admin username (seeded only when no admin exists) |
| `DEFAULT_ADMIN_PASS` | `admin` | Initial admin password |
| `BACKUP_DIR` | `<DB_PATH dir>/backups` | Directory for automatic & manual SQLite `VACUUM INTO` snapshots |
| `BACKUP_INTERVAL_HOURS` | `24` | Automatic snapshot interval in hours (`0` to disable) |
| `BACKUP_RETENTION_DAYS` | `14` | Days to retain automatic backups (manual snapshots are kept) |
| `ATTACHMENTS_DIR` | `<DB_PATH dir>/attachments` | Directory storing photo & PDF attachments for Notes, Certs, and Tooling (included in `.ZIP` migration bundles) |
| `MAX_ATTACHMENT_MB` | `10` | Maximum per-file attachment upload size in MB (`1`–`50`) |
| `DEMO_ENABLED` | `false` | Disabled by default for private deployments; set to `true` to auto-seed the isolated `demo`/`demo` sandbox account (`false` blocks demo login, sessions, reset endpoint, and hides demo UI) |
| `DEMO_RESET_HOURS` | `24` | Auto-reset interval in hours for the `demo` account (`0` to disable) |
| `REGISTRATION_MODE` | `closed` | Self-registration mode: `closed` (admin-only), `invite` (invite code/link required), `approval` (admin approves pending accounts), or `open` (instant sign-up) |
| `MAX_USERS` | `0` | Optional hard cap on total registered non-demo users (`0` = unlimited) |

<details>
<summary><strong>Project Structure &amp; Adding a New Hub Module</strong></summary>

```text
.
├── main.go                     # Entrypoint, HTTP router, embedded static SPA server
├── Dockerfile                  # Hardened multi-stage Alpine static build (non-root 10001:10001)
├── docker-compose.yml          # Hardened Portainer-ready stack (read_only, tmpfs, cap_drop, backups, demo)
├── internal/
│   ├── attach/                 # Shared photo/PDF upload validation, atomic disk storage, safe streaming & unified orphan cleanup
│   ├── audit/                  # Pure-Go Security & Audit log (SQLite 30-day GDPR retention, live SSE stream, HTTP 5xx/panic middleware & CSV export)
│   ├── auth/                   # SQLite sessions, Active Sessions & remote logout, two-tier Modular Hub policies, pure-Go 2FA TOTP & SVG QR, GDPR privacy & self-delete, bcrypt auth, self-registration & invites, live presence, rate limiters, admin CRUD, starter note & personal .ZIP/.JSON migration export/import
│   ├── backup/                 # SQLite VACUUM INTO snapshots, Full Instance .ZIP backup/restore, pure-Go S3 SigV4 cloud backup & streaming AES-256-GCM encryption
│   ├── certs/                  # Certificates/deadlines CRUD, photo/PDF attachments & 6/24M recency engine
│   ├── config/                 # Environment variable loader
│   ├── db/                     # SQLite WAL setup & idempotent auto-migrations
│   ├── demo/                   # Managed demo sandbox seeder & automatic periodic reset
│   ├── hub/                    # Hub module registry, cross-module overview telemetry & Global Search API
│   ├── logbook/                # Logbook CRUD, stats, Part-66 summary & cover-sheet endpoints, fleet, assessors, AMOS/CSV preview & import wizard, CSV export
│   ├── notes/                  # Personal & organization-shared shift notes, refs, P/Ns, drafts & photo/PDF attachments
│   ├── notify/                 # Pure-Go self-hosted push notifications (ntfy, Gotify, Telegram, Discord, Webhook) with SSRF guard, per-user deadline scheduler & real-time Admin alerts
│   ├── orgs/                   # Multi-airline organizations, invite codes, moderators & member roles
│   ├── pdf/                    # Pure-Go Logbook, Personal Part-66 Cover Sheet & Roster Monthly Timesheet PDF generators
│   ├── roster/                 # Multi-shift calendar, rotations, overtime, earnings, live WebCal .ics feed, PDF & .ics export
│   ├── search/                 # Shared multi-word AND query parser, quoted exact phrases & smart ATA chapter matcher
│   └── tooling/                # Personal & organization-shared calibrated tools inventory, calibration PDF/photo attachments & recalibration API
└── web/                        # Embedded front-end assets (PWA manifest, Service Worker, icons, CSS, ES6 modules)
    ├── sw.js                   # Offline-ready PWA Service Worker (version-synced pre-cache & read-only API fallback)
    ├── css/                    # ECAM design tokens, shell & module styles
    ├── icons/                  # Favicon, Apple Touch Icon, PWA PNGs & wordmark
    ├── vendor/fonts/           # Self-hosted Inter & JetBrains Mono variable WOFF2 fonts (SIL OFL 1.1, zero CDN)
    ├── vendor/pdfjs/           # Self-hosted PDF.js legacy bundle & worker (Apache-2.0, zero CDN)
    └── js/                     # theme_init, app, api, ata, attachments, i18n, markdown, pdf_viewer, privacy, search, tools_data & modules/ (hub..orgs, profile, admin)
```

**Adding a New Hub Module:**
1. **Back-end**: Create `internal/<module>/`, register its routes in `main.go`, and add its metadata/summary to `internal/hub/hub.go`.
2. **Front-end**: Add `web/js/modules/<module>.js`, register it in `MODULES` inside `web/js/app.js`, and add its navigation entry in `web/index.html`.

</details>

---

## Contributing

Contributions, feedback, and real-world aviation ideas are very welcome!
- **Other MRO CSV formats:** Using **TRAX**, **Maintenix**, **Rusada**, or **OASES**? Open an [Issue](https://github.com/Penaz89/AVLedger/issues) with a sanitized sample header so we can add native import auto-detection alongside AMOS.
- **Translations:** Want to add French (`FR`), German (`DE`), or Portuguese (`PT`)? Pull requests are welcome.
- **Bug reports & feature requests:** Use [GitHub Issues](https://github.com/Penaz89/AVLedger/issues).

---

## License & Disclaimer

Licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](LICENSE) for details. Bundles self-hosted [PDF.js](web/vendor/pdfjs/LICENSE) (Apache-2.0) for in-app PDF rendering and self-hosted [Inter & JetBrains Mono](web/vendor/fonts/OFL.txt) fonts (SIL OFL 1.1) with zero external CDN requests.

> [!CAUTION]
> **Aviation Disclaimer:** AVLedger is an unofficial personal support tool and is **not** certified aviation software. Always verify torque values, pressures, MEL/CDL intervals, and maintenance procedures against current approved aircraft documentation (AMM, FIM, IPC, and the operator's approved MEL).
