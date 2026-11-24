#!/usr/bin/env bash
# Prints one hash of the files under programs/ and scripts/ (the tracked ones when run inside git, every file otherwise,
# `target` and `node_modules` left out), so a copy on another machine can be shown to be the commit.
set -euo pipefail
cd "$(dirname "$0")/.."
if git rev-parse --git-dir >/dev/null 2>&1; then
  files=$(git ls-files -- programs scripts)
else
  files=$(find programs scripts -type f -not -path '*/target/*' -not -path '*/node_modules/*')
fi
echo "$files" | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -d' ' -f1
