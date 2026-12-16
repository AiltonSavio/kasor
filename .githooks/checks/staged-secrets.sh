#!/usr/bin/env bash
# Refuses staged changes the publication scan would refuse at push, such as a literal under a name holding key, token or
# secret, found minutes before a push instead of after it. The scanner keeps the scan's reviewed list, which is not in
# this public repository: `git config kasor.stagedSecretScan <file>` names it, and without it nothing is scanned.
set -euo pipefail
scanner=$(git config --get kasor.stagedSecretScan || true)
[ -z "$scanner" ] && exit 0
if [ ! -r "$scanner" ]; then
  echo "The secret scanner $scanner named by git config kasor.stagedSecretScan cannot be read. Fix the path, then commit again."
  exit 1
fi
if ! python3 "$scanner" "$(git rev-parse --show-toplevel)"; then
  echo "The staged lines above look like secrets to the publication scan. A made-up or public address in a test gets a name"
  echo "without key, token or secret in it (BEN_WALLET, FROG_MINT). A real secret must not be committed at all."
  exit 1
fi
