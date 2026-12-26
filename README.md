# Remote Agents Workstation (Ubuntu 24.04 + Desktop UI + Prompt API + CI/CD Evals)

Single Ubuntu 24.04 Docker workstation for both:
- **Interactive remote desktop** in any browser (`noVNC` on `:6080`) with 8 GUI apps: **Hermes Desktop**, **ChatGPT (Codex)**, **Claude Desktop**, **Grok Bot**, **Google Chrome**, **Muse**, **Antigravity**, and **Antigravity IDE**
- **Multi-instance support** on Mac Studio / Linux (isolated volumes, logins, ports, and optional Mac folder/SSD mount from one shared image)
- **Automated CI/CD evals & prompt API** via **Hermes API Server** (`:8642`), **Playwright** (`/home/dev/eval-scripts` → `/home/dev/eval-results`), and optional **Cloudflare R2** (`rclone` at `/home/dev/shared`)

## Quick Start on Mac (Interactive Wizard)

```bash
chmod +x run_on_mac.sh
./run_on_mac.sh
```

Prompts for instance name, mandatory Mac folder/SSD to mount (`/home/dev/host-disk`), login password, free ports, and optional Cloudflare R2 credentials — then starts the container and opens the Desktop UI.

## Quick Start (Manual)

```bash
cp .env.example .env
# Edit .env with strong passwords and API_SERVER_KEY (>= 16 chars)
docker compose up -d --build
```

Open:
- **Desktop UI (browser):** `http://127.0.0.1:6080/vnc.html?autoconnect=true&resize=scale`
- **Hermes Web UI:** `http://127.0.0.1:9120`
- **Hermes Prompt API:** `http://127.0.0.1:8642/v1/chat/completions` (`Authorization: Bearer $API_SERVER_KEY`)

## Multi-Instance + Optional Mac Disk Mount

Run as many isolated instances as you want (`work`, `evals`, `research`, etc.) — each gets its own Chrome, ChatGPT, Claude, Grok Bot, Hermes volumes, and ports:

```bash
chmod +x instance.sh
./instance.sh up work                                  # auto-assigns 6081, 9121, 8643
./instance.sh up evals --disk /Volumes/MySSD/evaldata  # mounts Mac folder/SSD at /home/dev/host-disk
./instance.sh list                                     # view all instances, URLs, and ports
./instance.sh down work                                # stop without losing saved logins
```

You can also set `HOST_DISK_DIR=/path/on/mac` or `HOST_WORKSPACE_DIR=/path/on/mac` directly in `.env` or `.env.<name>`.

## Run Playwright Evals (Local or CI/CD)

```bash
chmod +x run-evals.sh
./run-evals.sh              # runs default instance, collects eval-results, shuts down
./run-evals.sh evals        # runs against the 'evals' instance
```

## Cloudflare R2 Shared Disk (Optional)

Fill `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` in `.env` — on boot the container mounts your bucket at `/home/dev/shared` via `rclone`.

## Remote VPS Deployment (Contabo / Ubuntu)

Keep ports bound to `127.0.0.1` in `compose.yaml` and tunnel from your Mac:

```bash
ssh -L 6080:127.0.0.1:6080 -L 9120:127.0.0.1:9120 -L 8642:127.0.0.1:8642 root@YOUR_VPS_IP
```

> Note: `Muse` uses the open-source [`nordicnode/muse-linux`](https://github.com/nordicnode/muse-linux) Electron wrapper around `muse.ai`. All other apps are downloaded directly from their official vendor distributions during `docker compose build`.
