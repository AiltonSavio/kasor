#!/usr/bin/env bash
set -euo pipefail
umask 077
site=$1
commit=$2
case "$site" in beta) network=devnet; url=https://beta.kasor.app ;; mainnet) network=mainnet; url=https://kasor.app ;; *) exit 2 ;; esac
[[ $commit =~ ^[0-9a-f]{40}$ && $(git rev-parse HEAD) == "$commit" ]]
: "${DEPLOY_DIR:?}"
export SETTINGS="$DEPLOY_DIR/public"
export NEXT_PUBLIC_NETWORK="$network" NEXT_PUBLIC_SITE_URL="$url"
export RPC_UPSTREAM_URL=https://set-on-the-worker.invalid
printf 'NEXT_PUBLIC_NETWORK=%s\nNEXT_PUBLIC_SITE_URL=%s\nRPC_UPSTREAM_URL=%s\n' \
  "$network" "$url" "$RPC_UPSTREAM_URL" > "$SETTINGS"
KASOR_BUILD=$(python3 -B scripts/deploy/inputs.py "$site" "$network" "$url" "$RPC_UPSTREAM_URL" "$(node -v)" "$(pnpm -v)")
export KASOR_BUILD
printf '%s\n' "$KASOR_BUILD" > "$DEPLOY_DIR/INPUTS"
cd apps/web
pnpm run build
if [[ $network == mainnet ]]; then node scripts/check-mainnet-bundle.mjs; fi
node scripts/check-client-secrets.mjs
cd ../..
# Only tracked sources and the production output. No runner credentials,
# dependencies, dev cache or OpenNext output can enter the archive.
printf '%s\n' "$commit" > "$DEPLOY_DIR/COMMIT"
printf '%s\n' "$site" > "$DEPLOY_DIR/SITE"
git ls-files -z | tar --null -T - --exclude=node_modules --exclude=apps/web/.next/cache \
  -czf "$DEPLOY_DIR/origin.tar.gz" apps/web/.next -C "$DEPLOY_DIR" SITE COMMIT INPUTS
cd apps/web
scripts/cloudflare.sh "$site" build
tar -czf "$DEPLOY_DIR/worker.tar.gz" -C .open-next bundle assets kasor-target
