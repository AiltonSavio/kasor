#!/usr/bin/env bash
# Kasor on Cloudflare (ticket 25): one Worker per network, `kasor-devnet` (the open sandbox) and `kasor` (mainnet).
#   SETTINGS=<settings file> scripts/cloudflare.sh <devnet|mainnet> build     next build, the Worker bundle, then scan
#   SETTINGS=<settings file> scripts/cloudflare.sh <devnet|mainnet> scan      no demo wallet on mainnet, no secret in the build
#   SETTINGS=<settings file> scripts/cloudflare.sh <devnet|mainnet> preview   the built Worker in workerd on PORT (8799)
#   SETTINGS=<settings file> scripts/cloudflare.sh <devnet|mainnet> settings  the file's settings as Worker secrets
#   SETTINGS=<settings file> scripts/cloudflare.sh <devnet|mainnet> create    once per network: the Worker and its storage
#   SETTINGS=<settings file> scripts/cloudflare.sh <devnet|mainnet> deploy    upload the built Worker
# SETTINGS is the file a Node server of that network is started with (`NAME=value` lines). The build reads from it what
# Next inlines (NEXT_PUBLIC_*, and whether RPC_UPSTREAM_URL is set); the Worker gets the rest as secrets. One argument
# names the network for the build and for the Worker, so a devnet build cannot go out as the mainnet app.
# To build on another machine without the secrets, give it the output of `build-settings` as its SETTINGS, copy
# .open-next and .next/static back, and deploy from here: `deploy` scans the build with the real settings first.
set -euo pipefail
cd "$(dirname "$0")/.."

network=${1:-}
step=${2:-}
case "$network" in devnet | mainnet) ;; *) echo "usage: scripts/cloudflare.sh <devnet|mainnet> <build|scan|preview|settings|create|deploy|build-settings>" >&2; exit 2 ;; esac
: "${SETTINGS:?set SETTINGS to the settings file of the $network server}"
[ -r "$SETTINGS" ] || { echo "cannot read $SETTINGS" >&2; exit 2; }

# OpenNext copies every .env file of the app and of the repository into the Worker; ours are never in the repo, and
# one left there would ship its values. `.env.example` holds names and no values, so it may stay.
for dir in . ../..; do
  for file in "$dir"/.env*; do
    if [ -e "$file" ] && [ "$(basename "$file")" != .env.example ]; then
      echo "remove the .env files in $(cd "$dir" && pwd) first: the build would put them inside the Worker" >&2
      exit 1
    fi
  done
done

set -a
# shellcheck disable=SC1090
source "$SETTINGS"
set +a
export NEXT_PUBLIC_NETWORK=$network

scan() {
  [ "$(cat .open-next/kasor-network 2>/dev/null)" = "$network" ] || {
    echo "no $network build here: run scripts/cloudflare.sh $network build" >&2
    exit 1
  }
  if [ "$network" = mainnet ]; then node scripts/check-mainnet-bundle.mjs .open-next/assets/_next/static; fi
  node scripts/check-client-secrets.mjs .open-next/assets
  node scripts/cloudflare-settings.mjs scan "$network" "$SETTINGS" .open-next
}

case "$step" in
build)
  rm -rf .next .open-next
  pnpm exec opennextjs-cloudflare build --env="$network"
  echo "$network" >.open-next/kasor-network
  scan
  ;;
scan)
  scan
  ;;
build-settings)
  grep -E '^(export +)?NEXT_PUBLIC_[A-Z_]+=' "$SETTINGS" | grep -v '^\(export \+\)\?NEXT_PUBLIC_NETWORK=' || true
  if [ -n "${RPC_UPSTREAM_URL:-}" ]; then echo "RPC_UPSTREAM_URL=https://set-on-the-worker.invalid"; fi
  ;;
preview)
  node scripts/cloudflare-settings.mjs dev-vars "$network" "$SETTINGS" .dev.vars."$network"
  exec pnpm exec wrangler dev --env "$network" --port "${PORT:-8799}" --ip 127.0.0.1
  ;;
settings)
  node scripts/cloudflare-settings.mjs put "$network" "$SETTINGS"
  ;;
create)
  # `deploy` fills the cache before it uploads, and the cache's storage is made when the Worker first exists. Wrangler
  # hands an OpenNext project to that same `deploy` unless it is told the call already comes from it.
  scan
  OPEN_NEXT_DEPLOY=true pnpm exec wrangler deploy --env "$network"
  ;;
deploy)
  scan
  pnpm exec opennextjs-cloudflare deploy --env="$network"
  ;;
*)
  echo "usage: scripts/cloudflare.sh <devnet|mainnet> <build|scan|preview|settings|create|deploy|build-settings>" >&2
  exit 2
  ;;
esac
