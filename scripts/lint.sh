#!/usr/bin/env bash
# Format check and clippy with warnings denied. Run on the VPS (see scripts/remote.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
cargo fmt --all -- --check
cargo clippy -p card_margin --all-targets -- -D warnings
