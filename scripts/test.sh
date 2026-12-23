#!/usr/bin/env bash
# Builds, checks the SDK's IDL, and runs the Rust (LiteSVM) and SDK suites. --no-rust-suite leaves out the Rust suites
# (`cargo test -p kasor -p kasor_rooms`): CI passes it when nothing the Rust tests read has changed (their inputs are
# programs/, the Cargo files and one SDK fixture), so their result is the base branch's.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
rust_suite=true
case "${1:-}" in
  "") ;;
  --no-rust-suite) rust_suite=false ;;
  *) echo "usage: $0 [--no-rust-suite]" >&2; exit 2 ;;
esac
./scripts/build.sh
./scripts/fetch-cc-buyback.py
diff -q target/idl/kasor.json packages/sdk/idl/kasor.json \
  || { echo "The SDK's IDL is stale: run ./scripts/generate-sdk.sh and commit the result." >&2; exit 1; }
if [ "$rust_suite" = true ]; then cargo test -p kasor -p kasor_rooms; fi
pnpm install --frozen-lockfile
pnpm --filter @kasor/sdk test
