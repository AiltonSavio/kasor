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

# KASOR_REUSE_BUILD=1 is for CI's tests only, which restore an earlier build from a cache: a build stands in for a new
# one when its stamp holds this checkout's program-key inputs (scripts/program-key.sh --inputs) and every output still
# has the hash the stamp recorded. A program that is deployed is always built from source, without it.
stamp=target/deploy/build-key
outputs=(target/deploy/kasor.so target/deploy/cc_stub.so target/deploy/cpi_relay.so target/deploy/kasor_rooms.so
  target/deploy/vrf_stub.so target/idl/kasor.json)
stamp_for() { echo "$1" && echo "outputs" && sha256sum "${outputs[@]}"; }
inputs=""
if [ "${SBF_OUT_DIR:-target/deploy}" = target/deploy ] && [ -z "${SBF_ARGS:-}" ] && [ "${SBPF_ARCH:-v3}" = v3 ]; then
  if [ "${KASOR_REUSE_BUILD:-}" = 1 ]; then
    inputs=$(./scripts/program-key.sh --inputs)
    if [ -f "$stamp" ]; then
      if [ "$(stamp_for "$inputs" 2>/dev/null)" = "$(cat "$stamp")" ]; then
        echo "build.sh: reusing the build of program key $(./scripts/program-key.sh)" >&2
        exit 0
      fi
      echo "build.sh: the stamped build does not match this checkout (< stamp, > now); building" >&2
      diff "$stamp" <(stamp_for "$inputs" 2>&1) >&2 || true
    fi
  fi
  rm -f "$stamp"
fi

sbf kasor
[ "${1:-}" = --program-only ] && exit 0
sbf cc_stub
sbf cpi_relay
sbf kasor_rooms
sbf vrf_stub
mkdir -p target/idl
anchor idl build --program-name kasor --out target/idl/kasor.json
if [ -n "$inputs" ]; then stamp_for "$inputs" >"$stamp"; fi
