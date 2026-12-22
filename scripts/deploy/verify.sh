#!/usr/bin/env bash
# Shared deploy verification checks, called by both CI and deploy.yml so a reused CI record covers every deploy check.
set -euo pipefail
cd "$(dirname "$0")/../.."

SKIP_JS_LINT=0
if [ "${1:-}" = "--skip-js-lint" ]; then
  SKIP_JS_LINT=1
fi

if [ "$SKIP_JS_LINT" -eq 0 ]; then
  ./scripts/lint.sh --js-only
fi
pnpm --filter @kasor/web exec biome check --error-on-warnings .
python3 -B scripts/deploy/test_origin.py
python3 -B scripts/deploy/test_publish.py
python3 -B scripts/deploy/test_apex.py
python3 -B scripts/deploy/test_setup.py
python3 -B scripts/deploy/test_alert.py
python3 -B scripts/watch/test_pack_recipients.py
