#!/usr/bin/env bash
# Builds the program, the cc_stub test double and the IDL. Needs the Solana toolchain; scripts/remote.sh runs it on another machine.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
# cargo-build-sbf strips the build directory from the file paths it embeds, and that only matches a dependency's path
# when the cargo home is given by its real path: behind a symlink every panic location keeps its full path (about 2 KB)
# and the .so differs from machine to machine.
CARGO_HOME="$(readlink -f "${CARGO_HOME:-$HOME/.cargo}")"
export CARGO_HOME
# sBPF v3: mainnet has run v3 since slot 428,976,000, and SIMD-0500 refuses deploys and upgrades of v0 to v2.
cargo build-sbf --tools-version v1.58 --arch v3 --manifest-path programs/kasor/Cargo.toml --sbf-out-dir target/deploy
# --program-only stops here: the Riptide campaign (.riptide/rerun.sh) needs only kasor.so.
[ "${1:-}" = --program-only ] && exit 0
cargo build-sbf --tools-version v1.58 --arch v3 --manifest-path programs/cc_stub/Cargo.toml --sbf-out-dir target/deploy
mkdir -p target/idl
anchor idl build --program-name kasor --out target/idl/kasor.json
