# RACE — Remote Agent Compute Engine

**RACE** is a single Ubuntu 24.04 Docker workstation built for two workflows:

1. **Interactive browser desktop (`:6080`)** — run GUI coding & AI agent apps locally on Mac (including multi-instance on Mac Studio) or remotely on a cloud VPS (Contabo, AWS, Hetzner).
2. **Automated CI/CD & Prompt API (`:8642`)** — invoke Playwright evals or prompt-driven desktop automation (`computer_use`) via HTTP API, collect screenshots and JSON results, and shut down cleanly.

---

## Included Applications & Runtime

**8 GUI Desktop Icons** (`linux/arm64` & `linux/amd64`):
- **Hermes Desktop** — native Electron app with built-in `<webview>` preview browser (+ **Hermes Web UI** on `:9120`)
- **ChatGPT (Codex UI)** — official OpenAI Linux desktop app (+ `codex` CLI)
- **Claude** — official Anthropic Claude Desktop app with Chat, Cowork, Claude Code & live preview (+ `claude` CLI)
- **Grok Bot** — official Grok Bot desktop app
- **Google Chrome** — `google-chrome-stable` on `amd64` (Playwright Chrome for Testing on `arm64`)
- **Muse** — `muse.ai` desktop app via [`nordicnode/muse-linux`](https://github.com/nordicnode/muse-linux)
- **Antigravity** — official Google Antigravity App
- **Antigravity IDE** — official Google Antigravity IDE

**Automation & Storage:**
- **Hermes Prompt HTTP API (`:8642`):** OpenAI-compatible `/v1/chat/completions`, `/v1/responses`, `/v1/runs` with `computer_use` (`DISPLAY=:1`) and `browser_exec`.
- **Playwright:** Global Node Playwright + Chromium pre-installed; runs `./eval-scripts` on `DISPLAY=:1` and writes artifacts to `./eval-results`.
- **Cloudflare R2 (`rclone` + FUSE):** Optional cloud drive mounted at `/home/dev/shared`.
- **Optional Browser Audio (`:6090`):** Off by default (`ENABLE_AUDIO=false`, zero overhead); on-demand PulseAudio MP3 stream when enabled.

---

## 1. Quick Start on Mac (Interactive Wizard)

```bash
chmod +x run_on_mac.sh
./run_on_mac.sh
```

Walks you through:
1. Instance name (`default`, `work`, `evals`, etc.)
2. Mandatory Mac folder or external SSD to mount at `/home/dev/host-disk`
3. Login password (protects noVNC Desktop, Hermes Web UI, and Linux user `dev`)
4. Auto-assigned non-colliding ports + generated `API_SERVER_KEY`
5. Optional browser audio (`y/N`), Mac native Ollama/llama.cpp URL (`OLLAMA_HOST`), and Cloudflare R2 mount

---

## 2. Multi-Instance (Mac Studio / Linux)

Run isolated workspaces from the single shared `remote-agents-setup:latest` image — each instance keeps separate Chrome, ChatGPT, Claude, Grok Bot, and Hermes logins and volumes:

```bash
chmod +x instance.sh
./instance.sh up work                                  # ports 6081, 9121, 8643, 6091
./instance.sh up evals --disk /Volumes/MySSD/evaldata  # mounts Mac folder/SSD at /home/dev/host-disk
./instance.sh list                                     # show all instances, URLs, and ports
./instance.sh down work                                # stop instance without losing logins
```

When ready, open the printed Desktop URL in Chrome (`Install app` icon in address bar) or Safari (`File → Add to Dock`) to get one standalone Mac Dock app per instance (`RACE - <instance>`).

---

## 3. Deploy Directly to Contabo VPS (Interactive Script)

```bash
chmod +x deploy_contabo.sh
./deploy_contabo.sh
```

Prompts for your Contabo IP, SSH user/key, login password, optional browser audio, and optional Cloudflare R2 credentials — then installs Docker on the VPS, syncs the repo + `.env`, locks `ufw` to SSH, builds/starts the container, and prints your Mac SSH tunnel command.

<details>
<summary>Manual VPS setup (without deploy_contabo.sh)</summary>

```bash
cp .env_example .env
# Edit .env with strong passwords and API_SERVER_KEY (>= 16 chars)
docker compose up -d --build
```

Keep ports bound to `127.0.0.1` in `compose.yaml` and connect over SSH tunnel (or Tailscale):

```bash
ssh -L 6080:127.0.0.1:6080 -L 9120:127.0.0.1:9120 -L 8642:127.0.0.1:8642 -L 8700:127.0.0.1:8700 root@YOUR_VPS_IP
```

</details>

---

## 4. Playwright Evals & Prompt API (CI/CD)

Each eval lives in its own folder under `eval-scripts/` with a `run.mjs`, `run.js`, `run.py`, or `run.sh` entrypoint, listed in `eval-scripts/main.mjs`:

```text
eval-scripts/
  main.mjs               # script registry + writes eval-results/summary.json
  verify-desktop/
    run.mjs              # sample Playwright eval (Node, Python, or Bash)
```

Run all evals (or one folder by name) and tear down cleanly:

```bash
chmod +x run-evals.sh
./run-evals.sh                      # runs all folders listed in eval-scripts/main.mjs
./run-evals.sh default verify-desktop  # runs a single eval folder
./run-evals.sh evals                # runs against the 'evals' instance
```

Invoke async eval/agent jobs via **Postman** (`:8700`):

### Step 1 — Trigger Job (`POST http://127.0.0.1:8700/jobs`)
- **Headers:** `Authorization: Bearer <API_SERVER_KEY>`, `Content-Type: application/json`
- **Body (raw JSON) — all eval folders + goal + prompt:**

```json
{
  "eval_tests": "*",
  "goal": "Verify desktop apps and login screens load cleanly",
  "prompt": "Capture screenshots and check all services",
  "run_hermes": false,
  "params": {
    "target_url": "https://example.com"
  }
}
```

- **Or run specific eval folders:**

```json
{
  "eval_tests": "verify-desktop, verify-desktop2",
  "goal": "Check primary and secondary flows",
  "prompt": "Verify both desktop checks"
}
```

Returns `202 Accepted` immediately with `"job_id"`, `"status_url"`, and `"artifacts_url"`.

### Step 2 — Poll Status / Download Zipped Artifacts (`GET http://127.0.0.1:8700/jobs/<job_id>/artifacts`)
- **While active/running:** Returns `202 Accepted` JSON (`{"status": "running", "active": true, "message": "Job is still active and running"}`).
- **When complete:** Returns `200 OK` `application/zip` (`<job_id>-artifacts.zip` with `summary.json`, screenshots, logs, and `job.json` — use Postman **Send and Download**).
- Check JSON status only via `GET http://127.0.0.1:8700/jobs/<job_id>`. *(Synchronous `POST /run` is also kept.)*

```bash
# 1. Start job
curl -X POST http://127.0.0.1:8700/jobs \
  -H "Authorization: Bearer $API_SERVER_KEY" \
  -H "Content-Type: application/json" \
  -d '{"eval_tests": "*", "goal": "Verify desktop", "prompt": "Run all eval checks"}'

# 2. Poll / download zip once complete
curl -L -OJ -H "Authorization: Bearer $API_SERVER_KEY" \
  http://127.0.0.1:8700/jobs/<job_id>/artifacts
```

Manual-only Azure DevOps pipeline is included at `azure-pipelines.yml` (`trigger: none`, `pr: none`).

---

## 5. Ports & Services

| Port (`127.0.0.1`) | Service | Auth |
|---|---|---|
| `6080` | Browser Desktop UI (noVNC) | `VNC_PASSWORD` (first 8 chars) |
| `9120` | Hermes Web UI | `HERMES_WEBAPP_USER` / `HERMES_WEBAPP_PASS` |
| `8642` | Hermes Prompt HTTP API | `Authorization: Bearer <API_SERVER_KEY>` |
| `8700` | RACE Eval Runner API (`POST /run`) | `Authorization: Bearer <API_SERVER_KEY>` |
| `6090` | Desktop + Browser Audio wrapper (if `ENABLE_AUDIO=true`) | `VNC_PASSWORD` inside noVNC |
| `5900` | Native VNC | `VNC_PASSWORD` |

---

## 6. Security Notes

- Never commit `.env` or `.env.*` (`.gitignore` and `.dockerignore` exclude them).
- Replace placeholder passwords in `.env_example` before running on any remote server.
- Keep all ports bound to `127.0.0.1` and access remote servers only via SSH tunnel or Tailscale.
- **Native Ollama on Mac:** Run `OLLAMA_HOST=0.0.0.0:11434 ollama serve` on macOS and set `OLLAMA_HOST=http://host.docker.internal:11434` in `.env` so containers use Apple Silicon Metal GPU without running Ollama inside Docker.

## License

MIT — see [LICENSE](LICENSE). Proprietary desktop applications are downloaded directly from their official vendors during `docker compose build`; `Muse` uses the open-source [`nordicnode/muse-linux`](https://github.com/nordicnode/muse-linux) wrapper.
