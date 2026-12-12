# AVLedger — Self-Hosting & Portainer Deployment Guide

Practical step-by-step guide to deploy, update, back up, and troubleshoot **AVLedger (V3.x)** using Docker Compose or Portainer.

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

## 3. Upgrading from Pre-3.0 Docker Volumes *(One-Time Step)*

Starting with **V3.0.0**, the container runs strictly as non-root **`10001:10001`** with a read-only root filesystem (`read_only: true` + `tmpfs /tmp`).
- **Fresh installations** work automatically.
- **Existing `avledger_data` volumes** previously created as `root` need this one-time ownership fix before starting V3.x:

```bash
docker run --rm -v avledger_data:/app/data alpine:3.21 chown -R 10001:10001 /app/data
```

---

## 4. Key Configuration Variables

- **HTTPS / Reverse Proxy** *(Nginx Proxy Manager, Traefik, Caddy, Cloudflare Tunnel)*: set `COOKIE_SECURE=true`.
- **Disable Demo Account completely**: set `DEMO_ENABLED=false` *(blocks `demo` logins, invalidates existing `demo` sessions, disables `/api/admin/demo/reset`, and hides demo UI elements)*.
- **Self-Registration (`REGISTRATION_MODE`)**:
  - `closed` *(default)*: admin creates all accounts.
  - `invite`: users register with an invite code or direct link (`/?invite=AVL-XXXX-XXXX`) generated in **Admin Console → Invites**.
  - `approval`: users request an account (`PENDING`) and an Admin approves/rejects in 1 click from **Admin Console → Users & Roles**.
  - `open`: instant sign-up *(recommended with `MAX_USERS`, e.g. `MAX_USERS=50`)*.
- **Admin Support Email (`ADMIN_EMAIL`)**: optional support email shown to logged-in users in Settings and the mobile `MORE` drawer (hidden automatically when left blank).
- **Automatic SQLite Backups**: `BACKUP_INTERVAL_HOURS=24`, `BACKUP_RETENTION_DAYS=14`, `BACKUP_DIR=/app/data/backups`.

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

---

## 6. Troubleshooting

| Issue / Error | Cause | Fix |
| :--- | :--- | :--- |
| `pull access denied for avledger, repository does not exist` | Compose/Portainer tried to pull local image `avledger:latest` from Docker Hub. | Either use `image: ghcr.io/penaz89/avledger:latest` (public GHCR image), **or** for local builds keep `pull_policy: never` and set Portainer's *"Re-pull image"* to **OFF**. |
| `listing workers for Build ... http2: frame too large` | `build: .` enabled inside Portainer Web Editor (known Portainer BuildKit HTTP/2 vs HTTP/1.1 issue). | Keep `# build: .` commented in Portainer stacks; either pull from `ghcr.io/penaz89/avledger:latest` or run `docker build -t avledger:latest .` via SSH on the host first. |
| `attempt to write a readonly database` after upgrading to V3.x | Existing `avledger_data` volume still owned by `root` while V3.x runs as `10001:10001`. | Run once: `docker run --rm -v avledger_data:/app/data alpine:3.21 chown -R 10001:10001 /app/data`. |
| Temp file write error during live backup/restore | Container runs with `read_only: true` without writable `/tmp`. | Keep `tmpfs: - /tmp:size=128m,mode=1777` in `docker-compose.yml`. |
| Mobile PWA still displays old assets after update | Service Worker caches static assets by `main.AppVersion`. | Reload or close and reopen the PWA after deploying a new version tag. |
