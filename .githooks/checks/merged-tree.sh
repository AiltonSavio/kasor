#!/usr/bin/env bash
set -euo pipefail

beside=$(git status --porcelain | grep -vE '^[MADRC]  ' || true)
if [ -n "$beside" ]; then
  echo "merge check: merge blocked, these files are not part of the merge, so the checks would not test what is committed:"
  printf '%s\n' "$beside" | head -10
  echo "Commit or remove them, then merge again."
  exit 1
fi
if ! pnpm -r lint; then
  echo "merge check: merge blocked, the merged tree does not pass lint or the type check. Fix it on the branch, then merge again."
  exit 1
fi
if ! pnpm --filter @kasor/web --filter @kasor/service --filter @kasor/checkout --filter @kasor/checkout-demo test; then
  echo "merge check: merge blocked, the merged tree fails its tests. Fix it on the branch, then merge again."
  exit 1
fi
