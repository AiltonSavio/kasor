#!/usr/bin/env bash
# Refuses a commit message that names a ticket number or an AI model. The history is public: a message says what
# changed and why, in words a reader outside the team can follow.
set -euo pipefail
found=$(grep -v '^#' "$1" | grep -n -i -E '\btickets? ?#?[0-9]|\b(claude|opus|sonnet|haiku|fable|codex|astra|gemini|gpt-[0-9])\b|^co-authored-by:.*(anthropic|openai)' || true)
if [ -n "$found" ]; then
  printf '%s\n' "$found"
  echo "The lines above name a ticket number or an AI model. Say what changed instead (for example \"review fixes\", \"the mockup\"), then commit again."
  exit 1
fi
