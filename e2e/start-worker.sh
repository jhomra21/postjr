#!/usr/bin/env bash
# Starts a throwaway local instance for the e2e suite: fresh state directory,
# its own port, the fake network enabled.
# Usage: start-worker.sh <state-dir> <port> [keep]   ("keep" reuses existing state)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"
state="$1"
port="$2"
if [ "${3:-}" != "keep" ]; then rm -rf "$state"; fi
mkdir -p "$state"
state="$(cd "$state" && pwd)"
cd "$state"
export NO_COLOR=1 FORCE_COLOR=0
export DEV_PORT="$port"
export APP_URL="http://localhost:$port"
export BETTER_AUTH_SECRET="e2e-only-secret-not-for-production-use"
# Fixed per state directory, so a restarted instance can still decrypt its credentials.
[ -f "$state/.master-key" ] || head -c 32 /dev/urandom | base64 > "$state/.master-key"
export J_POST_MASTER_KEY="$(cat "$state/.master-key")"
export FAKE_PROVIDER_URL="${FAKE_PROVIDER_URL:-http://127.0.0.1:4311}"
# Longer than any delay the specs ask the fake network for, shorter than the specs' patience.
export FAKE_PROVIDER_TIMEOUT_MS="${FAKE_PROVIDER_TIMEOUT_MS:-6000}"
# dev.log lets tests wait for "Done:" (every resource, including the queue consumer, is up).
exec > >(tee -a "$state/dev.log") 2>&1

# alchemy dev (2.0.0-beta.85) leaves its workerd runtime running when it is
# stopped, and workerd sits in its own process group. Stop the whole tree.
descendants() { for p in $(pgrep -P "$1"); do echo "$p"; descendants "$p"; done; }
stop() {
  pids="$child $(descendants "$child")"
  kill -TERM $pids 2>/dev/null
  sleep 1
  kill -KILL $pids 2>/dev/null
  exit 0
}
trap stop TERM INT HUP

bun "$root/infra/alchemy/node_modules/alchemy/bin/cli.js" dev --no-input --env-file /dev/null --stage "${STAGE:-e2e}" "$root/infra/alchemy/alchemy.run.ts" &
child=$!
wait "$child"
