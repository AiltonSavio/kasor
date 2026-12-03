#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

OLD_NAME='card[ _-]?margin'
OLD_NAME_KEPT='card-margin-bot|\.local/state/card-margin|\.config/card-margin|card-margin-pnft-spike'
old_name=$(git grep --no-index --exclude-standard -I -n -i -E "$OLD_NAME" -- . \
  ':!sg-tests/' \
  ':!docs/devnet-upgrade-*' |
  sed -E "s#$OLD_NAME_KEPT##g" | grep -i -E "$OLD_NAME" || true)
if [ -n "$old_name" ]; then
  printf '%s\n' "$old_name" >&2
  echo "The product is Kasor: write kasor, Kasor or KASOR in the lines above. If one names something outside the repository that keeps the old name, add it to OLD_NAME_KEPT in scripts/lint.sh." >&2
  exit 1
fi
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
cargo fmt --all -- --check
cargo clippy -p kasor -p cc_stub --lib -- -D warnings
cargo clippy -p kasor -p cc_stub --tests -- \
  -A clippy::unwrap_used \
  -A clippy::expect_used \
  -A clippy::indexing_slicing \
  -A clippy::arithmetic_side_effects \
  -A clippy::cast_possible_truncation \
  -A clippy::cast_sign_loss \
  -D warnings
pnpm install --frozen-lockfile
pnpm exec ast-grep test
pnpm exec ast-grep scan --error
pnpm -r lint
