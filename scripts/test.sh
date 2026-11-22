#!/usr/bin/env bash
# Builds the program, then runs the LiteSVM suite against it. Run on the VPS (see scripts/remote.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
./scripts/build.sh
cargo test -p card_margin
