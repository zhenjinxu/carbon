#!/usr/bin/env bash
# Build the ERP locally and deploy the build to the Ubuntu dev server.
#
# This script deploys the BUILD only. Source files and database migrations must
# be synced separately when they changed; that is deliberate, so a deploy does
# not silently overwrite remote-only configuration.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOST="${DEPLOY_HOST:-192.168.1.117}"
USER_NAME="${DEPLOY_USER:-triowin}"
KEY="${DEPLOY_KEY:-$HOME/.ssh/carbon_sync}"
REMOTE_ROOT="${REMOTE_ROOT:-/home/triowin/Mom/carbon}"
CONTAINER="${ERP_CONTAINER:-carbon-erp-1}"
SKIP_BUILD=0
SKIP_RESTART=0
SKIP_HEALTH=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-build) SKIP_BUILD=1 ;;
    --skip-restart) SKIP_RESTART=1 ;;
    --skip-health) SKIP_HEALTH=1 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

# Git Bash on Windows often sets HOME to a Unix-like path while the key lives
# under the Windows profile.
if [[ ! -f "$KEY" && -n "${USERPROFILE:-}" ]]; then
  WINDOWS_KEY="${USERPROFILE//\\//}/.ssh/carbon_sync"
  if [[ -f "$WINDOWS_KEY" ]]; then
    KEY="$WINDOWS_KEY"
  fi
fi
if [[ ! -f "$KEY" ]]; then
  LOGIN_USER="$(id -un 2>/dev/null || true)"
  for candidate in "/c/Users/${LOGIN_USER}/.ssh/carbon_sync" "/mnt/c/Users/${LOGIN_USER}/.ssh/carbon_sync"; do
    if [[ -f "$candidate" ]]; then
      KEY="$candidate"
      break
    fi
  done
fi

if [[ ! -f "$KEY" ]]; then
  echo "SSH key not found: $KEY (set DEPLOY_KEY to override)" >&2
  exit 1
fi

# WSL/DrvFs exposes Windows keys with 0777 permissions, which OpenSSH
# rejects. Copy to a private temp file before using it.
TEMP_KEY=""
if [[ "$KEY" == /mnt/* ]]; then
  TEMP_KEY="$(mktemp -t carbon-key.XXXXXX)"
  cp "$KEY" "$TEMP_KEY"
  chmod 600 "$TEMP_KEY"
  KEY="$TEMP_KEY"
  trap 'rm -f "$TEMP_KEY" "${TMP_TAR:-}"' EXIT
fi

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  echo "Building ERP..."
  (cd "$ROOT" && pnpm build:erp)
fi

if [[ ! -f "$ROOT/apps/erp/build/server/index.js" ]]; then
  echo "Build output missing: apps/erp/build/server/index.js" >&2
  exit 1
fi

BUILD_HASH=$(sha256sum "$ROOT/apps/erp/build/server/index.js" | awk '{print $1}')
TMP_TAR="$(mktemp -t carbon-erp-build.XXXXXX.tgz)"
trap 'rm -f "$TEMP_KEY" "$TMP_TAR"' EXIT
tar -czf "$TMP_TAR" -C "$ROOT/apps/erp/build" .

echo "Uploading build to $HOST..."
scp -i "$KEY" -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 "$TMP_TAR" "$USER_NAME@$HOST:/tmp/carbon-erp-build.tgz"

echo "Deploying on $HOST..."
ssh -i "$KEY" -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 "$USER_NAME@$HOST" \
  "REMOTE_ROOT='$REMOTE_ROOT' CONTAINER='$CONTAINER' SKIP_RESTART='$SKIP_RESTART' SKIP_HEALTH='$SKIP_HEALTH' bash -s" <<'REMOTE'
set -euo pipefail
cd "$REMOTE_ROOT"
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="$REMOTE_ROOT/../carbon-backup/erp-build-$STAMP"
mkdir -p "$BACKUP"
if docker inspect "$CONTAINER" >/dev/null 2>&1; then
  docker cp "$CONTAINER:/repo/apps/erp/build" "$BACKUP/build" >/dev/null
fi
mkdir -p "$REMOTE_ROOT/apps/erp/build"
tar -xzf /tmp/carbon-erp-build.tgz -C "$REMOTE_ROOT/apps/erp/build"
docker cp "$REMOTE_ROOT/apps/erp/build/." "$CONTAINER:/repo/apps/erp/build/"
if [[ "$SKIP_RESTART" != "1" ]]; then
  docker restart "$CONTAINER" >/dev/null
fi
if [[ "$SKIP_HEALTH" != "1" ]]; then
  for endpoint in http://127.0.0.1:3000/health http://127.0.0.1:3002/health; do
    ok=0
    for _ in $(seq 1 30); do
      if curl -fsS "$endpoint" >/dev/null 2>&1; then ok=1; break; fi
      sleep 1
    done
    if [[ "$ok" != "1" ]]; then
      echo "Health check failed: $endpoint" >&2
      exit 1
    fi
  done
fi
docker exec "$CONTAINER" sha256sum /repo/apps/erp/build/server/index.js
echo "Remote build backup: $BACKUP"
REMOTE

echo "Local build hash: $BUILD_HASH"
echo "Ubuntu deployment complete."
