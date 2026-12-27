#!/usr/bin/env bash
set -euo pipefail

# Ensure mounted volumes exist and are owned by dev
for d in /home/dev/workspace /home/dev/shared /home/dev/eval-scripts /home/dev/eval-results /home/dev/.hermes /home/dev/.claude /home/dev/.codex /home/dev/.grokbot /home/dev/.config/rclone /home/dev/.config/google-chrome /home/dev/.vnc; do
  mkdir -p "$d"
  if [ "$(stat -c '%u' "$d" 2>/dev/null || echo 0)" != "1000" ]; then
    chown -R dev:dev "$d" 2>/dev/null || true
  fi
done

# Persist Claude Code state file inside the mounted .claude volume
if [ ! -L /home/dev/.claude.json ]; then
  if [ -f /home/dev/.claude.json ]; then
    mv /home/dev/.claude.json /home/dev/.claude/.claude.json
  fi
  ln -sfn /home/dev/.claude/.claude.json /home/dev/.claude.json
  chown -h dev:dev /home/dev/.claude.json
fi

# Require explicit VNC and Hermes Webapp passwords (fail closed)
: "${VNC_PASSWORD:?VNC_PASSWORD must be set in .env}"
: "${HERMES_WEBAPP_PASS:?HERMES_WEBAPP_PASS must be set in .env}"
WEBAPP_USER="${HERMES_WEBAPP_USER:-admin}"

# Set VNC password (VNC protocol uses up to 8 characters)
x11vnc -storepasswd "${VNC_PASSWORD:0:8}" /home/dev/.vnc/passwd >/dev/null
chown dev:dev /home/dev/.vnc/passwd
chmod 600 /home/dev/.vnc/passwd

# Set Linux user password if provided
if [ -n "${DEV_PASSWORD:-}" ]; then
  if command -v chpasswd >/dev/null 2>&1; then
    printf 'dev:%s\n' "$DEV_PASSWORD" | chpasswd
  elif command -v usermod >/dev/null 2>&1 && command -v openssl >/dev/null 2>&1; then
    usermod -p "$(openssl passwd -6 "$DEV_PASSWORD")" dev
  fi
fi

# Configure XFCE desktop icons (clean grid, trusted launchers, hide system icons) on startup
mkdir -p /home/dev/.config/autostart /home/dev/.config/xfce4/desktop
if [ ! -f /home/dev/.config/xfce4/desktop/icons.screen0-1424x857.rc ]; then
cat << 'EOF' > /home/dev/.config/xfce4/desktop/icons.screen0-1424x857.rc
[xfdesktop-version-4.10.3+-rcfile_format]
4.10.3+=true

[/home/dev/Desktop/hermes.desktop]
row=0
col=0

[/home/dev/Desktop/chatgpt.desktop]
row=1
col=0

[/home/dev/Desktop/claude.desktop]
row=2
col=0

[/home/dev/Desktop/grok-bot.desktop]
row=3
col=0

[/home/dev/Desktop/google-chrome.desktop]
row=0
col=1

[/home/dev/Desktop/muse.desktop]
row=1
col=1

[/home/dev/Desktop/antigravity.desktop]
row=2
col=1

[/home/dev/Desktop/antigravity-ide.desktop]
row=3
col=1
EOF
ln -sfn /home/dev/.config/xfce4/desktop/icons.screen0-1424x857.rc /home/dev/.config/xfce4/desktop/icons.screen.latest.rc
fi
chown -R dev:dev /home/dev/.config/xfce4
cat << 'EOF' > /home/dev/.config/autostart/desktop-polish.desktop
[Desktop Entry]
Type=Application
Name=Desktop Polish
Exec=/bin/bash -lc 'sleep 2; for f in /home/dev/Desktop/*.desktop; do gio set "$f" metadata::trusted true 2>/dev/null || true; done; xfconf-query -c xfce4-desktop -p /desktop-icons/file-icons/show-home -n -t bool -s false 2>/dev/null || true; xfconf-query -c xfce4-desktop -p /desktop-icons/file-icons/show-filesystem -n -t bool -s false 2>/dev/null || true; xfconf-query -c xfce4-desktop -p /desktop-icons/file-icons/show-trash -n -t bool -s false 2>/dev/null || true; xfdesktop --reload 2>/dev/null || true'
Hidden=false
NoDisplay=true
EOF
chown -R dev:dev /home/dev/.config/autostart

# Write rclone Cloudflare R2 config when R2 credentials are set
if [ -n "${R2_BUCKET:-}" ] && [ -n "${R2_ENDPOINT:-}" ] && [ -n "${R2_ACCESS_KEY_ID:-}" ] && [ -n "${R2_SECRET_ACCESS_KEY:-}" ]; then
  cat << EOF > /home/dev/.config/rclone/rclone.conf
[r2]
type = s3
provider = Cloudflare
access_key_id = ${R2_ACCESS_KEY_ID}
secret_access_key = ${R2_SECRET_ACCESS_KEY}
endpoint = ${R2_ENDPOINT}
acl = private
no_check_bucket = true
EOF
  chown dev:dev /home/dev/.config/rclone/rclone.conf
  chmod 600 /home/dev/.config/rclone/rclone.conf
fi

# Configure Hermes Webapp, API Server (:8642), and Chrome default browser as dev
if [ -n "${API_SERVER_KEY:-}" ] && [ "${#API_SERVER_KEY}" -ge 16 ]; then
  touch /home/dev/.hermes/.env
  grep -v '^API_SERVER_KEY=' /home/dev/.hermes/.env > /home/dev/.hermes/.env.tmp 2>/dev/null || true
  printf 'API_SERVER_KEY=%s\n' "$API_SERVER_KEY" >> /home/dev/.hermes/.env.tmp
  mv /home/dev/.hermes/.env.tmp /home/dev/.hermes/.env
  chown dev:dev /home/dev/.hermes/.env
  chmod 600 /home/dev/.hermes/.env
fi

su - dev -c "
  export PATH=\"/home/dev/.local/bin:\$PATH\"
  hermes config set webapp.enabled true >/dev/null 2>&1 || true
  hermes config set webapp.host 0.0.0.0 >/dev/null 2>&1 || true
  hermes config set webapp.port 9120 >/dev/null 2>&1 || true
  if [ -n \"${API_SERVER_KEY:-}\" ] && [ \"\${#API_SERVER_KEY}\" -ge 16 ]; then
    hermes config set platforms.api_server.enabled true >/dev/null 2>&1 || true
    hermes config set platforms.api_server.host 0.0.0.0 >/dev/null 2>&1 || true
    hermes config set platforms.api_server.port 8642 >/dev/null 2>&1 || true
  fi
  hermes mcp add chrome-devtools -- chrome-devtools-mcp --browser-url=http://127.0.0.1:9222 >/dev/null 2>&1 || true
  hermes mcp add playwright -- playwright-mcp --cdp-endpoint=http://127.0.0.1:9222 >/dev/null 2>&1 || true
  if [ ! -d /home/dev/.hermes/hermes-agent/apps/desktop/release ]; then
    hermes desktop --build-only >/dev/null 2>&1 || true
  fi
  xdg-settings set default-web-browser google-chrome.desktop >/dev/null 2>&1 || true
"

# Pre-wire Chrome DevTools & Playwright MCPs for Codex/ChatGPT and Claude
python3 - << 'PYEOF'
import json, os

mcp_entries = {
    "chrome-devtools": {
        "command": "chrome-devtools-mcp",
        "args": ["--browser-url=http://127.0.0.1:9222"],
    },
    "playwright": {
        "command": "playwright-mcp",
        "args": ["--cdp-endpoint=http://127.0.0.1:9222"],
    },
}

for cfg_path in [
    "/home/dev/.config/Claude/claude_desktop_config.json",
    "/home/dev/.claude/.claude.json",
]:
    os.makedirs(os.path.dirname(cfg_path), exist_ok=True)
    data = {}
    if os.path.exists(cfg_path):
        try:
            with open(cfg_path, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception:
            data = {}
    servers = data.setdefault("mcpServers", {})
    for k, v in mcp_entries.items():
        servers.setdefault(k, v)
    with open(cfg_path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)

codex_cfg = "/home/dev/.codex/config.toml"
os.makedirs(os.path.dirname(codex_cfg), exist_ok=True)
existing = open(codex_cfg, "r", encoding="utf-8").read() if os.path.exists(codex_cfg) else ""
additions = []
if "[mcp_servers.chrome-devtools]" not in existing:
    additions.append('\n[mcp_servers.chrome-devtools]\ncommand = "chrome-devtools-mcp"\nargs = ["--browser-url=http://127.0.0.1:9222"]\n')
if "[mcp_servers.playwright]" not in existing:
    additions.append('\n[mcp_servers.playwright]\ncommand = "playwright-mcp"\nargs = ["--cdp-endpoint=http://127.0.0.1:9222"]\n')
if additions:
    with open(codex_cfg, "a", encoding="utf-8") as f:
        f.writelines(additions)
PYEOF
chown -R dev:dev /home/dev/.config/Claude /home/dev/.claude /home/dev/.codex 2>/dev/null || true
printf '%s\n' "$HERMES_WEBAPP_PASS" | su - dev -c "export PATH=\"/home/dev/.local/bin:\$PATH\"; hermes webapp password --username '${WEBAPP_USER}' --password-stdin >/dev/null 2>&1 || true"

# Configure per-instance PWA manifest + service worker for noVNC (one standalone Dock/Phone app per instance)
INST_LABEL="${INSTANCE_NAME:-default}"
python3 - "$INST_LABEL" << 'PYEOF'
import json, os, re, sys

inst = sys.argv[1].strip() or "default"
novnc_dir = "/usr/share/novnc"
if os.path.isdir(novnc_dir):
    manifest = {
        "name": f"RACE - {inst}",
        "short_name": f"RACE {inst}",
        "start_url": "/vnc.html?autoconnect=true&resize=scale",
        "scope": "/",
        "display": "standalone",
        "background_color": "#0f172a",
        "theme_color": "#0f172a",
        "icons": [
            {"src": "app/images/icons/novnc-192x192.png", "sizes": "192x192", "type": "image/png"},
            {"src": "app/images/icons/novnc-152x152.png", "sizes": "152x152", "type": "image/png"},
        ],
    }
    with open(os.path.join(novnc_dir, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    with open(os.path.join(novnc_dir, "race-sw.js"), "w", encoding="utf-8") as f:
        f.write("self.addEventListener('fetch', () => {});\n")

    vnc_html = os.path.join(novnc_dir, "vnc.html")
    if os.path.isfile(vnc_html):
        html = open(vnc_html, "r", encoding="utf-8").read()
        html = re.sub(r"<title>.*?</title>", f"<title>RACE - {inst}</title>", html, count=1)
        if 'href="manifest.json"' not in html:
            inject = (
                '    <link rel="manifest" href="manifest.json">\n'
                f'    <meta name="apple-mobile-web-app-title" content="RACE - {inst}">\n'
                '    <script>if("serviceWorker" in navigator){navigator.serviceWorker.register("race-sw.js").catch(()=>{});}</script>\n'
                "</head>"
            )
            html = html.replace("</head>", inject, 1)
        with open(vnc_html, "w", encoding="utf-8") as f:
            f.write(html)
PYEOF

echo "=========================================="
echo " Remote Agents Workstation [${INSTANCE_NAME:-default}] starting..."
echo " - Desktop (PWA):   http://127.0.0.1:${HOST_VNC_WEB_PORT:-6080}/vnc.html?autoconnect=true&resize=scale"
echo " - Hermes Web UI:   http://127.0.0.1:${HOST_HERMES_WEB_PORT:-9120}  (user: ${WEBAPP_USER})"
echo " - Hermes API:      http://127.0.0.1:${HOST_HERMES_API_PORT:-8642}/v1  (Bearer API_SERVER_KEY)"
echo " - Eval Jobs API:   http://127.0.0.1:${HOST_EVAL_API_PORT:-8700}/jobs  (Bearer API_SERVER_KEY)"
echo " - Eval scripts:    /home/dev/eval-scripts  ->  /home/dev/eval-results"
echo "=========================================="

exec "$@"
