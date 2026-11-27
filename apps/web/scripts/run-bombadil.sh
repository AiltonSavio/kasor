#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

port=3179
origin="http://127.0.0.1:$port"
trace="bombadil/run-$(date +%Y%m%d-%H%M%S)-$$.bin"
spec=${1:-bombadil/card-margin.spec.ts}
app=$(mktemp -d ../bombadil-web-XXXXXX)
server=
browser=
cleanup() {
  for pid in "$browser" "$server"; do
    if [[ -n "$pid" ]]; then
      pkill -TERM -s "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  rm -rf -- "$app"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if curl -s --max-time 2 "$origin" -o /dev/null; then
  echo "Port $port is already in use" >&2
  exit 1
fi
# Next locks its dev directory and writes generated TypeScript files into the
# app root. Give this run a private root even when a developer has Next open.
cp package.json next.config.ts tsconfig.json "$app/"
cp -R src "$app/src"
for entry in test public node_modules; do
  ln -s "$PWD/$entry" "$app/$entry"
done
mkdir -p "$app/src/app/api/bombadil-rpc"
cp bombadil/wallet-rpc.ts "$app/src/app/api/bombadil-rpc/route.ts"
NEXT_PUBLIC_RPC_URL="$origin/api/bombadil-rpc" NEXT_PUBLIC_NETWORK=devnet \
  setsid node node_modules/next/dist/bin/next dev "$app" --hostname 127.0.0.1 --port "$port" &
server=$!
deadline=$((SECONDS + 90))
until curl -fs --max-time 5 "$origin" -o /dev/null; do
  if ! kill -0 "$server" 2>/dev/null || (( SECONDS >= deadline )); then
    echo "Server did not become ready at $origin" >&2
    exit 1
  fi
  sleep 1
done

echo "Writing trace to $trace"
setsid bombadil browser test --chrome-variant headless-shell --time-limit 90s \
  --exit-on-violation --output-path "$trace" "$origin" "$spec" &
browser=$!
wait "$browser"
