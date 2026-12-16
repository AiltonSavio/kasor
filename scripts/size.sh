#!/usr/bin/env bash
# Builds kasor alone, through build.sh, and prints the .so's bytes and SHA-256, the two numbers a deploy's rent and
# identity hang on. SBPF_ARCH picks the sBPF version (default v3; "v0" measures the old format), and SIZE_ARGS adds
# cargo-build-sbf arguments: either makes a variant. A variant is written to
# target/size-variant, never to target/deploy: cargo-build-sbf does not replace a newer .so there, and the tests load
# whatever target/deploy holds.
set -euo pipefail
cd "$(dirname "$0")/.."
out=target/deploy
if [ -n "${SIZE_ARGS:-}" ] || [ "${SBPF_ARCH:-v3}" != v3 ]; then
  out=target/size-variant
  rm -rf "$out"
fi
SBF_OUT_DIR="$out" SBF_ARGS="${SIZE_ARGS:-}" ./scripts/build.sh --program-only >&2
so=$out/kasor.so
echo "bytes $(wc -c <"$so")"
echo "sha256 $(sha256sum "$so" | cut -d' ' -f1)"
echo "sbpf $(readelf -h "$so" | sed -n 's/.*Flags: *//p')"
