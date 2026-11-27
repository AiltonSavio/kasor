#!/usr/bin/env bash
# rustfmt, strict clippy on program crates, ast-grep rules, then Biome and TypeScript.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
cargo fmt --all -- --check
cargo clippy -p card_margin -p cc_stub --lib -- -D warnings
cargo clippy -p card_margin -p cc_stub --tests -- \
  -A clippy::unwrap_used \
  -A clippy::expect_used \
  -A clippy::indexing_slicing \
  -A clippy::arithmetic_side_effects \
  -A clippy::cast_possible_truncation \
  -A clippy::cast_sign_loss \
  -D warnings
pnpm install --frozen-lockfile
pnpm exec ast-grep test
pnpm exec ast-grep scan --error
pnpm -r lint
