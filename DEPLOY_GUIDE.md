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
- **Note Photo & PDF Attachments**: `ATTACHMENTS_DIR=/app/data/attachments` (stored inside the persistent `avledger_data` volume), `MAX_ATTACHMENT_MB=10` (clamped `1`–`50` MB; uploads are disabled on the public `demo` account).

---

## 5. Database Backup & Restore

### Method A — Web UI *(Recommended, 1-Click)*
1. Sign in as **Admin** → open **Admin Console (`/admin`)** → **Backup & Restore**.
2. Click **`↺ RESTORE`** next to a saved snapshot, or **`↑ RESTORE FROM .DB FILE`** to upload a `.db` file.
3. AVLedger runs `PRAGMA integrity_check`, creates an automatic **`PRE-RESTORE`** safety snapshot, and restores live without restarting the container.

### Method B — Manual CLI Restore *(Emergency / Stopped Container)*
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
4. Start the container and verify health:
   ```bash
   docker start avledger
   curl http://localhost:8090/api/health
   ```

### Method C — Per-User Account Migration (`.ZIP` Bundle, No Admin Required)
Any individual user can move their entire archive (Profile, Logbook, Fleet, Assessors, Notes & Ref, **all photo/PDF attachments**, Certs, Tooling, and Roster) from one AVLedger server to another directly from **Settings → Data Portability & Account Migration**:
1. On the source server, click **Migration Bundle (`.ZIP`)** (optionally checking *Include shared Organization Notes, Attachments & Tooling*).
2. On the new AVLedger server, upload the `.ZIP` bundle (or a standalone `.JSON` export) in the **Import / Migrate** box, review the live dry-run preview, choose **Merge** (skips duplicates) or **Replace**, and click **Run Migration**. Inter-note hyperlinks `(note:ID)` are remapped automatically.

---

## 6. Troubleshooting

| Issue / Error | Cause | Fix |
| :--- | :--- | :--- |
| `pull access denied for avledger, repository does not exist` | Compose/Portainer tried to pull local image `avledger:latest` from Docker Hub. | Either use `image: ghcr.io/penaz89/avledger:latest` (public GHCR image), **or** for local builds keep `pull_policy: never` and set Portainer's *"Re-pull image"* to **OFF**. |
| `listing workers for Build ... http2: frame too large` | `build: .` enabled inside Portainer Web Editor (known Portainer BuildKit HTTP/2 vs HTTP/1.1 issue). | Keep `# build: .` commented in Portainer stacks; either pull from `ghcr.io/penaz89/avledger:latest` or run `docker build -t avledger:latest .` via SSH on the host first. |
| `attempt to write a readonly database` on startup | Data volume or host bind-mount is owned by `root` while the container runs as non-root `10001:10001`. | Run once: `docker run --rm -v avledger_data:/app/data alpine:3.21 chown -R 10001:10001 /app/data`. |
| Temp file write error during live backup/restore | Container runs with `read_only: true` without writable `/tmp`. | Keep `tmpfs: - /tmp:size=128m,mode=1777` in `docker-compose.yml`. |
| Mobile PWA still displays old assets after update | Service Worker caches static assets by `main.AppVersion`. | Reload or close and reopen the PWA after deploying a new version tag. |
