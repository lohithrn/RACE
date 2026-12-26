#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "=== RACE — Deploy to Contabo (Ubuntu 24.04 VPS) ==="
echo ""

# 1. VPS Connection details
while true; do
  read -r -p "Contabo VPS IP or hostname: " vps_host
  vps_host="$(printf '%s' "${vps_host:-}" | xargs)"
  if [ -n "$vps_host" ]; then
    break
  fi
  echo "VPS IP/hostname is required."
done

read -r -p "SSH username [root]: " vps_user
vps_user="${vps_user:-root}"

read -r -p "SSH port [22]: " vps_port
vps_port="${vps_port:-22}"

default_key=""
if [ -f "$HOME/.ssh/id_ed25519" ]; then
  default_key="$HOME/.ssh/id_ed25519"
elif [ -f "$HOME/.ssh/id_rsa" ]; then
  default_key="$HOME/.ssh/id_rsa"
fi

read -r -p "SSH private key path (leave blank for password prompt) [${default_key}]: " ssh_key
ssh_key="${ssh_key:-$default_key}"

read -r -p "Remote deploy directory [/opt/race]: " remote_dir
remote_dir="${remote_dir:-/opt/race}"

# 2. Build remote .env interactively (or from existing file, stripping Mac paths)
env_tmp=".env.contabo.${vps_host//[^a-zA-Z0-9._-]/_}"
reconfigure="y"
if [ -f "$env_tmp" ]; then
  echo ""
  echo "Found saved Contabo env: $env_tmp"
  read -r -p "Reuse saved settings in $env_tmp? [Y/n]: " reuse
  if [[ ! "${reuse:-y}" =~ ^[Nn]$ ]]; then
    reconfigure="n"
  fi
fi

if [ "$reconfigure" = "y" ]; then
  echo ""
  read -r -p "Hermes Web UI username [admin]: " webapp_user
  webapp_user="${webapp_user:-admin}"

  while true; do
    read -r -s -p "Login password for Desktop (noVNC), Hermes UI & Linux user (VNC uses first 8 chars): " pass1
    echo ""
    if [ -z "$pass1" ]; then
      echo "Password cannot be empty."
      continue
    fi
    read -r -s -p "Confirm password: " pass2
    echo ""
    if [ "$pass1" != "$pass2" ]; then
      echo "Passwords did not match. Try again."
      continue
    fi
    break
  done

  echo ""
  read -r -p "Enable browser audio streaming (off by default)? [y/N]: " want_audio
  if [[ "${want_audio:-n}" =~ ^[Yy]$ ]]; then
    enable_audio="true"
  else
    enable_audio="false"
  fi

  echo ""
  r2_endpoint="" r2_bucket="" r2_ak="" r2_sk=""
  read -r -p "Configure Cloudflare R2 shared cloud drive (/home/dev/shared)? [y/N]: " want_r2
  if [[ "${want_r2:-n}" =~ ^[Yy]$ ]]; then
    read -r -p "R2 Endpoint (https://<account_id>.r2.cloudflarestorage.com): " r2_endpoint
    read -r -p "R2 Bucket name: " r2_bucket
    read -r -p "R2 Access Key ID: " r2_ak
    read -r -s -p "R2 Secret Access Key: " r2_sk
    echo ""
  fi

  api_key="$(openssl rand -hex 16)"

  umask 077
  cat << EOF > "$env_tmp"
INSTANCE_NAME=contabo
VNC_WEB_PORT=6080
HERMES_WEB_PORT=9120
HERMES_API_PORT=8642
EVAL_API_PORT=8700
AUDIO_PORT=6090
VNC_PORT=5900
ENABLE_AUDIO=${enable_audio}
EVAL_RESULTS_DIR=./eval-results
HOST_DISK_DIR=
HOST_WORKSPACE_DIR=
OLLAMA_HOST=

HERMES_WEBAPP_USER=${webapp_user}
HERMES_WEBAPP_PASS=${pass1}
VNC_PASSWORD=${pass1:0:8}
DEV_PASSWORD=${pass1}

API_SERVER_KEY=${api_key}

R2_ENDPOINT=${r2_endpoint}
R2_BUCKET=${r2_bucket}
R2_ACCESS_KEY_ID=${r2_ak}
R2_SECRET_ACCESS_KEY=${r2_sk}
R2_CACHE_MAX_SIZE=10G
EOF
  chmod 600 "$env_tmp"
  echo "Saved $env_tmp (gitignored)"
fi

echo ""
read -r -p "Lock VPS firewall (ufw) to SSH port ${vps_port} only? [Y/n]: " want_ufw
want_ufw="${want_ufw:-y}"

# 3. Open multiplexed SSH connection (avoids repeated password prompts)
ctrl_dir="$(mktemp -d)"
ctrl_sock="${ctrl_dir}/ssh.sock"
ssh_opts=(-p "$vps_port" -o "ControlMaster=auto" -o "ControlPath=${ctrl_sock}" -o "ControlPersist=10m" -o "ServerAliveInterval=30")
if [ -n "$ssh_key" ] && [ -f "$ssh_key" ]; then
  ssh_opts+=(-i "$ssh_key")
fi

cleanup() {
  ssh -O exit -o "ControlPath=${ctrl_sock}" "${vps_user}@${vps_host}" >/dev/null 2>&1 || true
  rm -f "$ctrl_sock" && rmdir "$ctrl_dir" 2>/dev/null || true
}
trap cleanup EXIT

remote="${vps_user}@${vps_host}"

echo ""
echo "[1/5] Connecting to ${remote}..."
ssh "${ssh_opts[@]}" -fN "$remote" || {
  # Fallback without ControlMaster background if user typed password interactively
  ssh "${ssh_opts[@]}" "$remote" "true"
}

if [ -n "$default_key" ] && [ -f "${default_key}.pub" ]; then
  read -r -p "Install your SSH public key (${default_key}.pub) on VPS for passwordless login? [Y/n]: " copy_key
  if [[ ! "${copy_key:-y}" =~ ^[Nn]$ ]]; then
    ssh-copy-id -p "$vps_port" -i "${default_key}.pub" "$remote" || true
  fi
fi

echo "[2/5] Ensuring Docker & Compose are installed on VPS..."
ssh "${ssh_opts[@]}" "$remote" bash -s -- "$remote_dir" "$want_ufw" "$vps_port" << 'REMOTE_PREP'
set -euo pipefail
RDIR="$1"
DO_UFW="$2"
SSH_PORT="$3"
SUDO=""
if [ "$(id -u)" != "0" ]; then SUDO="sudo"; fi

if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | $SUDO sh
fi
$SUDO systemctl enable --now docker >/dev/null 2>&1 || true
if ! docker compose version >/dev/null 2>&1; then
  $SUDO apt-get update && $SUDO apt-get install -y docker-compose-plugin
fi

if [[ "$DO_UFW" =~ ^[Yy]$ ]] && command -v ufw >/dev/null 2>&1; then
  $SUDO ufw allow "${SSH_PORT}/tcp" >/dev/null 2>&1 || true
  $SUDO ufw --force enable >/dev/null 2>&1 || true
fi

$SUDO mkdir -p "$RDIR"
$SUDO chown -R "$(id -u):$(id -g)" "$RDIR"
REMOTE_PREP

echo "[3/5] Syncing RACE repo & .env to ${remote}:${remote_dir}..."
COPYFILE_DISABLE=1 tar --exclude='.git' --exclude='.env' --exclude='.env.*' --exclude='eval-results' -czf - . \
  | ssh "${ssh_opts[@]}" "$remote" "tar -xzf - -C '${remote_dir}'"
scp -P "$vps_port" -o "ControlPath=${ctrl_sock}" "$env_tmp" "${remote}:${remote_dir}/.env"
ssh "${ssh_opts[@]}" "$remote" "chmod 600 '${remote_dir}/.env' && chmod +x '${remote_dir}'/*.sh && mkdir -p '${remote_dir}/eval-results'"

echo "[4/5] Building RACE Docker image on Contabo (first build takes ~5-8 min)..."
ssh "${ssh_opts[@]}" "$remote" "cd '${remote_dir}' && docker compose build"

echo "[5/5] Starting RACE container on Contabo..."
ssh "${ssh_opts[@]}" "$remote" "cd '${remote_dir}' && docker compose up -d --wait"

set -a
# shellcheck disable=SC1090
source "$env_tmp"
set +a

echo ""
echo "=========================================================="
echo " RACE deployed on ${remote} (${remote_dir})"
echo ""
echo " Open a secure tunnel from your Mac:"
echo "   ssh -N -L 6080:127.0.0.1:6080 -L 9120:127.0.0.1:9120 -L 8642:127.0.0.1:8642 -L 8700:127.0.0.1:8700 -p ${vps_port} ${remote}"
echo ""
echo " Then open in your Mac browser / Postman:"
echo " - Desktop UI:    http://127.0.0.1:6080/vnc.html?autoconnect=true&resize=scale"
echo " - Hermes Web UI: http://127.0.0.1:9120  (user: ${HERMES_WEBAPP_USER:-admin})"
echo " - Hermes API:    http://127.0.0.1:8642/v1"
echo " - Eval API:      http://127.0.0.1:8700/run"
echo " - Local env:     ${env_tmp}  (contains your API_SERVER_KEY)"
echo "=========================================================="
