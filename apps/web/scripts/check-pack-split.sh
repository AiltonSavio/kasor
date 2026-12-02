#!/usr/bin/env bash
# A whole Pack Split in a real browser on devnet (ticket 77, screens 1A, 2A and 3A): Ana takes the first free answer on
# the pack's split screen, Ben opens the invite link and takes the other seat, and the server's runner lane buys,
# opens and confirms the Card. Passes when one of them sees "Yours" and the other "Not this time".
#
#   BASE_URL=http://localhost:3126 ANA_KEY_FILE=<key> BEN_KEY_FILE=<key> [SHOT_DIR=<folder>] [MACHINE=pokemon_25] \
#     scripts/check-pack-split.sh
#
# Needs: agent-browser, solana-keygen and jq; a dev server with the three PACK_SPLIT_* settings; Ana and Ben's throwaway devnet keys holding
# SOL and enough USDC for a two-answer question's answers. Their seeds go into each browser's demo wallet.
set -euo pipefail
: "${BASE_URL:?}" "${ANA_KEY_FILE:?}" "${BEN_KEY_FILE:?}"
MACHINE=${MACHINE:-pokemon_25}
SHOT_DIR=${SHOT_DIR:-$(mktemp -d)}
mkdir -p "$SHOT_DIR"
stories_seen=$(node --input-type=module -e 'import { STORIES_SEEN } from "./scripts/cdp.mjs"; console.log(STORIES_SEEN)')
cleanup() {
  agent-browser --session ps-ana close >/dev/null 2>&1 || true
  agent-browser --session ps-ben close >/dev/null 2>&1 || true
}
trap cleanup EXIT
fail() {
  echo "FAILED: $1" >&2
  exit 1
}

open_as() { # session key-file url
  local b="agent-browser --session $1"
  $b set viewport 390 844 >/dev/null
  $b open "$BASE_URL/offline.html" >/dev/null
  python3 - "$2" "$stories_seen" <<'PYTHON' | $b eval --stdin >/dev/null
import json, sys
with open(sys.argv[1]) as key:
    seed = json.dumps(json.load(key)[:32])
print(f"localStorage.setItem('card-margin:demo-wallet', '{seed}');")
print("localStorage.setItem('card-margin:wallet', 'demo');")
print(sys.argv[2], "'ok'")
PYTHON
  $b open "$3" >/dev/null
  $b wait 7000 >/dev/null
}
open_as ps-ana "$ANA_KEY_FILE" "$BASE_URL/packs/$MACHINE/split"
agent-browser --session ps-ana wait --fn 'document.querySelector("button.split-take:not(:disabled)")?.textContent.trim().startsWith("Take ")' >/dev/null || {
  agent-browser --session ps-ana screenshot "$SHOT_DIR/choose-unavailable.png" >/dev/null
  agent-browser --session ps-ana get text main >&2
  fail "Ana has no available Take action"
}
agent-browser --session ps-ana screenshot "$SHOT_DIR/1a.png" >/dev/null
# A test must open its own split. Check the offer and press in the same browser task
# so a list refresh cannot turn an Open into a Join between the check and the click.
agent-browser --session ps-ana eval '(() => {
  const take = document.querySelector("button.split-take");
  if (!take || take.disabled || !take.textContent.trim().startsWith("Take ") ||
      document.querySelector(".split-joining") || document.querySelectorAll(".split-answer:not(:disabled)").length !== 2)
    throw new Error("Ana needs a fresh two-answer split");
  take.click();
  return "opened";
})()' >/dev/null
split=""
for _ in $(seq 1 30); do
  url=$(agent-browser --session ps-ana get url | tail -1)
  case "$url" in */splits/*) split=$url && break ;; esac
  sleep 3
done
[ -n "$split" ] || fail "Ana's take did not reach a split's page"
echo "split: $split"
agent-browser --session ps-ana wait ".split-seat.mine" >/dev/null
agent-browser --session ps-ana screenshot --full "$SHOT_DIR/2a-filling.png" >/dev/null

ana_address=$(solana-keygen pubkey "$ANA_KEY_FILE")
curl -fsS "$BASE_URL/api/split/${split##*/}" |
  jq -e --arg ana "$ana_address" '(.split.answers | length) == 2 and [.split.answers[].holder | select(. != null)] == [$ana]' >/dev/null ||
  fail "Ben may join only the fresh split whose only holder is Ana"
open_as ps-ben "$BEN_KEY_FILE" "$split"
agent-browser --session ps-ben click 'button.split-seat[aria-label^="Take "]:not(:disabled)' >/dev/null
verdict() {
  agent-browser --session "$1" eval '(() => {
    const skip = document.querySelector("button.rip3d-skip");
    if (skip && !skip.disabled && skip.offsetWidth) skip.click();
    return document.querySelector(".split-money-back, .split-result:not(.waiting) .split-verdict")?.textContent ?? "";
  })()' --json |
    jq -r '.data.result'
}
verdicts=""
for _ in $(seq 1 60); do
  a=$(verdict ps-ana)
  b=$(verdict ps-ben)
  case "$a$b" in *"didn't go ahead."* | *"No Card came out"*) fail "the split ended with refunds" ;; esac
  if [ -n "$a" ] && [ -n "$b" ]; then
    verdicts="$a / $b"
    break
  fi
  sleep 6
done
[ -n "$verdicts" ] || fail "no result within six minutes"
agent-browser --session ps-ana screenshot --full "$SHOT_DIR/3a-ana.png" >/dev/null
agent-browser --session ps-ben screenshot --full "$SHOT_DIR/3a-ben.png" >/dev/null
case "$verdicts" in
  "Yours / Not this time" | "Not this time / Yours") echo "passed: Ana $verdicts Ben; screenshots in $SHOT_DIR" ;;
  *) fail "both or neither won: $verdicts" ;;
esac
