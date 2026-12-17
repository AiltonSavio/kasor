#!/usr/bin/env bash
# kasor.app and www.kasor.app belong to one Worker at a time; this moves them, and only this does.
#   scripts/deploy/apex.sh owner      prints the Worker that holds kasor.app
#   scripts/deploy/apex.sh mainnet    moves both to `kasor`, after its workers.dev address serves mainnet
#   scripts/deploy/apex.sh beta       the undo: moves both back to `kasor-beta`
# Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID; the token is passed to curl on stdin, never as an argument.
set -euo pipefail
usage() { echo "usage: scripts/deploy/apex.sh <owner|beta|mainnet>" >&2; exit 2; }
[[ $# == 1 ]] || usage
case "$1" in
  owner) ;;
  beta) worker=kasor-beta network=devnet own=beta.kasor.app ;;
  mainnet) worker=kasor network=mainnet own=kasor.kasor.workers.dev ;;
  *) usage ;;
esac
: "${CLOUDFLARE_API_TOKEN:?}" "${CLOUDFLARE_ACCOUNT_ID:?}"
readonly apex=(kasor.app www.kasor.app) api="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers"

cloudflare() {
  curl -sS --fail-with-body -m 30 -H @- "$@" <<<"Authorization: Bearer $CLOUDFLARE_API_TOKEN"
}
holder() {
  cloudflare "$api/domains?hostname=$1" | jq -er --arg h "$1" \
    '[.result[] | select(.hostname == $h)] | select(length == 1) | .[0].service'
}
# The network and version a host's Worker answers with, from the headers every Kasor Worker sets.
serves() {
  curl -s -m 15 -o /dev/null -D - -X POST -H 'Content-Type: application/json' --data x \
    "https://$1/api/cc/generatePack" | tr -d '\r' |
    awk -F': ' 'tolower($1)=="x-kasor-network"{n=$2} tolower($1)=="x-kasor-version"{v=$2} END{if(n&&v)print n" "v}'
}

if [[ $1 == owner ]]; then
  holder kasor.app
  exit
fi

expected=$(serves "$own" || :)
[[ $expected =~ ^$network\ [0-9a-f-]{36}$ ]] || {
  echo "$own does not serve $network (answered '${expected:-nothing}'): kasor.app stays where it is" >&2
  exit 1
}
echo "$worker serves $expected at $own"

fail() {
  echo "$1. kasor.app may be split between Workers: run scripts/deploy/apex.sh beta to put it back on devnet" >&2
  exit 1
}
# The Worker's whole set of custom domains is replaced, as `wrangler deploy` does: its own address stays.
origins=$(cloudflare "$api/domains?service=$worker" | jq -ec --args \
  '[(.result[] | .hostname | select(. != "kasor.app" and . != "www.kasor.app")), $ARGS.positional[]]
   | unique | map({hostname: .})' "${apex[@]}") || fail "could not read $worker's domains"
body=$(jq -nc --argjson origins "$origins" \
  '{override_scope: true, override_existing_origin: true, override_existing_dns_record: false, origins: $origins}')
cloudflare -X PUT -H 'Content-Type: application/json' --data "$body" \
  "$api/scripts/$worker/domains/records" | jq -e '.success' >/dev/null || fail "Cloudflare refused the move"

for host in "${apex[@]}"; do
  [[ $(holder "$host" || :) == "$worker" ]] || fail "$host is not on $worker"
  deadline=$((SECONDS + ${APEX_WAIT:-120}))
  until [[ $(serves "$host" || :) == "$expected" ]]; do
    ((SECONDS < deadline)) || fail "$host does not serve $expected yet"
    sleep 5
  done
  echo "$host serves $expected"
done
