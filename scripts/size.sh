#!/usr/bin/env bash
# Builds card_margin alone and prints the .so's bytes and SHA-256, the two numbers a deploy's rent and identity hang on.
# SBPF_ARCH picks the sBPF version (default v3; "v0" measures the old format), and SIZE_ARGS adds cargo-build-sbf
# arguments: either makes a variant. A variant is written to
# target/size-variant, never to target/deploy: cargo-build-sbf does not replace a newer .so there, and the tests load
# whatever target/deploy holds.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
# cargo-build-sbf strips the build directory from the file paths it embeds, and that only matches a dependency's path
# when the cargo home is given by its real path: behind a symlink every panic location keeps its full path (about 2 KB)
# and the .so differs from machine to machine.
CARGO_HOME="$(readlink -f "${CARGO_HOME:-$HOME/.cargo}")"
export CARGO_HOME
out=target/deploy
if [ -n "${SIZE_ARGS:-}" ] || [ "${SBPF_ARCH:-v3}" != v3 ]; then
  out=target/size-variant
  rm -rf "$out"
fi
# shellcheck disable=SC2086
cargo build-sbf --tools-version v1.58 --arch "${SBPF_ARCH:-v3}" --manifest-path programs/card_margin/Cargo.toml --sbf-out-dir "$out" ${SIZE_ARGS:-} >&2
so=$out/card_margin.so
echo "bytes $(wc -c <"$so")"
echo "sha256 $(sha256sum "$so" | cut -d' ' -f1)"
echo "sbpf $(readelf -h "$so" | sed -n 's/.*Flags: *//p')"
