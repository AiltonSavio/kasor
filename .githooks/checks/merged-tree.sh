#!/usr/bin/env bash
# Checks what a merge changes against the branch it lands on: each package the merge touches, with the packages
# that import it. Documents and pictures need no package check; a path no rule names checks every package.
set -euo pipefail

beside=$(git status --porcelain | grep -vE '^[MADRC]  ' || true)
if [ -n "$beside" ]; then
  echo "merge check: merge blocked, these files are not part of the merge, so the checks would not test what is committed:"
  printf '%s\n' "$beside" | head -10
  echo "Commit or remove them, then merge again."
  exit 1
fi

all=0 web=0 service=0 checkout=0 demo=0 documents=0 hooks=0
while IFS= read -r path; do
  case "$path" in
    *.md) documents=1 ;;
    docs/*) ;;
    .githooks/* | lefthook.yml | scripts/test-githooks.py | scripts/check-doc-links.py) hooks=1 ;;
    apps/web/*) web=1 ;;
    apps/service/*) service=1 web=1 ;;
    apps/checkout-demo/*) demo=1 ;;
    packages/checkout/*) checkout=1 demo=1 web=1 ;;
    *) all=1 ;;
  esac
done < <(git diff --cached --name-only HEAD)

if [ "$documents" = 1 ] && ! python3 scripts/check-doc-links.py; then
  echo "merge check: merge blocked, a Markdown link points at a path that does not exist. Fix it on the branch, then merge again."
  exit 1
fi
if [ "$hooks" = 1 ] && ! python3 scripts/test-githooks.py; then
  echo "merge check: merge blocked, the hooks fail their own tests. Fix them on the branch, then merge again."
  exit 1
fi

if [ "$all" = 1 ]; then
  lint=(-r)
  tests=(--filter @kasor/web --filter @kasor/service --filter @kasor/checkout --filter @kasor/checkout-demo)
else
  tests=()
  [ "$web" = 1 ] && tests+=(--filter @kasor/web)
  [ "$service" = 1 ] && tests+=(--filter @kasor/service)
  [ "$checkout" = 1 ] && tests+=(--filter @kasor/checkout)
  [ "$demo" = 1 ] && tests+=(--filter @kasor/checkout-demo)
  if [ "${#tests[@]}" = 0 ]; then
    echo "merge check: this merge changes no package, so no package check runs."
    exit 0
  fi
  lint=("${tests[@]}")
fi

if ! pnpm "${lint[@]}" lint; then
  echo "merge check: merge blocked, the merged tree does not pass lint or the type check. Fix it on the branch, then merge again."
  exit 1
fi
if ! pnpm "${tests[@]}" test; then
  echo "merge check: merge blocked, the merged tree fails its tests. Fix it on the branch, then merge again."
  exit 1
fi
