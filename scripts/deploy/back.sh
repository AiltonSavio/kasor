#!/usr/bin/env bash
# Puts a site back on the release before the live one and waits for the result (docs/adr/0024).
# Needs a logged-in gh. It names the release that is live now, so a deploy landing first is never gone back from.
set -euo pipefail
case "${1:-}" in
  beta) branch=beta; url=https://beta.kasor.app ;;
  mainnet) branch=main; url=https://kasor.app ;;
  *) echo "usage: scripts/deploy/back.sh beta|mainnet" >&2; exit 2 ;;
esac
# The origin answers a malformed Pack request with 400 and names itself and its Worker, as the deploy's own check reads.
live=$(curl -sS --max-time 20 -o /dev/null -D - -X POST -H 'content-type: application/json' --data x \
  "${BASE_URL:-$url}/api/cc/generatePack" | tr -d '\r')
header() { sed -n "s/^$1: *//Ip" <<< "$live" | head -n1; }
commit=$(header x-kasor-origin)
worker=$(header x-kasor-version)
[[ $commit =~ ^[0-9a-f]{40}$ && $worker =~ ^[0-9a-f-]{36}$ ]] ||
  { echo "Could not read the live release from ${BASE_URL:-$url}." >&2; exit 1; }
echo "Leaving origin $commit, Worker $worker"
before=$(gh run list --workflow back.yml --branch "$branch" --limit 1 --json databaseId --jq '.[0].databaseId // 0')
gh workflow run back.yml --ref "$branch" -f site="$1" -f leave_commit="$commit" -f leave_worker="$worker"
for _ in $(seq 30); do
  run=$(gh run list --workflow back.yml --branch "$branch" --limit 1 --json databaseId --jq '.[0].databaseId // 0')
  if [[ $run != "$before" ]]; then
    if gh run watch "$run" --exit-status &&
      [[ $(gh run view "$run" --json jobs --jq '.jobs[] | select(.name == "back") | .conclusion') == success ]]; then
      exit 0
    fi
    echo "Not gone back, or not confirmed: read the run (gh run view $run --log). A cancelled run changed nothing, and so did one whose job was skipped." >&2
    exit 1
  fi
  sleep 2
done
echo "The run did not start. Look at the repository's Actions page." >&2
exit 1
