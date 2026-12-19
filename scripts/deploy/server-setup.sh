#!/usr/bin/env bash
# Run as root from a reviewed checkout, with private inputs outside it.
set -euo pipefail
umask 077

state_report() {
  local status=$? marker
  trap - EXIT
  printf 'site=%s phase=%s exit=%s\n' "$site" "$phase" "$status"
  for marker in prepared stopped final-backup timer-disabled imported activating verified undone archived; do
    if [[ -f $stage/$marker ]]; then printf 'completed %s\n' "$marker"; fi
  done
  exit "$status"
}

as_account() {
  local account=$1
  shift
  local run
  run=/run/user/$(id -u "$account")
  # systemd-run finds the user manager only through the bus address.
  runuser -u "$account" -- env XDG_RUNTIME_DIR="$run" DBUS_SESSION_BUS_ADDRESS="unix:path=$run/bus" "$@"
}
as_site() { as_account "$user" "$@"; }
put() {
  # The target account reads an inherited stream. It never needs access to
  # the staging directory or write access to the reviewed checkout.
  as_site bash -ec 'umask 077; tmp=$(mktemp "$2.XXXXXXXX"); cat > "$tmp"; chmod "$1" "$tmp"; mv -Tf "$tmp" "$2"' bash "$1" "$2"
}
manager() { as_site systemctl --user "$@"; }
legacy() { as_account kasor systemctl --user "$@"; }
mark() { touch "$stage/$1"; sync -f "$stage"; }

check_paths() {
  local status
  [[ -s $1 && ! -L $1 ]] || return 1
  # Match the legacy home as a path component, allowing the new hyphenated users.
  grep -qE "$old([^-[:alnum:]_]|$)" "$1" && return 1
  status=$?
  [[ $status == 1 ]]
}

check_settings() {
  check_paths "$1"
  [[ $(grep -c '^ORIGIN_SHARED_SECRET=' "$1") == 1 ]]
  grep -Eq '^ORIGIN_SHARED_SECRET=[0-9a-f]{64}(,[0-9a-f]{64})?$' "$1"
}

bind_rules() {
  local port=3216
  if [[ $site == mainnet ]]; then port=3217; fi
  printf '[Slice]\nSocketBindDeny=tcp:3216-3217\nSocketBindDeny=tcp:3316-3317\nSocketBindAllow=tcp:%s\nSocketBindAllow=tcp:%s\n' "$port" "$((port+100))"
}

protect_ports() {
  local uid slice drop group attached
  uid=$(id -u "$user")
  slice=user-$uid.slice
  drop=/etc/systemd/system/$slice.d/90-kasor-ports.conf
  if [[ $1 == install ]]; then
    install -d -m755 "${drop%/*}"
    bind_rules > "$drop"
    systemctl daemon-reload
    loginctl enable-linger "$user"
    systemctl start "user@$uid.service"
  fi
  cmp -s "$drop" <(bind_rules)
  [[ $(systemctl show "$slice" -p DropInPaths --value) == *"$drop"* ]]
  [[ $(systemctl show "$slice" -p NeedDaemonReload --value) == no ]]
  group=$(systemctl show "$slice" -p ControlGroup --value)
  [[ $group == "/user.slice/$slice" ]]
  attached=$(bpftool cgroup show "/sys/fs/cgroup$group" effective)
  grep -Eq '(^|[[:space:]])(cgroup_inet4_bind|inet4_bind|bind4)([[:space:]]|$)' <<< "$attached"
  grep -Eq '(^|[[:space:]])(cgroup_inet6_bind|inet6_bind|bind6)([[:space:]]|$)' <<< "$attached"
}

preflight() (
  phase=baseline-copy
  local tmp
  tmp=$(mktemp -d "$stage/preflight.XXXXXXXX")
  trap 'rm -rf -- "$tmp"' EXIT
  python3 -B origin-receive.py "$site" export "$src" "$tmp/records"
  manager stop "kasor-preflight@$site.service"
  as_site rm -rf -- "$root/test"
  as_site mkdir "$root/test"
  tar -C "$tmp" -cf - records | as_site tar --no-same-owner -xf - -C "$root/test"
  as_site "$home/bin/origin-receive.py" "$site" preflight
)

undo() {
  phase=undo
  [[ $site == mainnet && -f $stage/stopped && ! -f $stage/archived && -d $old/mainnet/kasor ]]
  [[ ! -e $root/pending ]]
  # Once enabled, returning to the prior tree requires explicit evidence that
  # the new service has taken no payments or other work since the import.
  if [[ -f $stage/activating ]]; then
    [[ $(readlink -f "$root/kasor") == "$root/releases/baseline" ]]
    [[ -f $stage/undo-safe && ! -L $stage/undo-safe && $stage/undo-safe -nt $stage/activating ]]
    [[ $(stat -c %u "$stage/undo-safe") == 0 ]]
    [[ $(manager show kasor-mainnet.service -p ActiveState --value) == inactive ]]
  fi
  manager disable --now kasor-mainnet.service kasor-recover@mainnet.timer kasor-backup@mainnet.timer
  manager stop kasor-recover@mainnet.service kasor-backup@mainnet.service
  as_site rm -f "$home/.ssh/authorized_keys"
  if as_site test -d "$state/records"; then
    as_site mv -T "$state/records" "$state/undone-$(date +%s)"
  fi
  legacy enable --now kasor-backup@mainnet.timer kasor-mainnet.service
  legacy is-active --quiet kasor-mainnet.service
  mark undone
  rm -f "$stage"/{stopped,final-backup,timer-disabled,imported,activating,verified,undo-safe}
}

stop_legacy() {
  if [[ ! -f $stage/stopped ]]; then
    phase=stop-legacy
    legacy disable --now kasor-mainnet.service
    mark stopped
  fi
  # The legacy server ends a normal stop with status 143, which systemd records as failed.
  [[ $(legacy show kasor-mainnet.service -p ActiveState --value) =~ ^(inactive|failed)$ ]]
  if [[ ! -f $stage/final-backup ]]; then
    phase=final-backup
    as_account kasor "$old/bin/kasor-backup" "$old/state/mainnet" >/dev/null 2>&1
    mark final-backup
  fi
  if [[ ! -f $stage/timer-disabled ]]; then
    phase=disable-legacy-backup
    legacy disable --now kasor-backup@mainnet.timer
    legacy stop kasor-backup@mainnet.service
    mark timer-disabled
  fi
}

seed_checkout() {
  # A site from before token pages has neither checkout file. The server makes each as an empty database on
  # its first start; making the same pair here lets every later step keep demanding all four record files.
  local file
  if [[ -e $1/checkout.sqlite || -e $1/checkout.sqlite.pages ]]; then return; fi
  for file in checkout.sqlite checkout.sqlite.pages; do
    as_account kasor python3 -c \
      'import sqlite3, sys; db = sqlite3.connect(sys.argv[1]); db.execute("pragma journal_mode=wal"); db.close()' "$1/$file"
  done
}

import_records() {
  local src=$1 from=$1 file suffix entry
  local -a files=()
  if [[ -d $src/records ]]; then from=$src/records; fi
  for file in purchases.sqlite checkout.sqlite checkout.sqlite.pages referrals.sqlite; do
    [[ -s $from/$file ]]
    for suffix in '' -wal -shm -journal; do
      entry=$file$suffix
      if [[ -e $from/$entry ]]; then
        [[ -f $from/$entry && ! -L $from/$entry ]]
        files+=("$entry")
      fi
    done
  done
  as_site mkdir -p "$state/backup"
  # The legacy mainnet account keeps its checked copies in purchase-backups.
  for entry in "$src"/{backup,purchase-backups}/purchases-"$network"-*.sqlite "$src/backup/accepted.jsonl"; do
    if [[ -f $entry ]]; then
      [[ ! -L $entry ]]
      put 600 "$state/backup/${entry##*/}" < "$entry"
    fi
  done
  local incoming
  incoming=$(as_site mktemp -d "$state/import-XXXXXXXX")
  tar -C "$from" -cf - "${files[@]}" | as_site tar --no-same-owner -xf - -C "$incoming"
  as_site mv -T "$incoming" "$state/records"
  sync -f "$state"
}

install_site() {
  local units=$home/.config/systemd/user release=$root/releases/baseline file
  phase=account
  if ! id "$user" >/dev/null 2>&1; then useradd --create-home --shell /bin/bash "$user"; fi
  home=$(getent passwd "$user" | cut -d: -f6)
  [[ $home == "$homes/$user" && ! -L $home ]]
  chmod 700 "$home"
  protect_ports install
  as_site mkdir -p "$home/bin" "$home/.ssh" "$units" "$root/releases" "$state"
  as_site chmod 700 "$home/.ssh"
  for file in origin-receive.py "kasor-$site.service" kasor-*@.service kasor-*@.timer; do
    put 700 "$home/bin/${file##*/}" < "$file"
    if [[ $file != origin-receive.py ]]; then
      as_site mv -f "$home/bin/$file" "$units/$file"
    fi
  done
  manager daemon-reload
  if [[ ! -f $stage/prepared ]]; then
    phase=prepare
    [[ ! -e $state/records ]]
    put 600 "$state/origin.env" < "$stage/origin.env"
    put 600 "$home/.config/backup.conf" < "$stage/backup.conf"
    if [[ -d $stage/private ]]; then
      as_site mkdir -p "$state/private"
      tar -C "$stage/private" -cf - . | as_site tar --no-same-owner -xf - -C "$state/private"
    fi
    if ! as_site test -d "$release"; then
      as_site systemd-run --user --quiet --collect --pipe --wait "$home/bin/origin-receive.py" "$site" bootstrap "$sha" < "$stage/origin.tar.gz"
    fi
    [[ $(as_site cat "$release/COMMIT") == "$sha" ]]
    as_site ln -sfnT "$release" "$root/kasor"
    mark prepared
  fi
  check_settings "$state/origin.env"
}

activate() {
  phase=backup-timer
  manager enable --now "kasor-backup@$site.timer"
  mark imported
  phase=start
  if [[ ! -f $stage/activating ]]; then mark activating; fi
  manager enable --now "kasor-recover@$site.timer" "kasor-$site.service"
  phase=verify
  as_site "$home/bin/origin-receive.py" "$site" verify
  manager start "kasor-backup@$site.service"
  mark verified
}

archive_legacy() {
  phase=archive
  local archive=${old%/*}/.kasor-retired
  [[ ! -e $old || ! -e $archive/kasor ]]
  if [[ ! -d $archive/kasor ]]; then
    [[ -d $old && ! -L $old && $old == "$homes/kasor" ]]
    usermod -L -s /usr/sbin/nologin kasor
    loginctl disable-linger kasor
    if loginctl show-user kasor >/dev/null 2>&1; then loginctl terminate-user kasor; fi
    if pgrep -u kasor >/dev/null; then return 1; fi
    install -d -m700 -o root -g root "$archive"
    mv -T "$old" "$archive/kasor"
  fi
  mark archived
}

main() {
  site=${1:-}
  case "$site" in beta) network=devnet ;; mainnet) network=mainnet ;; *) echo 'usage: server-setup.sh beta|mainnet [--check|--undo|--archive|--logins|--alerts|--receiver]' >&2; exit 2 ;; esac
  phase=prerequisites
  base=$HOME/kasor-bootstrap
  stage=$base/$site
  trap state_report EXIT
  [[ $EUID == 0 && ( $# == 1 || ( $# == 2 && $2 =~ ^--(check|undo|archive|logins|alerts|receiver)$ ) ) ]]
  cd "$(dirname "$0")"
  user=kasor-$site
  homes=$(useradd -D | sed -n 's/^HOME=//p')
  [[ $homes =~ ^/[a-zA-Z0-9/_-]+$ ]]
  home=$homes/$user
  root=$home/$site
  state=$home/state/$site
  old=$homes/kasor
  [[ $(stat -c %u:%a "$base") == 0:700 && $(stat -c %u:%a "$stage") == 0:700 ]]
  if [[ ${2:-} == --undo ]]; then undo; return; fi
  command -v bpftool >/dev/null
  [[ $(systemctl show cloudflared.service -p User --value) == cloudflared ]]
  systemctl is-active --quiet cloudflared.service
  [[ -x /usr/bin/rclone && $(node -p 'process.versions.node.split(".")[0]') == 22 ]]
  command -v corepack >/dev/null
  python3 -c 'import sys; assert sys.version_info >= (3,12)'
  if [[ $site == mainnet ]]; then
    # Mainnet depends on the existing beta account being unable to take its ports.
    (site=beta; user=kasor-beta; protect_ports check)
  fi
  if [[ $site == mainnet && ! -f $stage/archived ]]; then
    [[ -f $base/beta/verified && -f $base/beta-drilled ]]
    if [[ ! -f $stage/verified ]]; then
      [[ $(getent passwd kasor | cut -d: -f6) == "$old" && -d $old/mainnet/kasor && -x $old/bin/kasor-backup ]]
    fi
  fi
  if [[ ! -f $stage/prepared ]]; then
    check_settings "$stage/origin.env"
    [[ -s $stage/backup.conf && -s $stage/origin.tar.gz ]]
    sha=$(tar -xOzf "$stage/origin.tar.gz" COMMIT)
    [[ $sha =~ ^[0-9a-f]{40}$ && $(tar -xOzf "$stage/origin.tar.gz" SITE) == "$site" ]]
  else
    check_settings "$state/origin.env"
  fi
  one_key "$stage/deploy.pub"
  if [[ ${2:-} == --logins ]]; then
    # Rewrites who may log in to a finished site, from the keys in the stage, and changes nothing else.
    phase=authorize
    [[ -f $stage/verified ]]
    authorize
    phase=complete
    return
  fi
  if [[ ${2:-} == --alerts ]]; then
    # Installs the alert follower of a finished site from the stage's alert.env, and changes nothing else.
    phase=alerts
    [[ -f $stage/verified ]]
    alerts
    phase=complete
    return
  fi
  if [[ ${2:-} == --receiver ]]; then
    # Replaces the receiver of a finished site with this checkout's, and changes nothing else.
    phase=receiver
    [[ -f $stage/verified ]]
    receiver
    phase=complete
    return
  fi
  if [[ $site == beta && ! -f $stage/imported ]]; then [[ -d $stage/export ]]; fi
  run_plan "${2:-}"
}

run_plan() {
  if [[ ${1:-} == --archive ]]; then
    [[ $site == mainnet && -f $stage/verified && ! -f $stage/archived ]]
    protect_ports check
    as_site "$home/bin/origin-receive.py" "$site" verify
    archive_legacy
    return
  fi
  if [[ ${1:-} == --check ]]; then
    phase=vpc-target
    # The coordinator records the Cloudflare destination in the root-only stage.
    local port=3216
    if [[ $site == mainnet ]]; then port=3217; fi
    cmp -s "$stage/vpc-target" <(printf '127.0.0.1:%s\n' "$port")
    phase=port-protection
    protect_ports check
    if [[ -f $stage/verified ]]; then
      phase=logins
      cmp -s <(logins) "$home/.ssh/authorized_keys"
      phase=receiver
      as_site cmp -s "$home/bin/origin-receive.py" - < origin-receive.py
      phase=port-protection
      as_site "$home/bin/origin-receive.py" "$site" check
      manager is-active --quiet "kasor-$site.service"
      manager is-active --quiet "kasor-backup@$site.timer"
      manager is-active --quiet "kasor-recover@$site.timer"
      if [[ -f $stage/alert.env ]]; then
        phase=alerts
        as_site cmp -s "$home/bin/kasor-alert.py" - < kasor-alert.py
        as_site cmp -s "$state/alert.env" - < "$stage/alert.env"
        manager is-active --quiet "kasor-alert@$site.service"
        # Asks Telegram for the chat with the installed settings: a revoked token or a lost chat fails the check.
        as_site "$home/bin/kasor-alert.py" "$site" reach
      fi
    fi
    phase=checked
    return
  fi
  install_site
  if [[ ! -f $stage/imported ]]; then
    src=$stage/export
    if [[ $site == mainnet ]]; then
      src=$old/state/mainnet
      if [[ ! -f $stage/stopped ]]; then
        phase=seed-checkout
        seed_checkout "$src"
        phase=baseline-preflight
        preflight
      fi
      stop_legacy
    fi
    phase=import
    if ! as_site test -d "$state/records"; then import_records "$src"; fi
  fi
  activate
  phase=authorize
  authorize
  phase=complete
}

site_port() {
  if [[ $site == mainnet ]]; then echo 3217; else echo 3216; fi
}

logins() {
  printf 'restrict,command="%s/bin/origin-receive.py %s" %s\n' "$home" "$site" "$(<"$stage/deploy.pub")"
  # The operator board's key opens one thing: a forward to this site's own origin. It runs no command and gets no shell.
  if [[ -f $stage/board.pub ]]; then
    printf 'restrict,port-forwarding,permitopen="127.0.0.1:%s",command="/bin/false" %s\n' "$(site_port)" "$(<"$stage/board.pub")"
  fi
}

one_key() {
  [[ $(wc -l < "$1") == 1 ]]
  grep -qE '^ssh-ed25519 [A-Za-z0-9+/=]+( [A-Za-z0-9@._-]*)?$' "$1"
}

authorize() {
  if [[ -f $stage/board.pub ]]; then
    one_key "$stage/board.pub"
    [[ $(cut -d' ' -f2 "$stage/board.pub") != "$(cut -d' ' -f2 "$stage/deploy.pub")" ]]
  fi
  logins | put 600 "$home/.ssh/authorized_keys"
}

alert_settings() {
  [[ -s $1 && ! -L $1 && $(grep -c '' "$1") == 2 ]]
  [[ $(grep -cE '^ALERT_TELEGRAM_TOKEN=[0-9]+:[A-Za-z0-9_-]{35}$' "$1") == 1 ]]
  [[ $(grep -cE '^ALERT_TELEGRAM_CHAT=-?[0-9]+$' "$1") == 1 ]]
}

receiver() {
  # A deploy never replaces the receiver. The running site keeps the copy it started with; the next deploy, timer or
  # purchase check runs this one, which first proves itself against the running site.
  put 700 "$home/bin/origin-receive.py" < origin-receive.py
  as_site "$home/bin/origin-receive.py" "$site" check
}

alerts() {
  alert_settings "$stage/alert.env"
  put 700 "$home/bin/kasor-alert.py" < kasor-alert.py
  put 600 "$home/.config/systemd/user/kasor-alert@.service" < kasor-alert@.service
  # The operator's own message proves the new settings before they replace the ones in use.
  put 600 "$state/alert.env.new" < "$stage/alert.env"
  as_site "$home/bin/kasor-alert.py" "$site" test "$state/alert.env.new"
  as_site mv -Tf "$state/alert.env.new" "$state/alert.env"
  manager daemon-reload
  manager enable "kasor-alert@$site.service"
  manager restart "kasor-alert@$site.service"
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then main "$@"; fi
