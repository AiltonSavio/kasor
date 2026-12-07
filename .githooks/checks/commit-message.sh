#!/usr/bin/env bash
# Refuses a commit message that names a ticket number, an AI model or anything private (a home path, an agent file, a
# mail address, a wallet address). The history is public: a message says what changed and why, in words a reader outside
# the team can follow. These are the publication scan's words, so a message it would refuse at push is refused here.
# Words that name a machine are not written in this public file: `git config kasor.privateMessageWords <file>` names a
# file of extra patterns (one extended regex a line) that is checked too.
set -euo pipefail
public='\btickets? ?#?[0-9]|\b(claude|opus|sonnet|haiku|fable|codex|astra|gemini|gpt-[0-9]|cross-lab)\b|co-authored-by|anthropic|/home/|~/(work|wiki|scratch|builds)\b|\b(AGENTS|CLAUDE|Spec)\.md\b|@gmail\.|[1-9A-HJ-NP-Za-km-z]{43,44}'
message=$(grep -v '^#' "$1" || true)
found=$(printf '%s\n' "$message" | grep -n -i -E "$public" || true)
private=$(git config --get kasor.privateMessageWords || true)
if [ -n "$private" ]; then
  if [ ! -r "$private" ]; then
    echo "The private words file $private named by git config kasor.privateMessageWords cannot be read. Fix the path, then commit again."
    exit 1
  fi
  found+=$(printf '%s\n' "$message" | grep -n -i -E -f "$private" || true)
fi
if [ -n "$found" ]; then
  printf '%s\n' "$found"
  echo "The lines above hold something that must not be published: a ticket number, an AI model, a review's lab, a path, an agent file or an address. Say what changed instead (for example \"review fixes\", \"its review\"), then commit again."
  exit 1
fi
