#!/usr/bin/env bash
# A whole Pack Split in a real browser on devnet (ticket 77, screens 1A, 2A and 3A): Ana takes the first free answer on
# the pack page's Split tab, Ben opens the invite link and takes the other seat, and the server's runner lane buys,
# opens and confirms the Card. Passes when one of them sees "Yours" and the other "Not this time".
#
#   BASE_URL=http://localhost:3126 ANA_KEY_FILE=<key> BEN_KEY_FILE=<key> [SHOT_DIR=<folder>] [MACHINE=pokemon_25] \
#     scripts/check-pack-split.sh
#
# Needs: agent-browser; a dev server with the three PACK_SPLIT_* settings; Ana and Ben's throwaway devnet keys holding
# SOL and enough USDC for a two-answer question's answers. Their seeds go into each browser's demo wallet.
set -euo pipefail
: "${BASE_URL:?}" "${ANA_KEY_FILE:?}" "${BEN_KEY_FILE:?}"
MACHINE=${MACHINE:-pokemon_25}
SHOT_DIR=${SHOT_DIR:-$(mktemp -d)}
mkdir -p "$SHOT_DIR"
seed() { python3 -c "import json,sys; print(json.dumps(json.load(open(sys.argv[1]))[:32]))" "$1"; }
fail() {
  echo "FAILED: $1" >&2
  exit 1
}

open_as() { # session key-file url
  local b="agent-browser --session $1"
  $b set viewport 390 844 >/dev/null
  $b open "$BASE_URL/" >/dev/null
  $b eval "localStorage.setItem('card-margin:demo-wallet', '$(seed "$2")'); localStorage.setItem('card-margin:wallet','demo'); 'ok'" >/dev/null
  $b open "$3" >/dev/null
  $b wait 7000 >/dev/null
}
click_take() { # session
  local b="agent-browser --session $1" ref
  ref=$($b snapshot -i | grep -oE 'button "Take[^"]*" \[ref=e[0-9]+' | head -1 | grep -oE 'e[0-9]+$') ||
    fail "$1 has no Take button: $($b snapshot -i | grep -oE 'button "[^"]*"' | head -5 | tr '\n' ' ')"
  $b click "@$ref" >/dev/null
}

open_as ps-ana "$ANA_KEY_FILE" "$BASE_URL/packs/$MACHINE?split"
agent-browser --session ps-ana screenshot "$SHOT_DIR/1a.png" >/dev/null
click_take ps-ana
split=""
for _ in $(seq 1 30); do
  url=$(agent-browser --session ps-ana get url | tail -1)
  case "$url" in */splits/*) split=$url && break ;; esac
  sleep 3
done
[ -n "$split" ] || fail "Ana's take did not reach a split's page"
echo "split: $split"
agent-browser --session ps-ana screenshot --full "$SHOT_DIR/2a-filling.png" >/dev/null

open_as ps-ben "$BEN_KEY_FILE" "$split"
click_take ps-ben
verdicts=""
for _ in $(seq 1 60); do
  a=$(agent-browser --session ps-ana get text body)
  b=$(agent-browser --session ps-ben get text body)
  case "$a$b" in *"did not go ahead"* | *"No Card came out"*) fail "the split ended with refunds" ;; esac
  if [[ "$a" == *Yours* || "$a" == *"Not this time"* ]] && [[ "$b" == *Yours* || "$b" == *"Not this time"* ]]; then
    verdicts="$(grep -oE 'Yours|Not this time' <<<"$a" | head -1) / $(grep -oE 'Yours|Not this time' <<<"$b" | head -1)"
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
agent-browser --session ps-ana close >/dev/null 2>&1 || true
agent-browser --session ps-ben close >/dev/null 2>&1 || true
