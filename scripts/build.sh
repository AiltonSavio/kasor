#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
# cargo-build-sbf strips the build directory from the file paths it embeds, and that only matches a dependency's path
# when the cargo home is given by its real path: behind a symlink every panic location keeps its full path (about 2 KB)
# and the .so differs from machine to machine.
CARGO_HOME="$(readlink -f "${CARGO_HOME:-$HOME/.cargo}")"
export CARGO_HOME
# The one build recipe. SBPF_ARCH, SBF_OUT_DIR and SBF_ARGS exist for size.sh's variants; a deploy sets none of them.
read -ra sbf_args <<<"${SBF_ARGS:-}"
sbf() {
  cargo build-sbf --tools-version v1.58 --arch "${SBPF_ARCH:-v3}" --manifest-path "programs/$1/Cargo.toml" \
    --sbf-out-dir "${SBF_OUT_DIR:-target/deploy}" "${sbf_args[@]}"
}
sbf kasor
[ "${1:-}" = --program-only ] && exit 0
sbf cc_stub
sbf cpi_relay
mkdir -p target/idl
anchor idl build --program-name kasor --out target/idl/kasor.json
