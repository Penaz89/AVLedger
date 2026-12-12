<div align="center">

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/AVLedger-wordmark-dark-720.png" />
  <source media="(prefers-color-scheme: light)" srcset="assets/AVLedger-wordmark-light-720.png" />
  <img src="assets/AVLedger-wordmark-dark-720.png" alt="AVLedger" height="54" />
</picture>

<br /><br />

**Free & Open Source (FOSS) Self-Hosted Operations Hub for Aircraft Maintenance Engineers (EASA Part-66)**

*Dark avionics ECAM-inspired UI · Zero SaaS lock-in · Mobile-first PWA · Single static Go binary · Pure-Go Logbook PDF engine*

<p>
  <img src="https://img.shields.io/badge/Version-3.2.0-0B2545?style=flat-square" alt="Version 3.2.0" />
  <a href="https://github.com/Penaz89/AVLedger/actions/workflows/ci-docker.yml"><img src="https://github.com/Penaz89/AVLedger/actions/workflows/ci-docker.yml/badge.svg" alt="CI &amp; Docker" /></a>
  <img src="https://img.shields.io/badge/FOSS-Self--Hosted-38D94A?style=flat-square" alt="FOSS Self-Hosted" />
  <img src="https://img.shields.io/badge/Go-1.25+-00ADD8?style=flat-square&logo=go&logoColor=white" alt="Go" />
  <img src="https://img.shields.io/badge/SQLite-WAL%20Mode-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite" />
  <img src="https://img.shields.io/badge/Docker-Portainer%20Ready-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker" />
  <img src="https://img.shields.io/badge/UI-Mobile--First%20PWA-38C5DC?style=flat-square" alt="PWA" />
  <img src="https://img.shields.io/badge/i18n-EN%20%7C%20IT%20%7C%20ES-FFA51F?style=flat-square" alt="EN | IT | ES" />
  <img src="https://img.shields.io/badge/License-AGPL--3.0-38D94A?style=flat-square" alt="AGPL-3.0" />
</p>

</div>

---

## Overview

**AVLedger** (`AVL`) is a **Free and Open Source (FOSS)** project born out of real personal day-to-day needs as an **Aircraft Maintenance Engineer**, built with one clear goal: **complete independence from proprietary SaaS platforms**. No subscriptions, no third-party cloud lock-in, no tracking — your logbook, roster, certifications, tooling, and technical notes remain 100% under your control on your own hardware in a single portable SQLite database.

It brings the daily tools of a line or base AME into one fast, self-hosted web application designed primarily for **smartphone use on the ramp** while scaling cleanly to desktop, running in a lightweight Docker container (~17 MB static Go binary, zero Node/Chromium runtime bloat) with full multi-user data isolation.

### Core Highlights

- **ECAM Avionics Interface & Global Search (`Ctrl+K`)** — High-contrast dark cockpit palette (`#080C0F` / `#38C5DC` / `#FFA51F`), tabular monospace readouts, an always-visible **live UTC / Zulu clock**, and an instant cross-module **Global Search** command palette (`Ctrl+K` / `Cmd+K` on desktop, magnifying glass icon in the mobile topbar and `MORE` drawer) searching across Logbook, personal & org-shared Notes & Ref / Tooling, Certs, Roster, ATA 100 chapters, and Utilities with direct deep-linking.
- **AMOS Experience Report & Universal CSV Import Wizard** — Native 2-step Logbook importer with live dry-run preview tailored for **Swiss-AS AMOS Experience Report** exports (auto-skipping report banners, multi-page repeated headers, and footers; parsing `HH:MM` durations, `DD.MM.YYYY` / `DD.Mon.YYYY` dates, sub-ATA chapters, and multi-line descriptions; optional `A/C Type` override, 3-letter `A/C` reg prefixing, `FOR TRAINING PURPOSE` filtering, saved default fields, and custom column mapping for any MRO CSV).
- **Offline-Ready Mobile-First PWA** — Safe-area aware for iOS/Android standalone installation with a dedicated **Service Worker (`sw.js`)**: **UTILITIES** and **MEL & DD** remain 100% functional without signal on the ramp or inside shielded hangars, operational modules (`Notes`, `Tooling`, `Roster`, `Certs`, `Logbook`) stay readable from local cache with a live ECAM offline banner, and API caches are automatically wiped on logout. Includes 5-tab thumb-friendly bottom bar (`HUB · LOG · NOTES · MEL · MORE`), quick `MORE` drawer, bottom-sheet modals, and single-source-of-truth versioning (`main.AppVersion`) for automatic cache invalidation.
- **Multi-Airline Organizations (`ORG / TEAM`)** — Guild-style teams allowing engineers who work across multiple airlines/stations to join multiple organizations (via invite code or direct username assignment) and collaborate on shared **Notes & Ref** boards and **Tooling** cribs while keeping personal items private.
- **Role-Based Access, Self-Registration & Dedicated Admin Console** — Strict per-user SQLite isolation, `Admin` / `Moderator` / `Engineer` roles, persistent `crypto/rand` sessions, `bcrypt` hashing, Cloudflare-aware **per-IP login & registration rate limiting** + anti-bot honeypot, configurable **4-mode Self-Registration** (`REGISTRATION_MODE=closed|invite|approval|open` with shareable `?invite=...` links, admin approval queue, and optional `MAX_USERS` cap), a dedicated **`/admin` Admin Console** visible exclusively to administrators, and an optional isolated auto-resetting **`demo` / `demo`** sandbox pre-loaded with sample data.
- **Built-in SQLite Backup, 1-Click Restore & Personal JSON Export (Anti-Lock-In)** — Automatic scheduled `VACUUM INTO` hot snapshots (WAL-safe, configurable retention) plus 1-click download, manual snapshot, and transactional live restore (with `PRAGMA integrity_check` and automatic `PRE-RESTORE` safety copy) for admins — **plus per-user 1-click full personal JSON export** (`GET /api/auth/export/json`, optionally including org-shared Notes & Tooling, strictly excluding credentials and other users' data) right from **Settings**.
- **Multilingual (`EN` / `IT` / `ES`)** — Instant 1-tap 3-flag SVG switcher (`Italiano`, `English` US/UK split flag, `Español`) across every module, command palette, default Roster shift types & categories, and trilingual Roster PDF timesheets.
- **Hardened Self-Hosted Container** — Pinned multi-stage Alpine build (`golang:1.25-alpine3.21` / `alpine:3.21`), reproducible `-trimpath` static binary (`~12.5 MB`), strict non-root `10001:10001` runtime, `read_only` root filesystem with RAM `tmpfs /tmp`, `cap_drop: [ALL]`, `no-new-privileges`, graceful shutdown, and log rotation.

---

## Modules

| Code | Module | Route | Purpose |
| :--- | :--- | :--- | :--- |
| **`HUB`** | **Operations Overview** | `/` | Live KPIs, Today/Tomorrow shift strip, active module launcher, **Global Search (`Ctrl+K`)**, ECAM cert/tooling expiry alert banners, and recent logbook feed |
| **`MOD-01`** | **LOGBOOK** | `/logbook` | Maintenance Experience Record (`Mech`, `A`, `B1`, `B2`, `C`) with pure-Go Logbook PDF export, **AMOS / CSV Import Wizard**, ATA 100 Ref, Fleet & Assessors |
| **`MOD-02`** | **UTILITIES** | `/tools` | Torque & Crowfoot, aviation converters, N₂ compensation, Hardware/Drill/Socket (`AN/NAS`) & Avionics/Electrical (`AWG`, Ohm, `M39029`) |
| **`MOD-03`** | **MEL & DD** | `/mel` | MEL rectification expiry calculator (Cat A/B/C/D) & Deferred Defects expiry calculator (60-day standard / custom) with dual UTC/Local clocks |
| **`MOD-04`** | **NOTES & REF** | `/notes` | Personal & organization-shared **Markdown** shift handover notes (interactive checklists, tables, **in-note search & filter**, built-in **`?` cheatsheet** & trilingual starter guide), AMM/FIM/IPC refs, P/Ns, and Logbook draft conversion |
| **`MOD-05`** | **CERTS & CURRENCY** | `/certs` | Part-66 AML & recurrent training tracker (HF, EWIS, FTS, badges) + live EASA **6-in-24 month recency** from Logbook |
| **`MOD-06`** | **TOOLING** | `/tooling` | Personal & organization-shared calibrated tools inventory (torque wrenches, gauges, multimeters) with `DO NOT USE` expiry alerts & 1-click Work Order copy |
| **`MOD-07`** | **ROSTER** | `/roster` | Multi-shift Supershift-style calendar (e.g. `Day + Overtime` same day), localized default shift types (`IT`/`EN`/`ES`), auto-calculated hours, `5-5`/`7-7` presets, hourly rates & earnings, **trilingual monthly PDF timesheet** & `.ics` export |
| **`MOD-08`** | **ORG / TEAM** | `/orgs` | Multi-airline guild organizations with Moderators & Leads, invite codes + username onboarding, and shared **Notes & Ref** + **Tooling** spaces |
| **`SYS`** | **ADMIN CONSOLE** | `/admin` | *Admin-only* control panel for Users & Moderators, Demo reset, SQLite Backup/Restore, and server-wide Organizations management |

<details>
<summary><strong>Explore module details</strong></summary>

### `MOD-01` · LOGBOOK
- Full CRUD (Create, Edit, Duplicate, Delete) with smart defaults from your profile and live ECAM telemetry gauges.
- **Integrated Sub-Tabs**:
  - **Task Register**: Search, date range, category (`Mech`, `A`, `B1.1`, `B2`, `C`...), job type, ATA filters, multi-select bulk PDF export & bulk delete (with 1-tap select-all on desktop & mobile), desktop table + mobile cards.
  - **ATA 100 Quick Ref**: Complete ATA 05–80 directory with live logbook coverage highlighting and 1-click filtering.
  - **Aircraft Fleet**: Save your aircraft & engine combinations (e.g., `Airbus A320-200 (CFM56-5B)`) for instant dropdown selection — fleet engine updates automatically propagate to existing entries and enrich PDF/CSV exports.
  - **Assessors**: Save certifying staff & auth numbers (e.g., `Mario Rossi - IT.145.XXX.XX`) for the `VERIFIED BY` dropdown.
- **Logbook PDF Export** (`internal/pdf`): 100% pure-Go vector PDF generator producing A4 Landscape **Maintenance Experience Record** sheets (11 columns, 2-line Aircraft + Engine formatting, 10-row zebra layout, automatic pagination `AVLedger - Page X of Y`, profile Name/Licence footer, inline preview or download).
- **AMOS Experience Report & CSV Import Wizard (`AMOS / CSV ↑`)**:
  - **Live Dry-Run Preview (`/api/logbook/import/preview`)**: Auto-detects **Swiss-AS AMOS Experience Reports** (skipping report preambles, summary headers, multi-page repeated headers, and `produced by,AMOS,www.swiss-as.com` footers), AVLedger CSVs, and generic Excel CSVs (`,`, `;`, `TAB`, UTF-8 / Windows-1252).
  - **AMOS-Ready Normalization**: Converts `HH:MM` durations (e.g. `01:30` → `1.5h`), parses `DD.MM.YYYY` / `DD.Mon.YYYY` / `08DEC2026` dates, cleans multi-line descriptions, preserves sub-ATA chapters (`29-16`, `73-11`), and maps `AC` / `AC Type` / `WO / Task-No.` / `Scope` / `Skill`.
  - **Defaults, Overrides & Deduplication**: Fill empty `Category`, `Job Type`, `Privilege`, `Station`, or `Verified By` with persisted defaults, optionally replace generic `AC Type` codes (e.g. `A32X` → `A320-200 (CFM56-5B)`), prepend an optional prefix to 3-letter AMOS `AC` codes, filter out `FOR TRAINING PURPOSE` rows, customize column mapping for any MRO export, skip duplicates atomically, and auto-sync Fleet & Assessors lists.
- **CSV Export (`CSV ↓`)**: UTF-8 BOM Excel-compatible export of all or filtered tasks.

### `MOD-02` · UTILITIES
- **Torque & Crowfoot**: Live schematic + exact formula $T_W = \frac{T_A \cdot L}{L + E \cdot \cos(\theta)}$, multi-unit converter (`N·m`, `daN·m`, `lbf·in`, `lbf·ft`, `kgf·m`), and AMM Min–Max range midpoint converter.
- **Aviation Converters**: Pressure (`PSI`, `bar`, `kPa`, `hPa`, `inHg`), Fuel Mass ↔ Volume (`kg`, `lb`, `L`, `US Gal`, `Imp Gal` with Jet A-1 density selector), Temperature & ISA Deviation, and `mm ↔ in` with AN/NAS hardware fraction table.
- **Tires / N₂**: Ideal gas law pressure-temperature compensation on absolute pressure (`PSI` / `bar`).
- **Hardware & Drill Ref**: Nearest drill finder (`#1–#60`, `A–Z`, fractions, `mm`), searchable `AN3–AN12` bolt/socket/torque table (`AC 43.13-1B`), and Rivet / Hi-Lok grip length calculator.
- **Avionics / Electrical**: `AWG 24–00` wire gauge & voltage drop calculator (`28V DC` / `115V AC` per `AS50881` with auto-recommended gauge), Ohm's Law & Power solver (`V/I/R/P`), and `PIDG` / `M39029` contact color-code reference.

### `MOD-03` · MEL & DD
- **Dual Clocks**: Live **UTC / ZULU** and **Local Time** readouts always visible at the top.
- **MEL Calculator**: EASA ORO.MLR.105 calendar rectification calculator (`Cat A Custom / B 3d / C 10d / D 120d`) with live countdown and 1-click copy.
- **DD Calculator**: Instant **60-day standard Deferred Defect** expiry date from today (UTC) + **Custom days** mode for non-standard intervals, with 1-click copy.

### `MOD-04` · NOTES & REF
- **Personal & Team-Shared Spaces**: Choose at creation (or edit) whether a note is **`🔒 Personal`** or **`👥 Shared`** with any of your organizations, with quick space filter pills (`ALL`, `PERSONAL`, per-org tabs) and author attribution on shared cards.
- **Full XSS-Safe Markdown, Interactive Checklists, Built-In Guide & In-Note Find/Filter**: Pure-JS Markdown rendering (headings, bold/italic, inline/fenced code, caution blockquotes, responsive tables, safe links, and **clickable `- [ ]` / `- [x]` checklists** that auto-save directly from cards or the expanded read modal), complete with a quick formatting toolbar, collapsible trilingual **`?` Markdown cheatsheet**, live Write/Preview toggle, an **in-note search & filter bar** (`Ctrl+F` / magnifying glass icon) with match highlighting, `↑`/`↓` jump navigation, and **`FILTER`** mode to isolate matching table rows, list items, or paragraphs — plus a **starter Markdown guide note** automatically created for new users (dynamically localized in `IT`/`EN`/`ES` while untouched, and freely editable or deletable).
- Categorized cards (`NOTE`, `REF`, `P/N`, `DRAFT`), star pinning (`★`), 1-click copy for AMM/IPC/P/N codes, role-aware edit/pin/delete controls (Author, Org `LEAD`, or Admin), and **`→ LOGBOOK`** button (auto-stripping Markdown into clean plain text) to turn any shift note or draft directly into a pre-filled Logbook entry.

### `MOD-05` · CERTS & CURRENCY
- 1-click AME presets (`Part-66 AML`, `Company Auth`, `Human Factors`, `EWIS`, `FTS`, `Continuation`, `Airport Badge`, `Run-Up / Towing`), custom warning thresholds, quick renewal (`+1 / +2 / +5 years`), and a **24-month ECAM recency timeline** automatically computed from your Logbook entries (overall & per aircraft type).

### `MOD-06` · TOOLING
- **Personal & Team-Shared Cribs**: Choose at creation (or edit) whether a tool is **`🔒 Personal`** or **`👥 Shared`** with any of your organizations, with space filter pills, live Hub calibration alerts across shared tools, and role-aware edit/recalibrate/delete controls (Author, Org `LEAD`, or Admin).
- Track calibrated tools (`TORQUE`, `PRESSURE`, `ELECTRICAL`, `DIMENSIONAL`, `SPECIAL`) with `P/N`, `S/N`, `Tool ID`, range, location, `CAL DUE` countdown, quick recalibration (`+6M / +1Y / +2Y`), and **`COPY WO`** button formatting a ready-to-paste string for Work Orders.

### `MOD-07` · ROSTER
- **Multi-Shift Same-Day & Overtime Support**: Stack multiple shifts on the same date (e.g., `D` 11h + `OT` 3h = 14h total with distinct hourly rates), with dedicated **`OVERTIME`** shift category, per-entry edit/delete in the day modal, and smart **Paint Mode** that appends `OVERTIME` shifts without overwriting the primary shift.
- **Auto-Calculated Hours & `OFF` Safety**: Entering **Start & End** times automatically computes duration (including overnight midnight crossover) while remaining freely editable; **`OFF`** rest days are strictly enforced at `0h` / `€0`.
- **Automatic Rotations (up to 2 years)**: 1-tap aviation presets (*Continental*, *4-on/4-off*, *5-on/5-off*, *7-on/7-off*, *2-2-3 Pitman*, *5-on/2-off*) or custom visual sequence builder with option to preserve existing leave, sick days, AOG, travelling, overtime & notes.
- **Hourly Rates & Clear Earnings**: Set an hourly rate (`€/h`) per shift type (or per entry) to see live **Daily (Today)**, **Current Week**, **Per-Week (`W1–W5`)**, **Monthly**, and **Annual** totals broken down into **Base + Overtime** hours and earnings.
- **Monthly Timesheet PDF, Hub Widget & `.ics` Export**: Pure-Go A4 Portrait **Monthly Timesheet & Overtime PDF** (1–31 calendar, Base/OT/Total hours, optional earnings column for payroll vs HR submission, shift breakdown, weekly summary & signature line, preview or download), multi-shift Today/Tomorrow badges on the Hub (`D+OT`), and standard `.ics` calendar export (separate events per shift + overnight handling).

### `MOD-08` · ORG / TEAM
- **Multi-Organization Membership**: Engineers working across multiple airlines or line/base stations can belong to multiple organizations simultaneously.
- **Guild Roles & Onboarding**: Administrators appoint **Moderators** (`MOD`) who can create and lead organizations; **Org Leads** & **Admins** can onboard teammates via **copyable/regeneratable Invite Codes** (e.g. `ALP-7K9P3M`) or **direct username assignment**, promote co-Leads, or remove members.
- **Safe Org Deletion**: Deleting an organization prompts whether to **keep shared notes & tools by converting them back to Personal** for each original author (default) or **delete them permanently**.
- **Demo Isolation**: The public `demo` account is strictly blocked from creating, joining, or being added to real organizations.

### `SYS` · ADMIN CONSOLE *(Admin Only)*
- Visible exclusively to users with `is_admin` (hidden in sidebar, mobile drawer, Hub, and protected by both route guards and server-side `RequireAdmin` middleware).
- **Live Server KPIs**: Total users (with live online count & role breakdown), organizations & shared notes/tools, cumulative Logbook tasks, SQLite DB size & backup count.
- **Tabbed Management**: **Users & Roles** (live green/gray online presence dot + last seen, amber **Pending Approval Queue** with 1-click Approve/Reject, per-user organization membership badges, create users, 1-click `+ MOD` / `★ MOD` toggle, password reset, delete, **`↺ Reset Demo Now`**), **Registration Invites** (generate single/multi-use `AVL-XXXX-XXXX` codes with optional expiry, copy code or direct `/?invite=...` sign-up link, revoke), **Backup & Restore** (hot snapshots, live `.db` download, 1-click restore from snapshot or file upload), and **Organizations** overview.

</details>

---

## Tech Stack

| Layer | Choice | Why |
| :--- | :--- | :--- |
| **Back-end** | Go (`net/http`, Go 1.25+) | Single static binary (`CGO_ENABLED=0`), minimal RAM footprint, graceful shutdown |
| **Database** | SQLite (`modernc.org/sqlite`) | Pure-Go driver (no CGO), WAL mode, foreign keys, single-file backup |
| **PDF Engine** | Custom Pure-Go (`internal/pdf`) | Vector PDF 1.4 with WinAnsi encoding — zero Chromium/external dependencies |
| **Front-end** | Semantic HTML5 + Modular CSS + ES6 | Embedded via `//go:embed`, zero build step, instant loads, PWA ready |
| **Deployment** | Hardened Multi-stage Alpine Docker | Pinned `alpine:3.21`, non-root (`10001:10001`), `read_only` rootfs, `cap_drop: ALL`, healthcheck (`/api/health`), Portainer ready |

---

## Quick Start

### Docker Compose / Portainer

**Option A — Prebuilt Multi-Arch Image (`amd64` + `arm64`, recommended):**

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

The app will be available at `http://<server-ip>:8090` with persistent SQLite storage in the `avledger_data` Docker volume (`/app/data/avledger.db`). See [DEPLOY_GUIDE.md](DEPLOY_GUIDE.md) for full Portainer & restore instructions.

> **First Login:** Username **`admin`**, Password **`admin`** (a mandatory password change is prompted on first sign-in).
>
> **Upgrading from pre-3.0 Docker volumes:** Starting with **V3.0.0**, the container runs strictly as non-root UID/GID `10001:10001` with a read-only root filesystem (`read_only: true` + `tmpfs /tmp`). Fresh installations work automatically; if you are upgrading an existing `avledger_data` volume previously owned by `root`, run this one-time ownership fix before starting:
> ```bash
> docker run --rm -v avledger_data:/app/data alpine:3.21 chown -R 10001:10001 /app/data
> ```

<details>
<summary><strong>Portainer deployment notes & troubleshooting</strong></summary>

- **Prebuilt GHCR image (`ghcr.io/penaz89/avledger:latest`)**: Published automatically for `linux/amd64` and `linux/arm64` via GitHub Actions. In Portainer, simply update the stack with **"Re-pull image and redeploy"** enabled.
- **Local host builds (`pull_policy: never`)**: If you build locally on your host (`docker build -t avledger:latest .`), set `image: avledger:latest` + `pull_policy: never` and keep `build: .` out of Portainer Web Editor stacks to avoid Docker Hub `pull access denied` errors and Portainer's BuildKit HTTP/2 `listing workers for Build` issue.
- **Read-only rootfs & SQLite temp files**: Keep `tmpfs: - /tmp:size=128m,mode=1777` enabled in `docker-compose.yml` so live SQLite backup/restore operations have writable RAM temp storage while the container filesystem remains read-only.

</details>

### Local Development

```bash
go run .
# Open http://localhost:8080
```

Run the full test suite:

```bash
go test -v ./...
```

---

## Configuration

| Environment Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8080` | Internal HTTP listen port |
| `DB_PATH` | `./data/avledger.db` | Path to the SQLite database file |
| `COOKIE_SECURE` | `false` | Set to `true` when running behind an HTTPS reverse proxy (NPM, Traefik, Caddy) |
| `TZ` | `Europe/Rome` | Container timezone for local timestamps & PDF export dates |
| `ADMIN_EMAIL` | *(empty)* | Optional administrator support email shown to logged-in users in Settings & mobile drawer (hidden when blank) |
| `DEFAULT_ADMIN_USER` | `admin` | Initial admin username (seeded only when no admin exists) |
| `DEFAULT_ADMIN_PASS` | `admin` | Initial admin password |
| `BACKUP_DIR` | `<DB_PATH dir>/backups` | Directory for automatic & manual SQLite `VACUUM INTO` snapshots |
| `BACKUP_INTERVAL_HOURS` | `24` | Automatic snapshot interval in hours (`0` to disable) |
| `BACKUP_RETENTION_DAYS` | `14` | Days to retain automatic backups (manual snapshots are kept) |
| `DEMO_ENABLED` | `true` | Auto-seed the `demo`/`demo` sandbox account (`false` completely disables demo login, sessions, reset endpoint, and login/admin demo UI) |
| `DEMO_RESET_HOURS` | `24` | Auto-reset interval in hours for the `demo` account (`0` to disable) |
| `REGISTRATION_MODE` | `closed` | Self-registration mode: `closed` (admin-only), `invite` (invite code/link required), `approval` (admin approves pending accounts), or `open` (instant sign-up) |
| `MAX_USERS` | `0` | Optional hard cap on total registered non-demo users (`0` = unlimited) |

---

## Project Structure

```text
.
├── main.go                     # Entrypoint, HTTP router, embedded static SPA server
├── Dockerfile                  # Hardened multi-stage Alpine static build (non-root 10001:10001)
├── docker-compose.yml          # Hardened Portainer-ready stack (read_only, tmpfs, cap_drop, backups, demo)
├── internal/
│   ├── auth/                   # SQLite sessions, bcrypt auth, self-registration & invites, live presence, rate limiters, admin CRUD & personal JSON export
│   ├── backup/                 # Automatic SQLite VACUUM INTO backups, retention & 1-click live restore
│   ├── certs/                  # Certificates/deadlines CRUD + 6/24M recency engine
│   ├── config/                 # Environment variable loader
│   ├── db/                     # SQLite WAL setup & idempotent auto-migrations
│   ├── demo/                   # Managed demo sandbox seeder & automatic periodic reset
│   ├── hub/                    # Hub module registry, cross-module overview telemetry & Global Search API
│   ├── logbook/                # Logbook CRUD, stats, fleet, assessors, AMOS/CSV preview & import wizard, CSV export
│   ├── notes/                  # Personal & organization-shared shift notes, refs, P/Ns & drafts
│   ├── orgs/                   # Multi-airline organizations, invite codes, moderators & member roles
│   ├── pdf/                    # Pure-Go Logbook & Roster Monthly Timesheet PDF generators
│   ├── roster/                 # Multi-shift calendar, rotations, overtime, earnings, PDF & .ics export
│   └── tooling/                # Personal & organization-shared calibrated tools inventory & recalibration API
└── web/                        # Embedded front-end assets (PWA manifest, Service Worker, icons, CSS, ES6 modules)
    ├── sw.js                   # Offline-ready PWA Service Worker (version-synced pre-cache & read-only API fallback)
    ├── css/                    # ECAM design tokens, shell & module styles
    ├── icons/                  # Favicon, Apple Touch Icon, PWA PNGs & wordmark
    └── js/                     # app, api, ata, i18n, markdown, search, tools_data & modules/ (hub..orgs, profile, admin)
```

### Adding a New Hub Module

1. **Back-end**: Create `internal/<module>/`, register its routes in `main.go`, and add its metadata/summary to `internal/hub/hub.go`.
2. **Front-end**: Add `web/js/modules/<module>.js`, register it in `MODULES` inside `web/js/app.js`, and add its navigation entry in `web/index.html`.

---

## License & Disclaimer

Licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](LICENSE) for details.

> **Aviation Disclaimer**: AVLedger is an unofficial personal support tool and is **not** certified aviation software. Always verify torque values, pressures, MEL/CDL intervals, and maintenance procedures against current approved aircraft documentation (AMM, FIM, IPC, and the operator's approved MEL).
