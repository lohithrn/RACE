#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

usage() {
  cat << 'EOF'
Usage:
  ./instance.sh up <name> [--disk /path/on/mac] [--slot N]
  ./instance.sh down <name>
  ./instance.sh urls <name>
  ./instance.sh list
EOF
}

cmd="${1:-list}"
shift || true
name="${1:-}"
shift || true

slot_arg=""
disk_arg=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --slot) slot_arg="${2:-}"; shift 2 ;;
    --disk) disk_arg="${2:-}"; shift 2 ;;
    *)
      if [ -z "$slot_arg" ] && [[ "$1" =~ ^[0-9]+$ ]]; then
        slot_arg="$1"
        shift
      else
        echo "Unknown arg: $1" >&2; usage; exit 1
      fi
      ;;
  esac
done

env_path_for() {
  if [ "$1" = "default" ]; then echo ".env"; else echo ".env.$1"; fi
}

project_for() {
  if [ "$1" = "default" ]; then echo "remote-agents-setup"; else echo "agent-$1"; fi
}

next_free_slot() {
  local s=1
  while [ "$s" -lt 100 ]; do
    local p=$((6080 + s))
    if ! grep -qsE "^VNC_WEB_PORT=${p}$" .env .env.* 2>/dev/null; then
      echo "$s"
      return 0
    fi
    s=$((s + 1))
  done
  echo "No free slots found" >&2
  return 1
}

ensure_env_file() {
  local inst="$1"
  local envf
  envf="$(env_path_for "$inst")"
  if [ -f "$envf" ]; then
    if [ -n "$disk_arg" ]; then
      grep -v '^HOST_DISK_DIR=' "$envf" > "${envf}.tmp" || true
      mv "${envf}.tmp" "$envf"
      echo "HOST_DISK_DIR=${disk_arg}" >> "$envf"
      chmod 600 "$envf"
    fi
    return 0
  fi

  local slot="$slot_arg"
  if [ -z "$slot" ]; then
    if [ "$inst" = "default" ]; then slot=0; else slot="$(next_free_slot)"; fi
  fi

  local vnc_web=$((6080 + slot))
  local hermes_web=$((9120 + slot))
  local hermes_api=$((8642 + slot))
  local eval_api=$((8700 + slot))
  local audio_port=$((6090 + slot))
  local vnc_raw=$((5900 + slot))
  local results_dir="./eval-results"
  if [ "$inst" != "default" ]; then
    results_dir="./eval-results/${inst}"
  fi

  local src=".env_example"
  if [ -f ".env" ]; then
    src=".env"
  fi

  cp "$src" "$envf"
  chmod 600 "$envf"
  grep -vE '^(INSTANCE_NAME|VNC_WEB_PORT|HERMES_WEB_PORT|HERMES_API_PORT|EVAL_API_PORT|AUDIO_PORT|VNC_PORT|ENABLE_AUDIO|EVAL_RESULTS_DIR|HOST_DISK_DIR|API_SERVER_KEY)=' "$envf" > "${envf}.tmp" || true
  mv "${envf}.tmp" "$envf"
  {
    echo "INSTANCE_NAME=${inst}"
    echo "VNC_WEB_PORT=${vnc_web}"
    echo "HERMES_WEB_PORT=${hermes_web}"
    echo "HERMES_API_PORT=${hermes_api}"
    echo "EVAL_API_PORT=${eval_api}"
    echo "AUDIO_PORT=${audio_port}"
    echo "VNC_PORT=${vnc_raw}"
    echo "ENABLE_AUDIO=false"
    echo "EVAL_RESULTS_DIR=${results_dir}"
    echo "HOST_DISK_DIR=${disk_arg}"
    echo "API_SERVER_KEY=$(openssl rand -hex 16)"
  } >> "$envf"
  chmod 600 "$envf"
  echo "Created $envf (slot $slot)"
}

print_urls() {
  local envf="$1"
  local inst="$2"
  set -a
  # shellcheck disable=SC1090
  source "$envf"
  set +a
  echo "Instance: ${inst} (project: $(project_for "$inst"))"
  echo "  Desktop UI:    http://127.0.0.1:${VNC_WEB_PORT:-6080}/vnc.html?autoconnect=true&resize=scale"
  echo "  Hermes Web UI: http://127.0.0.1:${HERMES_WEB_PORT:-9120}"
  echo "  Hermes API:    http://127.0.0.1:${HERMES_API_PORT:-8642}/v1"
  echo "  Eval API:      http://127.0.0.1:${EVAL_API_PORT:-8700}/run"
  echo "  Eval results:  ${EVAL_RESULTS_DIR:-./eval-results}"
  if [ -n "${HOST_DISK_DIR:-}" ]; then
    echo "  Mac disk:      ${HOST_DISK_DIR} -> /home/dev/host-disk"
  fi
}

case "$cmd" in
  up)
    [ -n "$name" ] || { usage; exit 1; }
    ensure_env_file "$name"
    envf="$(env_path_for "$name")"
    proj="$(project_for "$name")"
    set -a; source "$envf"; set +a
    mkdir -p "${EVAL_RESULTS_DIR:-./eval-results}" ./eval-scripts
    if [ -n "${HOST_DISK_DIR:-}" ]; then
      mkdir -p "${HOST_DISK_DIR}"
    fi
    ENV_FILE="$envf" docker compose -p "$proj" --env-file "$envf" up -d --wait
    print_urls "$envf" "$name"
    ;;
  down)
    [ -n "$name" ] || { usage; exit 1; }
    envf="$(env_path_for "$name")"
    proj="$(project_for "$name")"
    ENV_FILE="$envf" docker compose -p "$proj" --env-file "$envf" down
    ;;
  urls)
    [ -n "$name" ] || { usage; exit 1; }
    envf="$(env_path_for "$name")"
    [ -f "$envf" ] || { echo "Missing $envf" >&2; exit 1; }
    print_urls "$envf" "$name"
    ;;
  list)
    for f in .env .env.*; do
      [ -f "$f" ] || continue
      [ "$f" = ".env_example" ] && continue
      inst="${f#.env.}"
      [ "$f" = ".env" ] && inst="default"
      print_urls "$f" "$inst"
      echo ""
    done
    echo "Running containers:"
    docker ps --filter "ancestor=remote-agents-setup:latest" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
    ;;
  *)
    usage
    exit 1
    ;;
esac
