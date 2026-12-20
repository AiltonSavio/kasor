#!/usr/bin/env bash
# Prints the program build's key: one hash of everything build.sh turns into the .so files in target/deploy and
# target/idl/kasor.json. That is every file under programs/ except the programs' tests (no build reads them), the
# workspace's Cargo.toml, Cargo.lock and Anchor.toml, any rust-toolchain file or .cargo config, build.sh itself (the
# recipe and its platform-tools version), and the versions of cargo-build-sbf, the Anchor CLI and the rustc that builds
# the IDL (the Anchor CLI takes a nightly toolchain when one is installed). Two checkouts with the same key build the
# same bytes. It fails when one of those tools is missing.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
# cargo-build-sbf's first line only: the rest names the default platform tools and, once a build has downloaded them,
# their rustc. build.sh pins the platform tools itself.
sbf=$(cargo build-sbf --version)
sbf=${sbf%%$'\n'*}
anchor=$(anchor --version)
rustc=$(rustc --version)
nightly=""
if grep -q '^nightly' <<<"$(rustup toolchain list 2>/dev/null)"; then nightly=$(rustc +nightly --version); fi
{
  {
    find programs -type f -not -regex 'programs/[^/]*/tests/.*' -not -regex 'programs/[^/]*/target/.*'
    find . -maxdepth 1 -type f \( -name Cargo.toml -o -name Cargo.lock -o -name Anchor.toml -o -name 'rust-toolchain*' \) -printf '%P\n'
    [ -d .cargo ] && find .cargo -type f
    echo scripts/build.sh
  } | LC_ALL=C sort | xargs -d '\n' sha256sum
  printf '%s\n' "$sbf" "$anchor" "$rustc" "$nightly"
} | sha256sum | cut -d' ' -f1
