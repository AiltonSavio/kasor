#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

JS_ONLY=0
if [ "${1:-}" = "--js-only" ]; then
  JS_ONLY=1
fi

OLD_NAME='card[ _-]?margin'
# Names outside the repository that keep the old name, as one extended regex (a|b); empty when there are none.
OLD_NAME_KEPT=''
old_name=$(git grep --no-index --exclude-standard -I -n -i -E "$OLD_NAME" -- . ':!sg-tests/' |
  { if [ -n "$OLD_NAME_KEPT" ]; then sed -E "s#$OLD_NAME_KEPT##g"; else cat; fi; } | grep -i -E "$OLD_NAME" || true)
if [ -n "$old_name" ]; then
  printf '%s\n' "$old_name" >&2
  echo "The product is Kasor: write kasor, Kasor or KASOR in the lines above. If one names something outside the repository that keeps the old name, add it to OLD_NAME_KEPT in scripts/lint.sh." >&2
  exit 1
fi
python3 scripts/check-doc-links.py
if [ "$JS_ONLY" -eq 0 ]; then
  export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
  cargo fmt --all -- --check
  cargo clippy -p kasor -p kasor_rooms -p cc_stub -p cpi_relay -p vrf_stub --lib -- -D warnings
  cargo clippy -p kasor -p kasor_rooms -p cc_stub -p cpi_relay -p vrf_stub --tests -- \
    -A clippy::unwrap_used \
    -A clippy::expect_used \
    -A clippy::indexing_slicing \
    -A clippy::arithmetic_side_effects \
    -A clippy::cast_possible_truncation \
    -A clippy::cast_sign_loss \
    -D warnings
fi
pnpm install --frozen-lockfile
pnpm exec ast-grep test
pnpm exec ast-grep scan --error
pnpm -r lint
