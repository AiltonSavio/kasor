#!/usr/bin/env bash
# Checks the tree a merge is about to commit: every package's lint and type check, then the web app's and the
# service's tests. The SDK's tests need the program build in target/deploy, made on the build server, so they do not run.
set -euo pipefail

# The checks read the files on disk. Anything there beside the merge would be tested without being committed.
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
if ! pnpm --filter @card-margin/web --filter @card-margin/service test; then
  echo "merge check: merge blocked, the merged tree fails its tests. Fix it on the branch, then merge again."
  exit 1
fi
