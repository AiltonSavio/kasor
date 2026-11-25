#!/usr/bin/env bash
# Prints one hash of the build's sources: the files `git ls-files` lists under programs/ and scripts/, plus Cargo.toml,
# Cargo.lock, Anchor.toml and the vectors file the Rust tests read (packages/sdk/test/fixtures/lenient-rule-set-vectors.json). Inside git it refuses a dirty tree and prints the commit on stderr, so the hash is the
# commit's. A copy on another machine (no .git) hashes every file of the same sets (`target` and `node_modules` left
# out); make that copy from a fresh directory with `git ls-files -z | rsync -a --from0 --files-from=- ./ host:dir/`, so
# that the two lists are the same.
set -euo pipefail
cd "$(dirname "$0")/.."
extra="Cargo.toml Cargo.lock Anchor.toml packages/sdk/test/fixtures/lenient-rule-set-vectors.json"
if git rev-parse --git-dir >/dev/null 2>&1; then
  if [ -n "$(git status --porcelain)" ]; then echo "the working tree is not clean: commit first" >&2; exit 1; fi
  echo "commit $(git rev-parse HEAD)" >&2
  files=$(git ls-files -- programs scripts $extra)
else
  files=$( (find programs scripts -type f -not -path '*/target/*' -not -path '*/node_modules/*'; ls $extra) )
fi
echo "$files" | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -d' ' -f1
