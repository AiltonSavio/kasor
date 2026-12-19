#!/usr/bin/env bash
# Puts a site back on the release before the live one and waits for the result (docs/adr/0024).
# Needs a logged-in gh. It names the release that is live now, so a deploy landing first is never gone back from.
set -euo pipefail
usage() { echo "usage: scripts/deploy/back.sh beta|mainnet [<live origin commit> <live Worker version>]" >&2; exit 2; }
case "${1:-}" in
  beta) branch=beta; url=https://beta.kasor.app ;;
  mainnet) branch=main; url=https://kasor.app ;;
  *) usage ;;
esac
named() { [[ ${commit:-} =~ ^[0-9a-f]{40}$ && ${worker:-} =~ ^[0-9a-f-]{36}$ ]]; }
if (($# > 1)); then
  commit=${2:-} worker=${3:-}
  (($# == 3)) && named || usage
else
  # The origin answers a malformed Pack request with 400 and names itself and its Worker, as the deploy's own check reads.
  live=$(curl -sS --max-time 20 -o /dev/null -D - -X POST -H 'content-type: application/json' --data x \
    "${BASE_URL:-$url}/api/cc/generatePack" | tr -d '\r') || live=
  header() { sed -n "s/^$1: *//Ip" <<< "$live" | head -n1; }
  commit=$(header x-kasor-origin)
  worker=$(header x-kasor-version)
  if ! named; then
    # A site that is down names nothing, and that is when this is needed most. The last run that finished printed
    # what it put live; the publisher and the server each check it against what is really live before anything moves.
    echo "The site does not name its release. Reading what the last finished run put live." >&2
    last=$(gh run list --branch "$branch" --status success --limit 20 --json databaseId,workflowName --jq \
      '[.[] | select(.workflowName == "Deploy website" or .workflowName == "Go back to the previous release")][0].databaseId // 0')
    said=$(gh run view "$last" --log | grep -oE 'Worker [0-9a-f-]{36} / origin [0-9a-f]{40}' | tail -n1) || said=
    read -r _ worker _ _ commit <<< "$said"
    named || { echo "Could not read it. Name it: scripts/deploy/back.sh $1 <live origin commit> <live Worker version>." >&2; exit 1; }
  fi
fi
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
