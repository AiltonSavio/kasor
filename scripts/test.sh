#!/usr/bin/env bash
# Builds the program, then runs the LiteSVM suite and the SDK tests against it.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
./scripts/build.sh
diff -q target/idl/kasor.json packages/sdk/idl/kasor.json \
  || { echo "The SDK's IDL is stale: run ./scripts/generate-sdk.sh and commit the result." >&2; exit 1; }
cargo test -p kasor
pnpm install --frozen-lockfile
pnpm --filter @kasor/sdk test
