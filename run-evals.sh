#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

INSTANCE="${1:-default}"
if [ "$INSTANCE" = "default" ]; then
  PROJECT_NAME="${COMPOSE_PROJECT_NAME:-remote-agents-setup}"
  ENV_FILE_PATH="${ENV_FILE:-.env}"
else
  PROJECT_NAME="agent-${INSTANCE}"
  ENV_FILE_PATH="${ENV_FILE:-.env.${INSTANCE}}"
fi

if [ ! -f "$ENV_FILE_PATH" ]; then
  echo "Missing $ENV_FILE_PATH — run './instance.sh up $INSTANCE' or copy .env.example first." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_FILE_PATH"
set +a

export ENV_FILE="$ENV_FILE_PATH"
RESULTS_DIR="${EVAL_RESULTS_DIR:-./eval-results}"
HERMES_PORT="${HERMES_WEB_PORT:-9120}"
mkdir -p "$RESULTS_DIR"

SHUTDOWN="${SHUTDOWN:-1}"
cleanup() {
  if [ "$SHUTDOWN" = "1" ]; then
    ENV_FILE="$ENV_FILE_PATH" docker compose -p "$PROJECT_NAME" --env-file "$ENV_FILE_PATH" down
  fi
}
trap cleanup EXIT

echo "[1/4] Starting '$PROJECT_NAME' and waiting for healthcheck..."
ENV_FILE="$ENV_FILE_PATH" docker compose -p "$PROJECT_NAME" --env-file "$ENV_FILE_PATH" up -d --wait

echo "[2/4] Waiting for Hermes (:9120 -> 127.0.0.1:${HERMES_PORT})..."
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${HERMES_PORT}/login" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

echo "[3/4] Running Playwright eval scripts in /home/dev/eval-scripts..."
ENV_FILE="$ENV_FILE_PATH" docker compose -p "$PROJECT_NAME" --env-file "$ENV_FILE_PATH" exec -T -u dev -e DISPLAY=:1 vps bash -lc '
  shopt -s nullglob
  for script in /home/dev/eval-scripts/*.mjs /home/dev/eval-scripts/*.js; do
    echo "-> Running $script"
    node "$script"
  done
  for script in /home/dev/eval-scripts/*.py; do
    echo "-> Running $script"
    python3 "$script"
  done
'

echo "[4/4] Eval results written to ${RESULTS_DIR}"
ls -la "$RESULTS_DIR"
