#!/usr/bin/env bash
# Builds the program, then runs the LiteSVM suite and the SDK tests against it. Run on the VPS (see scripts/remote.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
./scripts/build.sh
diff -q target/idl/card_margin.json packages/sdk/idl/card_margin.json \
  || { echo "The SDK's IDL is stale: run ./scripts/generate-sdk.sh and commit the result." >&2; exit 1; }
cargo test -p card_margin
pnpm install --frozen-lockfile
pnpm --filter @card-margin/sdk test
