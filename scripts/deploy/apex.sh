#!/usr/bin/env bash
# kasor.app and www.kasor.app belong to one Worker at a time; this moves them, and only this does.
#   scripts/deploy/apex.sh owner      prints the Worker that holds both (kasor or kasor-beta), and fails otherwise
#   scripts/deploy/apex.sh mainnet    moves both to `kasor`, after its workers.dev address serves mainnet
#   scripts/deploy/apex.sh beta       the undo: moves both back to `kasor-beta`, which always keeps beta.kasor.app
# Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID; the token is passed to curl on stdin, never as an argument.
# APEX_WAIT is how many seconds each check waits for the expected answer (default 120), APEX_PAUSE the seconds between
# tries (default 5). Keep other probes of /api/cc/generatePack quiet meanwhile: it rate-limits.
set -euo pipefail
usage() { echo "usage: scripts/deploy/apex.sh <owner|beta|mainnet>" >&2; exit 2; }
[[ $# == 1 ]] || usage
case "$1" in
  owner) ;;
  beta) worker=kasor-beta network=devnet own=beta.kasor.app keep=(beta.kasor.app) ;;
  mainnet) worker=kasor network=mainnet own=kasor.kasor.workers.dev keep=() ;;
  *) usage ;;
esac
: "${CLOUDFLARE_API_TOKEN:?}" "${CLOUDFLARE_ACCOUNT_ID:?}"
readonly apex=(kasor.app www.kasor.app) api="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers"

cloudflare() {
  curl -sS --fail-with-body -m 30 -H @- "$@" <<<"Authorization: Bearer $CLOUDFLARE_API_TOKEN"
}
holder() {
  cloudflare "$api/domains?hostname=$1" | jq -er --arg h "$1" \
    'select(.success) | [.result[] | select(.hostname == $h)] | if length == 1 then .[0].service else "none" end'
}
# What a host answers to a malformed Pack request: the status, then the network, Worker version and origin commit
# Kasor's Worker stamps on it (for www's 308, the redirect's target instead of the commit). A 400 carries the
# commit only when the origin behind the Worker answered. Only the last response counts (a proxy may answer first),
# and nothing is printed unless curl finished cleanly.
answer() {
  local head
  head=$(curl -s -m 15 -o /dev/null -D - -X POST -H 'Content-Type: application/json' --data x \
    "https://$1/api/cc/generatePack") || return 1
  tr -d '\r' <<<"$head" | awk -F': ' '
    /^HTTP\// { s = $0; sub(/^HTTP\/[0-9.]+ /, "", s); sub(/ .*/, "", s); n = v = o = l = "" }
    tolower($1) == "x-kasor-network" { n = $2 }
    tolower($1) == "x-kasor-version" { v = $2 }
    tolower($1) == "x-kasor-origin" { o = $2 }
    tolower($1) == "location" { l = $2 }
    END { if (s) print s, n, v, (s == 308 ? l : o) }'
}

if [[ $1 == owner ]]; then
  first=$(holder kasor.app) && second=$(holder www.kasor.app) || {
    echo "cannot read which Worker holds kasor.app" >&2
    exit 1
  }
  [[ $first == "$second" && $first =~ ^(kasor|kasor-beta)$ ]] || {
    echo "kasor.app on $first, www.kasor.app on $second: run scripts/deploy/apex.sh beta or mainnet" >&2
    exit 1
  }
  echo "$first"
  exit
fi

# The release both addresses must serve afterwards, read from the Worker's own address. The Pack route rate-limits,
# so a refused answer (429) is waited out like a slow one.
deadline=$((SECONDS + ${APEX_WAIT:-120}))
until expected=$(answer "$own") && [[ $expected =~ ^400\ $network\ [0-9a-f-]{36}\ [0-9a-f]{40}$ ]]; do
  ((SECONDS < deadline)) || {
    echo "$own does not serve $network with its origin (answered '${expected:-nothing}'): kasor.app stays where it is" >&2
    exit 1
  }
  sleep "${APEX_PAUSE:-5}"
done
read -r _ _ version _ <<<"$expected"
release=${expected#400 }
echo "$worker serves $release at $own"

fail() {
  echo "$1. Check scripts/deploy/apex.sh owner; to put kasor.app back on devnet run scripts/deploy/apex.sh beta" >&2
  exit 1
}
# The PUT replaces the Worker's whole set of custom domains, so the set sent is the ones it holds plus the apex.
origins=$(cloudflare "$api/domains?service=$worker" | jq -ec --arg w "$worker" --args \
  'select(.success) | [(.result[] | select(.service == $w) | .hostname), $ARGS.positional[]] | unique | map({hostname: .})' \
  "${keep[@]}" "${apex[@]}") || fail "could not read $worker's domains"
body=$(jq -nc --argjson origins "$origins" \
  '{override_scope: true, override_existing_origin: true, override_existing_dns_record: false, origins: $origins}')
cloudflare -X PUT -H 'Content-Type: application/json' --data "$body" \
  "$api/scripts/$worker/domains/records" | jq -e '.success' >/dev/null || fail "Cloudflare refused the move"

for host in "${keep[@]}" "${apex[@]}"; do
  [[ $(holder "$host" || :) == "$worker" ]] || fail "$host is not on $worker"
done
for host in "${apex[@]}"; do
  want=$expected
  [[ $host != www.kasor.app ]] || want="308 $network $version https://kasor.app/api/cc/generatePack"
  deadline=$((SECONDS + ${APEX_WAIT:-120}))
  until [[ $(answer "$host") == "$want" ]]; do
    ((SECONDS < deadline)) || fail "$host does not answer '$want' yet"
    sleep "${APEX_PAUSE:-5}"
  done
  echo "$host serves $release"
done
