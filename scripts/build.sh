#!/usr/bin/env bash
# Builds the program and its IDL. Needs the Solana toolchain; scripts/remote.sh runs it on another machine.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
cargo build-sbf --tools-version v1.58 --manifest-path programs/card_margin/Cargo.toml --sbf-out-dir target/deploy
cargo build-sbf --tools-version v1.58 --manifest-path programs/cc_stub/Cargo.toml --sbf-out-dir target/deploy
mkdir -p target/idl
anchor idl build --program-name card_margin --out target/idl/card_margin.json
