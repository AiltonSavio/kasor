#!/usr/bin/env bash
# The target selects the Worker. The network selects the Solana build.
set -euo pipefail
cd "$(dirname "$0")/.."

usage() {
  echo "usage: scripts/cloudflare.sh <devnet|beta|mainnet> <build|scan|preview|settings|create|upload|deploy|build-settings>" >&2
  exit 2
}
[ "$#" = 2 ] || usage
readonly target=$1 step=$2
case "$target" in
  beta|devnet) readonly network=devnet ;;
  mainnet) readonly network=mainnet ;;
  *) usage ;;
esac
case "$step" in build|scan|preview|settings|create|upload|deploy|build-settings) ;; *) usage ;; esac
node --input-type=module - "$target" "$network" <<'JS'
import { readFileSync } from "node:fs";
const [, , target, network] = process.argv;
const config = JSON.parse(readFileSync("wrangler.jsonc","utf8").replace(/^\s*\/\/.*$/gm,""));
const env = config.env[target];
const name = target === "mainnet" ? "kasor" : "kasor-" + target;
if (env.name !== name || env.services[0].service !== name || env.vars.NEXT_PUBLIC_NETWORK !== network ||
    (target !== "devnet" && /kasor-devnet|devnet\.kasor\.app/.test(JSON.stringify(env)))) process.exit(1);
JS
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
  [ "$(cat .open-next/kasor-target 2>/dev/null)" = "$target" ] || {
    echo "no $target build here: run scripts/cloudflare.sh $target build" >&2
    exit 1
  }
  if [ "$network" = mainnet ]; then node scripts/check-mainnet-bundle.mjs .open-next/assets/_next/static; fi
  node scripts/check-client-secrets.mjs .open-next/assets
  node scripts/cloudflare-settings.mjs scan "$target" "$SETTINGS" .open-next
}

case "$step" in
build)
  rm -rf .next .open-next
  pnpm exec opennextjs-cloudflare build --env="$target"
  if [ "$target" != devnet ]; then
    # Resolve the TypeScript front door while workspace dependencies are present.
    OPEN_NEXT_DEPLOY=true pnpm exec wrangler deploy --dry-run --outdir .open-next/bundle --config wrangler.jsonc --env "$target"
    test -s .open-next/bundle/index.js
  fi
  echo "$target" >.open-next/kasor-target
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
  node scripts/cloudflare-settings.mjs dev-vars "$target" "$SETTINGS" .dev.vars."$target"
  exec pnpm exec wrangler dev --env "$target" --port "${PORT:-8799}" --ip 127.0.0.1
  ;;
settings)
  node scripts/cloudflare-settings.mjs put "$target" "$SETTINGS"
  ;;
create)
  # Bootstrap storage once before secret rotation and versioned deployments.
  scan
  OPEN_NEXT_DEPLOY=true pnpm exec wrangler deploy --config wrangler.jsonc --env "$target"
  ;;
upload)
  [[ $target != devnet ]] || usage
  scan >&2
  if [[ -n ${WRANGLER_BIN:-} ]]; then cli=("$WRANGLER_BIN"); else cli=(pnpm exec wrangler); fi
  NO_COLOR=1 OPEN_NEXT_DEPLOY=true "${cli[@]}" versions upload .open-next/bundle/index.js \
    --no-bundle --config wrangler.jsonc --env "$target" |
    sed -nE 's/^Worker Version ID: +([0-9a-f-]{36}) *$/\1/p'
  ;;
deploy)
  scan
  if [ "$target" = devnet ]; then
    pnpm exec opennextjs-cloudflare deploy --env=devnet
  else
    # Both automatic sites upload the same sealed Wrangler output. KV warms on reads.
    if [[ -n ${WRANGLER_BIN:-} ]]; then cli=("$WRANGLER_BIN"); else cli=(pnpm exec wrangler); fi
    OPEN_NEXT_DEPLOY=true "${cli[@]}" deploy .open-next/bundle/index.js --no-bundle --config wrangler.jsonc --env "$target"
  fi
  ;;
esac
