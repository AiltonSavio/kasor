#!/usr/bin/env bash
# Builds card_margin alone and prints the .so's bytes and SHA-256, the two numbers a deploy's rent and identity hang on.
# SIZE_ARGS adds cargo-build-sbf arguments (for example "--arch v3") to measure a variant. A variant is written to
# target/size-variant, never to target/deploy: cargo-build-sbf does not replace a newer .so there, and the tests load
# whatever target/deploy holds.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
out=target/deploy
if [ -n "${SIZE_ARGS:-}" ]; then
  out=target/size-variant
  rm -rf "$out"
fi
# shellcheck disable=SC2086
cargo build-sbf --tools-version v1.58 --manifest-path programs/card_margin/Cargo.toml --sbf-out-dir "$out" ${SIZE_ARGS:-} >&2
so=$out/card_margin.so
echo "bytes $(wc -c <"$so")"
echo "sha256 $(sha256sum "$so" | cut -d' ' -f1)"
