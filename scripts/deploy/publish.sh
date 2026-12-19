#!/usr/bin/env bash
set -euo pipefail
umask 077
site=$1
commit=$2
pushed=$2
case "$site" in beta|mainnet) ;; *) exit 2 ;; esac
here=$(cd "$(dirname "$0")" && pwd)
# "back" in place of a commit puts the site back on the release before the live one (docs/adr/0024). The caller
# names what it means to leave, so a deploy that lands first is never the one gone back from.
back=false
if [[ $commit == back ]]; then
  back=true
  commit=${LEAVE_COMMIT:-}
  [[ ${LEAVE_WORKER:-} =~ ^[0-9a-f-]{36}$ ]]
fi
[[ $commit =~ ^[0-9a-f]{40}$ && $ORIGIN_SSH_HOST =~ ^[a-zA-Z0-9.-]+$ ]]
: "${DEPLOY_DIR:?}" "${CLOUDFLARE_API_TOKEN:?}" "${CLOUDFLARE_ACCOUNT_ID:?}"
export SETTINGS="$DEPLOY_DIR/worker"
# A Worker version carries its own settings: going back to one from before a settings change would bring the old
# values back, and the public check reads none of them. Only an upload is known to keep them, so every version made
# since the target must be one. Cloudflare names an upload "version_upload" in what it returns (its reference says
# "upload"); a secret change, a rollback, a promotion, a name not seen before or none at all refuses. Cloudflare lists versions a page at a time, newest first: read on until the target.
settled() {
  local page seen=[] more script=kasor
  if [[ $site == beta ]]; then script=kasor-beta; fi
  for page in 1 2 3 4 5; do
    more=$(curl -sS --fail-with-body -m 30 -H @- \
      "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/scripts/$script/versions?per_page=100&page=$page" \
      <<<"Authorization: Bearer $CLOUDFLARE_API_TOKEN" 2>/dev/null |
      jq -ce 'select(.success) | (.result.items? // .result) | select(type == "array" and length > 0)') || return 2
    seen=$(jq -c --argjson more "$more" '. + $more' <<<"$seen")
    if jq -e --arg target "$1" 'any(.id == $target)' <<<"$seen" >/dev/null; then
      jq -e --arg target "$1" '(map(select(.id == $target))[0].metadata.created_on) as $made
        | ($made | type == "string") and
          ([.[] | select(.metadata.created_on > $made) | .annotations["workers/triggered_by"]] | all(. == "version_upload" or . == "upload"))' \
        <<<"$seen" >/dev/null
      return
    fi
  done
  return 2
}
refuse() {
  echo "Not gone back: $1. Nothing was changed." >&2
  exit 1
}
export WRANGLER_BIN="${WRANGLER_BIN:-$DEPLOY_DIR/cli/node_modules/.bin/wrangler}"
printf '%s\n' "$ORIGIN_SSH_KEY" > "$DEPLOY_DIR/identity"
printf '%s\n' "$ORIGIN_SSH_KNOWN_HOSTS" > "$DEPLOY_DIR/hosts"
unset ORIGIN_SSH_KEY ORIGIN_SSH_KNOWN_HOSTS
# The bots' settings are the origin's alone (docs/adr/0023): the Worker never gets them, and its build is searched for
# their tokens. The search reads them as a settings file, so nothing but names and plain values may be in them.
bots=${ORIGIN_BOTS:-}
unset ORIGIN_BOTS
if [[ $back != true && -n $bots ]]; then
  while IFS= read -r line; do
    [[ -z $line || $line =~ ^[A-Z_]+=[A-Za-z0-9:._-]*$ ]] || { echo "The bots' settings are not names and plain values" >&2; exit 1; }
    # GitHub masks a secret of several lines only whole: each token is masked on its own.
    if [[ ${GITHUB_ACTIONS:-} == true && $line == *_TOKEN=?* ]]; then echo "::add-mask::${line#*=}"; fi
  done <<<"$bots"
  printf '%s\n' "$bots" > "$DEPLOY_DIR/bots"
fi
cd apps/web
remote() {
  local status=0
  ssh -F /dev/null -T -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
    -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 \
    -o UserKnownHostsFile="$DEPLOY_DIR/hosts" -i "$DEPLOY_DIR/identity" \
    "kasor-$site@$ORIGIN_SSH_HOST" "$1" "$site" "$commit" "${@:2}" 2>"$DEPLOY_DIR/remote-log" || status=$?
  grep -E '^(phase [a-z_]+ [0-9]+\.[0-9]+s|received [0-9]+ bytes)$' "$DEPLOY_DIR/remote-log" >&2 || :
  return "$status"
}
version() {
  "$WRANGLER_BIN" deployments status --json --env "$site" 2>/dev/null |
    jq -er '.versions | select(length == 1 and .[0].percentage == 100) |
      .[0].version_id | select(test("^[0-9a-f-]{36}$"))'
}
worker() {
  echo "Worker $1"
  scripts/cloudflare.sh "$site" "$1" >/dev/null 2>&1
}
# Mainnet is checked where it is served: kasor.app once the apex switch gave it the address, its workers.dev one before.
where() {
  if [[ $site == beta ]]; then echo beta; return; fi
  case $("$here/apex.sh" owner) in kasor) echo apex ;; kasor-beta) echo preview ;; *) return 1 ;; esac
}
address=$(where) || { echo "kasor.app is not on one known Worker" >&2; exit 1; }
[[ $back == true ]] || worker scan || { echo "Worker scan failed" >&2; exit 1; }
if [[ -f $DEPLOY_DIR/bots ]]; then
  echo "Worker scan for the bots' tokens"
  scanned=0
  SETTINGS="$DEPLOY_DIR/bots" scripts/cloudflare.sh "$site" scan >/dev/null 2>&1 || scanned=$?
  rm -f -- "$DEPLOY_DIR/bots"
  ((scanned == 0)) || { echo "Worker scan failed" >&2; exit 1; }
fi
previous=$(version)
echo "Previous Worker $previous"
if [[ $back == true ]]; then
  left=$commit
  [[ $previous == "$LEAVE_WORKER" ]] || refuse "the live Worker is $previous, not $LEAVE_WORKER"
  reply=$(remote previous) || {
    reply=${reply#refused: }
    refuse "${reply:-the server refused without a reason or did not answer (a receiver older than this command does that: install the reviewed one)}"
  }
  read -r commit current accepted <<< "$reply"
  [[ $commit =~ ^[0-9a-f]{40}$ && $current =~ ^[0-9a-f-]{36}$ && $current != "$previous" ]]
  [[ $accepted == "$previous" ]] || refuse "the server last accepted Worker $accepted, but $previous is live"
  settled "$current" || case $? in
    1) refuse "the Worker's settings changed since version $current: a version made since did not come from an upload" ;;
    *) refuse "the Worker's settings may have changed since version $current: its versions could not be read" ;;
  esac
  echo "Going back from $left to $commit"
fi
# The community bots' settings go to the server on their own, before anything moves, so a deploy whose release is
# unchanged still lands a changed setting. With no setting in the environment, what the server holds stays.
if [[ $back != true && -n $bots ]]; then
  echo "Bots' settings"
  printf '%s\n' "$bots" | remote bots >/dev/null || { echo "The server refused the bots' settings. Nothing was changed." >&2; exit 1; }
fi
unset bots
upload=false
mode=unknown
contacted=false
rollback() {
  trap - EXIT INT TERM
  set +e
  echo "Deployment failed. Restoring the previous releases." >&2
  result=
  status=0
  if [[ $contacted == true ]]; then
    result=$(remote rollback)
    status=$?
  fi
  if ((status != 0)); then
    echo "URGENT origin recovery unconfirmed. Worker left in place. Inspect the service and pending release." >&2
    exit 1
  fi
  if [[ $result == accepted && $mode != unchanged ]]; then
    echo "URGENT origin already accepted. Worker left in place. Verify both versions." >&2
    exit 1
  fi
  # When only the Worker moved, the origin always answers "accepted". If the server recorded this Worker, its
  # finish did run and only the answer was lost: taking the Worker back would undo an accepted step.
  if [[ $result == accepted && $upload == true && -n ${current:-} && $(remote served) == "$current" ]]; then
    echo "The server accepted Worker $current. It is left in place; this run could not confirm the finish." >&2
    exit 1
  fi
  if [[ $upload == true ]]; then
    "$WRANGLER_BIN" versions deploy "$previous@100%" --env "$site" --yes >/dev/null 2>&1 &&
      [[ $(version) == "$previous" ]] || echo "URGENT Worker rollback failed" >&2
  fi
  exit 1
}
trap rollback EXIT
trap 'exit 1' INT TERM
if [[ ${UPDATE_SETTINGS:-false} == true && $back != true ]]; then
  upload=true
  worker settings
fi
sent=0
if [[ $back == true ]]; then
  echo "Preflight and switch origin"
  contacted=true
  reply=$(remote back) || sent=$?
  if [[ $sent == 3 && $reply == "refused: "* ]]; then
    # The server refuses before it changes anything, so there is nothing of this command's to roll back,
    # and a rollback here would act on whatever switch made it refuse.
    trap - EXIT INT TERM
    refuse "${reply#refused: }"
  fi
else
  echo "Stage Worker version"
  started=$SECONDS
  current=$(scripts/cloudflare.sh "$site" upload 2>/dev/null)
  [[ $current =~ ^[0-9a-f-]{36}$ && $current != "$previous" ]]
  echo "phase worker_upload $((SECONDS-started))s"
  echo "Preflight and switch origin"
  contacted=true
  # The release goes through the site's storage bucket and the server fetches it: this runner's own link to the
  # server has been as slow as 0.1 MB a second. The server checks the digest sent here against what it fetched.
  object="kasor-$site-backups/releases/$commit.tar.gz"
  started=$SECONDS
  timeout 300 "$WRANGLER_BIN" r2 object put "$object" --file "$DEPLOY_DIR/origin.tar.gz" --remote >/dev/null 2>&1
  echo "phase release_upload $((SECONDS-started))s"
  printf 'sha256:%s\n' "$(sha256sum < "$DEPLOY_DIR/origin.tar.gz" | cut -d' ' -f1)" > "$DEPLOY_DIR/release"
  # After going back, the server holds deploys until one says by hand that the branch no longer holds what broke.
  hold=()
  if [[ ${RELEASE_HOLD:-} =~ ^[0-9a-f-]{36}$ ]]; then hold=(release "$RELEASE_HOLD"); fi
  reply=$(remote deploy "${hold[@]}" < "$DEPLOY_DIR/release") || sent=$?
  if [[ $sent == 3 && $reply == "refused: "* ]]; then echo "::error::Not deployed: ${reply#refused: }." >&2; fi
  timeout 60 "$WRANGLER_BIN" r2 object delete "$object" --remote >/dev/null 2>&1 ||
    echo "Release left in storage: $object" >&2
fi
((sent == 0))
if [[ $reply =~ ^unchanged\ ([a-f0-9]{40})$ ]]; then
  commit=${BASH_REMATCH[1]}
  mode=unchanged
  echo "Origin unchanged, phase refused 0s"
else
  [[ -z $reply ]]
fi
upload=true
timeout 90 "$WRANGLER_BIN" versions deploy "$current@100%" --env "$site" --yes >/dev/null 2>&1
echo "Check public site"
[[ $(where) == "$address" ]] || { echo "kasor.app moved during the deploy" >&2; exit 1; }
remote check "$current" "$address"
echo "Accept origin"
remote finish
trap - EXIT INT TERM
status=0
if ! remote report; then
  echo "::error::Origin accepted. External checks failed. Inspect catalogue, RPC and SSH. No automatic rollback."
  status=1
fi
echo "Worker $current / origin $commit"
if [[ $back == true ]]; then
  echo "Left: origin $left on Worker $previous. The branch still holds it, and this site now holds deploys. Push its revert or its fix, then start Deploy website by hand with release hold $previous."
fi
# Last, and gating nothing: the server walks a purchase and a sale on kasor.app up to the signature. It runs there
# because kasor.app refuses this runner's country. A failed step exits clean there and reaches the operator through
# the alert follower, as does a check that started and could not finish.
if [[ $address == apex ]]; then
  # A deploy names the commit pushed; going back names the release it put live, which is what runs there now.
  if [[ $back != true ]]; then commit=$pushed; fi
  echo "Check a purchase"
  forced=()
  if [[ ${FORCE_PURCHASE_ALERT:-false} == true ]]; then forced=(forced); fi
  remote purchase-check "${forced[@]}" ||
    echo "::warning::The purchase check could not run. The deploy stands. No alert goes out if the server never started it: is its receiver this checkout's (server-setup.sh mainnet --check)?"
fi
exit "$status"
