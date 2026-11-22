#!/usr/bin/env bash
# Builds the program and its IDL. Run on the VPS (see scripts/remote.sh); program builds do not run on the laptop.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
cargo build-sbf --tools-version v1.52 --manifest-path programs/card_margin/Cargo.toml --sbf-out-dir target/deploy
mkdir -p target/idl
anchor idl build --program-name card_margin --out target/idl/card_margin.json
