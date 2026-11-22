#!/usr/bin/env bash
# rustfmt, clippy with warnings denied, then Biome and the TypeScript compiler. Run on the VPS (see scripts/remote.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
cargo fmt --all -- --check
cargo clippy -p card_margin --all-targets -- -D warnings
pnpm install --frozen-lockfile
pnpm -r lint
