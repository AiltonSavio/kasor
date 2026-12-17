#!/usr/bin/env bash
# Checks what a merge changes against the branch it lands on: each package the merge touches, with the packages
# that import it. Documents and pictures need no package check; a path no rule names checks every package.
# The web app's whole suite takes minutes and runs again on GitHub before any deploy, which refuses a failing
# commit. So here the web app runs only the tests that import a changed file; a change to how it is built or
# tested, or to a path no rule names, still runs all of them.
set -euo pipefail

beside=$(git status --porcelain | grep -vE '^[MADRC]  ' || true)
if [ -n "$beside" ]; then
  echo "merge check: merge blocked, these files are not part of the merge, so the checks would not test what is committed:"
  printf '%s\n' "$beside" | head -10
  echo "Commit or remove them, then merge again."
  exit 1
fi

all=0 web=0 service=0 checkout=0 demo=0 documents=0 hooks=0 deploy=0 whole=0
changed=()
while IFS= read -r path; do
  case "$path" in
    *.md) documents=1 ;;
    docs/*) ;;
    .githooks/* | lefthook.yml | scripts/test-githooks.py | scripts/check-doc-links.py) hooks=1 ;;
    scripts/deploy/*) deploy=1 ;;
    apps/web/package.json | apps/web/vitest.config.* | apps/web/tsconfig*.json | apps/web/next.config.*) web=1 whole=1 ;;
    apps/web/*) web=1 ;;
    apps/service/*) service=1 web=1 ;;
    apps/checkout-demo/*) demo=1 ;;
    packages/checkout/*) checkout=1 demo=1 web=1 ;;
    *) all=1 ;;
  esac
  case "$path" in
    apps/web/*) if [ -f "$path" ]; then changed+=("${path#apps/web/}"); fi ;;
    apps/service/* | packages/checkout/*) if [ -f "$path" ]; then changed+=("../../$path"); fi ;;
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

if [ "$deploy" = 1 ]; then
  for file in scripts/deploy/test_*.py; do
    if ! python3 -B "$file" > /dev/null 2>&1; then
      echo "merge check: merge blocked, $file fails. Fix it on the branch, then merge again."
      exit 1
    fi
  done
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
failed() {
  echo "merge check: merge blocked, the merged tree fails its tests. Fix it on the branch, then merge again."
  exit 1
}
if [ "$all" = 1 ] || [ "$whole" = 1 ] || [ "$web" = 0 ] || [ "${#changed[@]}" = 0 ]; then
  pnpm "${tests[@]}" test || failed
else
  others=()
  for filter in "${tests[@]}"; do
    if [ "$filter" != --filter ] && [ "$filter" != @kasor/web ]; then others+=(--filter "$filter"); fi
  done
  if [ "${#others[@]}" != 0 ]; then pnpm "${others[@]}" test || failed; fi
  pnpm --filter @kasor/web exec vitest related --run "${changed[@]}" || failed
fi
