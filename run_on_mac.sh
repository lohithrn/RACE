#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: docker is not installed. Install Docker Desktop for Mac first." >&2
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "Error: Docker daemon is not running. Start Docker Desktop and retry." >&2
  exit 1
fi

next_free_slot() {
  local s=0
  while [ "$s" -lt 100 ]; do
    local p=$((6080 + s))
    if ! grep -qsE "^VNC_WEB_PORT=${p}$" .env .env.* 2>/dev/null && ! lsof -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then
      echo "$s"
      return 0
    fi
    s=$((s + 1))
  done
  echo "No free port slots available." >&2
  return 1
}

expand_path() {
  local p="$1"
  case "$p" in
    "~") printf '%s\n' "$HOME" ;;
    "~/"*) printf '%s/%s\n' "$HOME" "${p#~/}" ;;
    *) printf '%s\n' "$p" ;;
  esac
}

echo "=== Remote Agents Workstation (Mac Setup) ==="
echo ""

# 1. Instance name
while true; do
  read -r -p "Instance name (letters/numbers/-/_) [default]: " raw_name
  raw_name="${raw_name:-default}"
  inst="$(printf '%s' "$raw_name" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')"
  if [ -n "$inst" ]; then
    break
  fi
  echo "Please enter a valid instance name."
done

if [ "$inst" = "default" ]; then
  envf=".env"
  proj="remote-agents-setup"
else
  envf=".env.${inst}"
  proj="agent-${inst}"
fi

reconfigure="y"
if [ -f "$envf" ]; then
  echo ""
  echo "Found existing config: $envf"
  read -r -p "Reuse existing settings in $envf? [Y/n]: " reuse
  if [[ ! "${reuse:-y}" =~ ^[Nn]$ ]]; then
    reconfigure="n"
  fi
fi

if [ "$reconfigure" = "y" ]; then
  # 2. Mandatory Mac folder to mount
  echo ""
  while true; do
    read -r -p "Mac folder or external disk path to mount (mandatory, e.g. ~/Projects/agent1): " raw_disk
    raw_disk="$(expand_path "${raw_disk:-}")"
    if [ -z "$raw_disk" ]; then
      echo "A folder path is required."
      continue
    fi
    if [ ! -d "$raw_disk" ]; then
      read -r -p "Folder '$raw_disk' does not exist. Create it? [Y/n]: " mk
      if [[ "${mk:-y}" =~ ^[Nn]$ ]]; then
        continue
      fi
      mkdir -p "$raw_disk"
    fi
    host_disk="$(cd "$raw_disk" && pwd)"
    break
  done

  # 3. Passwords (mandatory)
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

  # 4. Ports
  auto_slot="$(next_free_slot)"
  echo ""
  read -r -p "Port slot (0 -> 6080/9120/8642, 1 -> 6081/9121/8643, ...) [${auto_slot}]: " slot
  slot="${slot:-$auto_slot}"
  vnc_web=$((6080 + slot))
  hermes_web=$((9120 + slot))
  hermes_api=$((8642 + slot))
  eval_api=$((8700 + slot))
  audio_port=$((6090 + slot))
  vnc_raw=$((5900 + slot))

  # 5. Optional browser audio streaming (off by default to save CPU/bandwidth)
  echo ""
  read -r -p "Enable browser audio streaming (off by default; uses zero CPU when off)? [y/N]: " want_audio
  if [[ "${want_audio:-n}" =~ ^[Yy]$ ]]; then
    enable_audio="true"
  else
    enable_audio="false"
  fi

  # 6. Optional Mac native Ollama / llama.cpp URL
  echo ""
  ollama_host=""
  read -r -p "Connect to Mac native Ollama/llama.cpp URL (e.g. http://host.docker.internal:11434)? [y/N]: " want_ollama
  if [[ "${want_ollama:-n}" =~ ^[Yy]$ ]]; then
    read -r -p "Native Ollama/llama.cpp URL [http://host.docker.internal:11434]: " ollama_host
    ollama_host="${ollama_host:-http://host.docker.internal:11434}"
  fi

  # 7. Optional Cloudflare R2 mount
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

  results_dir="./eval-results"
  if [ "$inst" != "default" ]; then
    results_dir="./eval-results/${inst}"
  fi
  api_key="$(openssl rand -hex 16)"

  umask 077
  cat << EOF > "$envf"
INSTANCE_NAME=${inst}
VNC_WEB_PORT=${vnc_web}
HERMES_WEB_PORT=${hermes_web}
HERMES_API_PORT=${hermes_api}
EVAL_API_PORT=${eval_api}
AUDIO_PORT=${audio_port}
VNC_PORT=${vnc_raw}
ENABLE_AUDIO=${enable_audio}
EVAL_RESULTS_DIR=${results_dir}
HOST_DISK_DIR=${host_disk}
HOST_WORKSPACE_DIR=
OLLAMA_HOST=${ollama_host}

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
  chmod 600 "$envf"
  echo "Saved $envf"
fi

set -a
# shellcheck disable=SC1090
source "$envf"
set +a

if [ -z "${HOST_DISK_DIR:-}" ]; then
  echo ""
  while true; do
    read -r -p "HOST_DISK_DIR is empty in $envf. Enter Mac folder to mount (mandatory): " raw_disk
    raw_disk="$(expand_path "${raw_disk:-}")"
    if [ -n "$raw_disk" ]; then
      mkdir -p "$raw_disk"
      HOST_DISK_DIR="$(cd "$raw_disk" && pwd)"
      grep -v '^HOST_DISK_DIR=' "$envf" > "${envf}.tmp" || true
      mv "${envf}.tmp" "$envf"
      echo "HOST_DISK_DIR=${HOST_DISK_DIR}" >> "$envf"
      chmod 600 "$envf"
      break
    fi
  done
fi

mkdir -p "${EVAL_RESULTS_DIR:-./eval-results}" ./eval-scripts "${HOST_DISK_DIR}"

if ! docker image inspect remote-agents-setup:latest >/dev/null 2>&1; then
  echo ""
  echo "Building remote-agents-setup:latest (first time only)..."
  docker compose build
fi

echo ""
echo "Starting instance '${inst}' (project '${proj}')..."
ENV_FILE="$envf" docker compose -p "$proj" --env-file "$envf" up -d --wait

desktop_url="http://127.0.0.1:${VNC_WEB_PORT:-6080}/vnc.html?autoconnect=true&resize=scale"
if [ "${ENABLE_AUDIO:-false}" = "true" ]; then
  desktop_url="http://127.0.0.1:${AUDIO_PORT:-6090}/"
fi
hermes_url="http://127.0.0.1:${HERMES_WEB_PORT:-9120}"
api_url="http://127.0.0.1:${HERMES_API_PORT:-8642}/v1"
eval_api_url="http://127.0.0.1:${EVAL_API_PORT:-8700}/run"

echo ""
echo "=========================================="
echo " Ready: ${inst}"
echo " - Desktop UI:    ${desktop_url}"
echo " - Browser Audio: ${ENABLE_AUDIO:-false}"
echo " - Hermes Web UI: ${hermes_url}  (user: ${HERMES_WEBAPP_USER:-admin})"
echo " - Hermes API:    ${api_url}"
echo " - Eval API:      ${eval_api_url}"
echo " - Mac Folder:    ${HOST_DISK_DIR} -> /home/dev/host-disk"
echo " - Eval Results:  ${EVAL_RESULTS_DIR:-./eval-results}"
echo "=========================================="

read -r -p "Open Desktop UI in your browser now? [Y/n]: " open_now
if [[ ! "${open_now:-y}" =~ ^[Nn]$ ]]; then
  open "$desktop_url"
fi
