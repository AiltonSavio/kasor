#!/usr/bin/env bash
# The old product name check, rustfmt, strict clippy on program crates, ast-grep rules, then Biome and TypeScript.
set -euo pipefail
cd "$(dirname "$0")/.."

# The product is Kasor (ticket 128). sg-rules/no-old-product-name.yml points at the old name in code; this reads every
# file, the ones ast-grep skips (Markdown, JSON, TOML, YAML, shell, hidden folders such as .riptide) included. It searches
# the working tree, not git's index, so it also runs in remote.sh's copy, which has no .git.
OLD_NAME='card[ _-]?margin'
# Things outside the repository that still carry the old name: the local checkout and its worktrees, the devnet Settle
# Bot's systemd unit and folders, this machine's state and config folders, the pNFT spike's worktree.
OLD_NAME_KEPT='card-margin-bot|\.local/state/card-margin|\.config/card-margin|card-margin-pnft-spike'
old_name=$(git grep --no-index --exclude-standard -I -n -i -E "$OLD_NAME" -- . \
  ':!sg-tests/' \
  ':!docs/devnet-upgrade-*' \
  ':!.riptide/assess-root/' ':!.riptide/sim/artifacts/' |
  sed -E "s#$OLD_NAME_KEPT##g" | grep -i -E "$OLD_NAME" || true)
# sg-tests/ plants the old name on purpose. docs/devnet-upgrade-* are dated records of upgrades run under it. The
# .riptide outputs are the 2026-11-27 run's, bound by their digests.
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
