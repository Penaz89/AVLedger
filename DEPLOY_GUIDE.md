# AVLedger — Self-Hosting & Portainer Deployment Guide

Practical step-by-step guide to deploy, update, back up, and troubleshoot **AVLedger** using Docker Compose or Portainer.

---

## 1. Option A — Prebuilt Multi-Arch Image from GHCR *(Recommended)*

Multi-architecture images (`linux/amd64` + `linux/arm64` for Raspberry Pi / ARM servers) are published automatically via GitHub Actions to **GitHub Container Registry**:

```yaml
image: ghcr.io/penaz89/avledger:latest
```

1. Copy [docker-compose.yml](docker-compose.yml) onto your server or into **Portainer → Stacks → Add stack**.
2. Adjust the environment variables (`TZ`, `COOKIE_SECURE`, `DEMO_ENABLED`, `REGISTRATION_MODE`, `ADMIN_EMAIL`, etc.).
3. Deploy the stack (`docker compose up -d` or **Deploy the stack** in Portainer).
4. To update later: in Portainer click **Update the stack** with **"Re-pull image and redeploy"** enabled (or via CLI: `docker compose pull && docker compose up -d`).

---

## 2. Option B — Local Build from Source

If you prefer building locally without pulling from GHCR:

```bash
git clone https://github.com/Penaz89/AVLedger.git avledger
cd avledger
docker build -t avledger:latest .
```

Then in `docker-compose.yml`, switch the image lines to:
```yaml
image: avledger:latest
pull_policy: never
```
and deploy with `docker compose up -d` (or in Portainer with **"Re-pull image"** set to **OFF**).

---

## 3. Non-Root Volume Permissions (`10001:10001`)

The container runs strictly as non-root **`10001:10001`** with a read-only root filesystem (`read_only: true` + `tmpfs /tmp`).
- **Fresh Docker volumes** work automatically.
- **Existing host bind-mounts or root-owned `avledger_data` volumes** need this one-time ownership fix before starting:

```bash
docker run --rm -v avledger_data:/app/data alpine:3.21 chown -R 10001:10001 /app/data
```

---

## 4. Key Configuration Variables

- **HTTPS / Reverse Proxy** *(Nginx Proxy Manager, Traefik, Caddy, Cloudflare Tunnel)*: set `COOKIE_SECURE=true` — marks the session cookie `Secure` and enables `Strict-Transport-Security` (HSTS, 1 year) alongside AVLedger's built-in strict **Content-Security-Policy** (`script-src 'self'`), `Permissions-Policy`, and `Cross-Origin-Opener-Policy` headers.
- **Optional 2FA (TOTP Authenticator)**: users can opt in anytime from **Settings** (compatible with Google Authenticator, Apple Passwords, Bitwarden, 1Password, Aegis, Authy — includes 8 single-use recovery codes). If a user loses both their device and recovery codes, an Admin can disable their 2FA from **Admin Console → Users & Roles → `RESET 2FA`**.
- **Demo Sandbox Account (`DEMO_ENABLED`)**: disabled (`false`) by default for private self-hosted deployments *(blocks `demo` logins, invalidates existing `demo` sessions, disables `/api/admin/demo/reset`, and hides demo UI elements)*. Set `DEMO_ENABLED=true` only if you want a public `demo`/`demo` sandbox (auto-seeded and reset every `DEMO_RESET_HOURS`).
- **Self-Registration (`REGISTRATION_MODE`)**:
  - `closed` *(default)*: admin creates all accounts.
  - `invite`: users register with an invite code or direct link (`/?invite=AVL-XXXX-XXXX`) generated in **Admin Console → Invites**.
  - `approval`: users request an account (`PENDING`) and an Admin approves/rejects in 1 click from **Admin Console → Users & Roles**.
  - `open`: instant sign-up *(recommended with `MAX_USERS`, e.g. `MAX_USERS=50`)*.
- **Admin / Privacy Contact Email (`ADMIN_EMAIL`)**: optional support & privacy contact email shown in Settings, the mobile `MORE` drawer, and the built-in GDPR Privacy Notice *(hidden automatically when left blank — use a dedicated alias like `privacy@example.com` for public instances)*.
- **Privacy & GDPR Notice (`PRIVACY_CONTROLLER`, `PRIVACY_HOSTING`, `PRIVACY_URL`)**: optional variables that customize the built-in trilingual (`IT`/`EN`/`ES`) Privacy & Data modal accessible from Login, Sign-Up, and Settings:
  - `PRIVACY_CONTROLLER`: instance operator / Data Controller name (e.g. `AVLedger Community Instance`).
  - `PRIVACY_HOSTING`: server region / infrastructure provider (e.g. `European Union (Germany) · Hetzner Cloud`).
  - `PRIVACY_URL`: optional external `https://...` Privacy Policy page (when set, clicking the Privacy link opens it in a new tab; when blank, AVLedger shows the built-in modal automatically populated with `ADMIN_EMAIL` and `BACKUP_RETENTION_DAYS`).
  - Users can also export their entire archive (`.ZIP`) or permanently delete their own account (including disk attachments) directly from **Settings → Privacy & Account (GDPR)**.
- **Automatic SQLite Backups**: `BACKUP_INTERVAL_HOURS=24`, `BACKUP_RETENTION_DAYS=14`, `BACKUP_DIR=/app/data/backups`.
- **Photo & PDF Attachments**: `ATTACHMENTS_DIR=/app/data/attachments` (stored inside the persistent `avledger_data` volume for Notes, Certs, and Tooling), `MAX_ATTACHMENT_MB=10` (clamped `1`–`50` MB; uploads are disabled on the public `demo` account).

---`

## 5. Full Instance Backup, S3 Cloud Backup & Restore

AVLedger supports **three complementary backup layers**: fast local SQLite snapshots (`.db`), 1-click **Full Instance `.ZIP` archives** (database + all PDF/photo attachments), and optional **automatic S3 Cloud Backup** with client-side AES-256 encryption.

### Method A — Local Snapshots & Full `.ZIP` Backup/Restore *(1-Click Web UI)*
1. Sign in as **Admin** → open **Admin Console (`/admin`)** → **Backup & Restore**.
2. Choose what to back up:
   - **`↓ FULL BACKUP (.ZIP)`** *(recommended for off-site copies)*: downloads a single consistent archive containing `manifest.json`, a compacted `VACUUM INTO` copy of `avledger.db` (with cloud secrets stripped), and all physical PDF/photo files referenced by Notes, Certs, and Tooling.
   - **`+ CREATE DB SNAPSHOT`** / **`↓ DB ONLY (.DB)`**: fast SQLite-only backup without physical attachments.
3. To restore: click **`↺ RESTORE`** next to any local snapshot, or click **`↑ RESTORE (.ZIP / .DB)`** to upload a `.zip`, encrypted `.zip.enc`, or `.db` file (up to 500 MB, streamed directly via the persistent volume without filling `/tmp`).
4. AVLedger validates SQLite integrity and attachment magic bytes **before** modifying live data, automatically creates a **`PRE-RESTORE`** safety snapshot, preserves your active Admin session and live S3 settings, and reloads module policies live without restarting the container.

---

### Method B — Automatic Off-Site Cloud Backup (S3 / R2 / B2 / Garage / MinIO)

Built natively into AVLedger in pure Go (AWS Signature V4, path-style URLs, zero external sidecars), **disabled by default** and configurable entirely from **Admin Console → Backup & Restore → Cloud Backup**.

#### What it does
- Automatically builds a **Full Instance `.ZIP`** (`avledger.db` + all referenced Notes/Certs/Tooling attachments) on your chosen schedule (default every `24` hours).
- Optionally encrypts the archive **client-side** before upload using streaming chunked **AES-256-GCM + scrypt** (`.zip.enc`), so neither your cloud provider nor anyone with bucket access can read your data.
- Automatically prunes older remote archives, keeping the latest **`N` backups** (default `14`).
- Strips S3 credentials and encryption passphrases from exported `avledger.db` snapshots so cloud backups never leak their own keys.

#### Provider Setup Reference

Create a dedicated private bucket (e.g. `avledger-backups`) and an API key scoped **only** to that bucket (`ListBucket`, `GetObject`, `PutObject`, `DeleteObject`):

| Provider | Type | Endpoint URL Example | Region | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Cloudflare R2** | Managed *(10 GB free)* | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` | `auto` | Create an **R2 API Token** with *Object Read & Write* scoped to your bucket only. |
| **Backblaze B2** | Managed *(10 GB free)* | `https://s3.eu-central-003.backblazeb2.com` | `eu-central-003` | Match the region in your bucket's S3 Endpoint; use a bucket-restricted **Application Key**. |
| **Hetzner / Scaleway / AWS S3** | Managed | `https://fsn1.your-objectstorage.com` | `fsn1` | Use your regional S3 endpoint (e.g. `https://s3.eu-central-1.amazonaws.com` / `eu-central-1` for AWS). |
| **Garage** | **FOSS Self-Hosted** *(AGPL-3.0)* | `http://garage:3900` *(or `https://s3.example.com`)* | `garage` | Set `Region` to match `s3_api.s3_region` in `garage.toml`; grant `--read --write` on the bucket. Works over Docker network, LAN, or Tailscale. |
| **MinIO / SeaweedFS** | **FOSS Self-Hosted** | `http://minio:9000` *(or `https://s3.example.com`)* | `us-east-1` | Create a dedicated access key with read/write policy restricted to `avledger-backups`. Both `http://` (LAN/VPN) and `https://` are supported. |

#### Step-by-Step Configuration
1. Open **Admin Console → Backup & Restore → ☁ Automatic Cloud Backup**.
2. Click one of the quick **Preset** buttons (`Cloudflare R2`, `Backblaze B2`, `Hetzner / S3`, `Garage`, or `MinIO`) to pre-fill the region and endpoint format.
3. Fill in **Endpoint URL**, **Bucket**, **Access Key ID**, **Secret Access Key**, **Folder Prefix** (default `avledger/`), **Interval (hours)**, and **Keep Last N Backups**.
4. *(Recommended)* Enter an **AES-256 Encryption Passphrase** and store it in your password manager — **without this passphrase, `.zip.enc` archives cannot be decrypted**.
5. Click **`⚡ TEST CONNECTION`** to verify credentials and bucket access.
6. Check **Enable scheduled automatic S3 Cloud backups**, click **`💾 SAVE SETTINGS`**, and run your first test upload with **`☁ BACKUP TO CLOUD NOW`**.

#### Disaster Recovery on a Fresh Server (1-Click Cloud Restore)
1. Deploy a fresh AVLedger container (`docker compose up -d`) and sign in as `admin` (`admin` / `admin`).
2. Go to **Admin Console → Backup & Restore → ☁ Automatic Cloud Backup**, enter your S3 Endpoint, Bucket, Region, Prefix, Access Key, and Secret Key, then click **`💾 SAVE SETTINGS`**.
3. Your remote archives appear immediately under **Backups Stored in S3 Bucket**.
4. Click **`↺ RESTORE`** on the desired backup (entering your AES-256 passphrase if encrypted) — AVLedger downloads, decrypts, validates, and restores the entire database **plus all PDF/photo attachments** live.

> **GDPR Note for Public EU Instances:** When enabling Cloud Backup on a multi-user instance in the EU, choose an **EU bucket region** (e.g., Cloudflare R2 EU jurisdiction, Backblaze B2 EU Central, Hetzner Germany, or a self-hosted Garage/MinIO node in the EU), enable **AES-256-GCM encryption**, and optionally mention the backup storage provider in `PRIVACY_HOSTING`. AVLedger's built-in Privacy Notice automatically discloses active off-site backup rotation and encryption status without exposing any bucket or credential details.

---

### Method C — Manual CLI Restore *(Emergency / Stopped Container)*
1. Locate your Docker volume path:
   ```bash
   docker volume inspect avledger_data --format '{{.Mountpoint}}'
   ```
2. Stop the container:
   ```bash
   docker stop avledger
   ```
3. Replace the database **and always delete `-wal` and `-shm`** (critical for SQLite WAL mode), preserving `10001:10001` ownership:
   ```bash
   cd <VOLUME_MOUNTPOINT>
   cp avledger.db avledger.db.pre_restore
   rm -f avledger.db-wal avledger.db-shm
   cp backups/avledger_auto_YYYY-MM-DD_HHMMSS.db avledger.db
   chown -R 10001:10001 .
   ```
   *(If restoring from an unencrypted Full `.ZIP` offline, also extract `attachments/*` into `<VOLUME_MOUNTPOINT>/attachments/` and run `chown -R 10001:10001 .`.)*
4. Start the container and verify health:
   ```bash
   docker start avledger
   curl http://localhost:8090/api/health
   ```

### Method D — Per-User Account Migration (`.ZIP` Bundle, No Admin Required)
Any individual user can move their entire archive (Profile, Logbook, Fleet, Assessors, Notes & Ref, **all photo/PDF attachments**, Certs, Tooling, and Roster) from one AVLedger server to another directly from **Settings → Data Portability & Account Migration**:
1. On the source server, click **Migration Bundle (`.ZIP`)** (optionally checking *Include shared Organization Notes, Attachments & Tooling*).
2. On the new AVLedger server, upload the `.ZIP` bundle (or a standalone `.JSON` export) in the **Import / Migrate** box, review the live dry-run preview, choose **Merge** (skips duplicates) or **Replace**, and click **Run Migration**. Inter-note hyperlinks `(note:ID)` are remapped automatically.

---

## 6. Self-Hosted Push Notifications (`ntfy` / `Gotify` / `Telegram` / `Discord` / `Webhook`)

AVLedger includes a pure-Go push notification engine with **zero external dependencies or SaaS accounts required**, split into two independent channels:

1. **Per-User Deadline Alerts** (**Settings → Push Deadline Alerts**):
   - Evaluates enabled accounts every **6 hours** and sends a single deduplicated digest covering:
     - **Certs & AML** (`30d` / `14d` / `7d` / `1d` / `expired`, respecting each item's `warn_days`),
     - **Calibrated Tooling** (personal tools + shared tools in the user's organizations),
     - **EASA `6/24M` Recency** (monthly reminder when active months in the last 24 months drop below 6).
   - Disabled automatically on the public `demo` account.
2. **Real-Time Admin System & Security Alerts** (**Admin Console → Security & Audit → Real-Time Admin Push Alerts**):
   - Streams directly from the Audit engine to alert the administrator immediately on:
     - **`CRIT` events** (rate-limit bursts, failed S3 cloud backups, unexpected HTTP `5xx` / panics — with a 60s per-action anti-flood cooldown),
     - **New user registrations pending approval** (`REGISTER_PENDING`),
     - **Optional confirmation on successful S3 cloud uploads** (`CLOUD_UPLOAD`).

### Provider Setup Reference

| Provider | Endpoint / Target | Secret / Token | Notes |
| :--- | :--- | :--- | :--- |
| **`ntfy`** *(Recommended)* | Topic URL: `https://ntfy.sh/<secret-topic>` or self-hosted `http://ntfy/avledger-admin` | Optional Bearer token (`tk_...`) | Uses dynamic `Priority` (`3`/`4`/`5`) and `Tags` (`airplane`, `warning`, `rotating_light`). Use a hard-to-guess topic name on public `ntfy.sh`. |
| **`Gotify`** | Server URL: `https://gotify.example.com` or `http://gotify:80` | **App Token** (sent via `X-Gotify-Key`) | Appends `/message` automatically; maps severity to priority `5`/`6`/`8`. |
| **`Telegram`** | **Chat ID** (e.g. `123456789` or `-100...` for groups) | **Bot Token** from `@BotFather` (`123456:ABC...`) | Send `/start` to your bot first; bot token is redacted from logs and error messages. |
| **`Discord`** | Channel **Webhook URL** (`https://discord.com/api/webhooks/...`) | *(not needed)* | Sends color-coded embeds (cyan `INFO`, amber `WARN`, red `CRIT`). |
| **`Generic Webhook`** | Any HTTPS (or Admin LAN HTTP) URL | Optional Bearer token | `POST application/json` with `{ "app": "AVLedger", "event", "severity", "title", "message", "timestamp" }`. |

### Security, SSRF Guard & Backup Hygiene
- **Anti-SSRF protection for standard users**: Non-admin accounts may only configure public **`https://`** endpoints. Loopback, RFC1918 private LANs, cloud metadata (`169.254.0.0/16`), CGNAT (`100.64.0.0/10`), `.local`/`.internal` hostnames, HTTP redirects, and connect-time DNS rebinding resolutions are blocked.
- **Admin LAN / Docker support**: Admin push alerts (and admin accounts) can reach local `http://` containers on the same Docker network, LAN, or Tailscale (e.g. a sidecar `binwiederhier/ntfy` or `gotify/server` container).
- **Backup hygiene**: Tokens are write-only in the UI (`has_secret: true` only; never sent back to browsers). `admin_notify_config` is wiped with `PRAGMA secure_delete = ON` from exported database snapshots and preserved across restores.

---

## 7. Troubleshooting

| Issue / Error | Cause | Fix |
| :--- | :--- | :--- |
| `pull access denied for avledger, repository does not exist` | Compose/Portainer tried to pull local image `avledger:latest` from Docker Hub. | Either use `image: ghcr.io/penaz89/avledger:latest` (public GHCR image), **or** for local builds keep `pull_policy: never` and set Portainer's *"Re-pull image"* to **OFF**. |
| `listing workers for Build ... http2: frame too large` | `build: .` enabled inside Portainer Web Editor (known Portainer BuildKit HTTP/2 vs HTTP/1.1 issue). | Keep `# build: .` commented in Portainer stacks; either pull from `ghcr.io/penaz89/avledger:latest` or run `docker build -t avledger:latest .` via SSH on the host first. |
| `attempt to write a readonly database` on startup | Data volume or host bind-mount is owned by `root` while the container runs as non-root `10001:10001`. | Run once: `docker run --rm -v avledger_data:/app/data alpine:3.21 chown -R 10001:10001 /app/data`. |
| Temp file write error during live backup/restore | Container runs with `read_only: true` without writable `/tmp`. | Keep `tmpfs: - /tmp:size=128m,mode=1777` in `docker-compose.yml`. |
| Mobile PWA still displays old assets after update | Service Worker caches static assets by `main.AppVersion`. | Reload or close and reopen the PWA after deploying a new version tag. |
| S3 Cloud Backup returns `SignatureDoesNotMatch` or `RequestTimeTooSkewed` | Wrong `Region` (e.g. Garage requires the exact `s3_region` from `garage.toml`; R2 requires `auto`), wrong Secret Key, or host clock drift > 15 min. | Verify host NTP time sync, double-check Region & keys, and test with **`⚡ TEST CONNECTION`**. |
| Restoring a `.zip.enc` archive fails with wrong passphrase | The archive was encrypted with a different AES-256 passphrase than the one entered or currently saved. | Enter the exact passphrase that was active when that specific `.zip.enc` archive was created. |
| Standard user push test fails with `HTTPS pubblico` / `protezione SSRF` error | Non-admin accounts cannot target `http://`, localhost, `.local`, or private LAN/Docker IPs (SSRF guard). | Use a public `https://` endpoint (e.g. reverse-proxied `https://ntfy.example.com/...`, `https://ntfy.sh/...`, Telegram, or Discord). Admin alerts in **Admin Console → Security & Audit** support internal Docker/LAN `http://` endpoints directly. |
