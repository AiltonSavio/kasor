#!/usr/bin/env python3
"""Install outside the releases. One forced command and lock per site."""
from contextlib import closing, contextmanager
import json
import socket
import signal
import fcntl
import hashlib
import http.client
import os
from pathlib import Path
import re
import shutil
import pwd
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time

SITES = {"beta": ("devnet", 3216), "mainnet": ("mainnet", 3217)}
FILES = ("purchases.sqlite", "checkout.sqlite", "checkout.sqlite.pages", "referrals.sqlite")
PULLS = "social.sqlite"
# What this site accepted, newest last: one line for each Worker version and origin commit that went live together.
SERVED = "served.jsonl"
# Every build carries the schema version of each record file as its own code creates it (docs/adr/0024).
SCHEMAS = "apps/web/src/server/record-schemas.json"


class Refused(Exception):
    """Going back was refused before anything changed. The reason is shown to the operator."""


def require(ok):
    if not ok:
        raise RuntimeError("deployment invariant failed")


def run(*args, cwd=None):
    return subprocess.run(args, cwd=cwd, check=True, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout.decode().strip()


def unit(action, name):
    return run("systemctl", "--user", action, name)


def sync(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def link(path, target):
    tmp = path.with_suffix(".next")
    tmp.unlink(missing_ok=True)
    tmp.symlink_to(target)
    tmp.replace(path)
    sync(path.parent)


def timing(label, seconds):
    # Never let a disconnected SSH client's diagnostic pipe interrupt a switch.
    try:
        print(f"phase {label} {seconds:.3f}s", file=sys.stderr, flush=True)
    except OSError:
        pass


# A switch holds sales from its start until the publisher's finish clears it. Inside every limit that can take
# about 800 seconds: drain, snapshot and held_start here (315), then the publisher's storage delete, Worker deploy,
# check and finish with their own waits. Past this the switch is abandoned and the recover timer rolls it back.
ABANDONED_AFTER = 900


@contextmanager
def phase(label, seconds):
    started = time.monotonic()
    def expired(*_):
        raise RuntimeError(label)
    previous = signal.signal(signal.SIGALRM, expired)
    signal.alarm(seconds)
    try:
        yield
    finally:
        signal.alarm(0)
        signal.signal(signal.SIGALRM, previous)
        timing(label, time.monotonic() - started)


class LocalProbe(http.client.HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self.host)


def probe(host, port, commit, network, version=None):
    for path, status in [("/", 200), ("/api/packs", 200), ("/api/cc/generatePack", 400)]:
        for _ in range(8):
            conn = (http.client.HTTPSConnection(host, timeout=6) if version
                    else LocalProbe(host, timeout=6))
            try:
                # HTTPConnection would otherwise send the Unix path as Host.
                headers = {} if version else {"Host": f"127.0.0.1:{port}"}
                if status == 400:
                    conn.request("POST", path, b"x", {**headers, "Content-Type": "application/json"})
                else:
                    conn.request("GET", path, headers=headers)
                response = conn.getresponse()
                if (response.status == status and
                    (status != 400 or response.getheader("x-kasor-origin") == commit) and
                    (not version or status != 400 or
                     (response.getheader("x-kasor-network") == network and
                      response.getheader("x-kasor-version") == version))):
                    break
            except (OSError, http.client.HTTPException):
                pass
            finally:
                conn.close()
            time.sleep(2)
        else:
            raise RuntimeError("probe failed")


def invocation_id(name, allow_stopped=False):
    value = run("systemctl", "--user", "show", name, "-p", "InvocationID", "--value")
    if allow_stopped and (not value or value == "0" * 32):
        return None
    require(re.fullmatch("[0-9a-f]{32}", value))
    return value


def marker(name):
    site = name.split("@")[-1] if "@" in name else name.removeprefix("kasor-")
    return Path.home() / site / ("trial.run" if "@" in name else "live.run")


def read_marker(name):
    try:
        return json.loads(marker(name).read_text())
    except (OSError, ValueError):
        return {}


def listening(name, port, proc=Path("/proc")):
    pid = run("systemctl", "--user", "show", name, "-p", "MainPID", "--value")
    require(pid.isdecimal() and int(pid) > 1)
    # Reject competing binds on any address, including IPv6 and wildcard sockets.
    listeners = []
    for table in ("tcp", "tcp6"):
        for line in (proc / "net" / table).read_text().splitlines()[1:]:
            row = line.split()
            if row[3] == "0A" and row[1].endswith(f":{port:04X}"):
                require(table == "tcp" and row[1] == f"0100007F:{port:04X}")
                listeners.append(row[9])
    require(len(listeners) == 1)
    for fd in (proc / pid / "fd").iterdir():
        try:
            if os.readlink(fd) == f"socket:[{listeners[0]}]":
                return
        except FileNotFoundError:
            continue
    raise RuntimeError("origin port owner mismatch")


def secrets_for_probe(text):
    values = [line.split("=", 1)[1] for line in text.splitlines()
              if line.startswith("ORIGIN_SHARED_SECRET=")]
    require(len(values) == 1 and re.fullmatch("[a-f0-9]{64}(,[a-f0-9]{64})?", values[0]))
    return values[0].split(",")


def authenticated_probe(site, name, port, commit):
    # Only send an authentication header after checking the listener's owner.
    for secret in secrets_for_probe((Path.home() / "state" / site / "origin.env").read_text()):
        listening(name, port)
        with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=5)) as conn:
            conn.request("HEAD", "/_kasor-ready", headers={"x-kasor-origin-auth": secret})
            response = conn.getresponse()
            require(response.status == 204 and response.getheader("x-kasor-origin") == commit)


def up(name, port, commit, mode="enabled"):
    # A listener alone could belong to another process. Bind it to this boot,
    # release and systemd invocation without depending on retained journal data.
    for _ in range(120):
        status = read_marker(name)
        if (status.get("id") and status.get("mode") == mode and status.get("commit") == commit
                and status.get("id") == invocation_id(name, allow_stopped=True)):
            try:
                listening(name, port)
                require(unit("is-active", name) == "active")
                require(status["id"] == invocation_id(name))
                return status
            except OSError:
                pass
        time.sleep(.5)
    raise RuntimeError("origin did not become ready")


def dependencies(name, port, commit, network):
    probe(str(marker(name)) + ".sock", port, commit, network)


def sound(name, port, commit, network):
    status = up(name, port, commit, "held")
    dependencies(name, port, commit, network)
    log = run("journalctl", "--user", "--no-pager", "-o", "cat",
              "_SYSTEMD_INVOCATION_ID=" + status["id"])
    require(f'"msg":"purchases-started","network":"{network}"' in log)
    require(f'"msg":"origin-held","commit":"{commit}"' in log)
    require(status["id"] == invocation_id(name))
    require(not any(word in log for word in ("packs-paused", "community-pages-off",
                                              "referrals-off", "checkout-off", "pack-split-runner-off")))


def prune_quarantine(folder):
    copies = sorted((p for p in folder.iterdir() if p.is_dir() and not p.is_symlink()
                     and re.fullmatch(r"\d{8}-\d{6}-.+", p.name) and (p / "records").is_dir()),
                    key=lambda p: p.stat().st_mtime_ns, reverse=True)
    for expired in copies[3:]:
        shutil.rmtree(expired)


def copy_for_test(state, network, dest, *, allow_flat=False, stopped=False):
    dest.mkdir()
    files = FILES
    if network == "devnet":
        # Its server locks the board file, so a copy would wait forever; a switch snapshots it while stopped.
        files += tuple(name for name in ("rooms.sqlite", "funded-rooms.sqlite") if (state / "records" / name).exists())
    for file in files:
        source = state / "records" / file
        if allow_flat and not (state / "records").exists():
            source = state / file
        if file == FILES[0]:
            # The live WAL owner excludes even readers. Use its checked backup.
            folder = state / "backup"
            if allow_flat and not folder.exists():
                folder = state / "purchase-backups"  # the legacy mainnet account's name for it
            backup = max(folder.glob(f"purchases-{network}-*.sqlite"))
            if time.time() - backup.stat().st_mtime < 1800:
                source = backup
            else:
                # A server that died stopped writing backups, and that is when a release is most needed.
                # Nothing owns its file then, so the file itself is read. A running one with stale backups refuses.
                require(stopped)
        require(source.is_file() and not source.is_symlink())
        with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as db, \
                closing(sqlite3.connect(dest / file)) as out:
            db.backup(out)
            require(out.execute("pragma integrity_check").fetchall() == [("ok",)])


def copy_split_records(records, dest):
    # Lines are appended or a whole file is replaced, so a copy of a running server's files is sound.
    for file in records.glob(f"{SPLIT_RECORDS}*"):
        if file.is_file() and not file.is_symlink():
            shutil.copyfile(file, dest / file.name)


def backup(site):
    home = Path.home()
    root = home / site
    state = home / "state" / site
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        dest = Path(tmp) / "records"
        with (root / "records.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            release = (root / "kasor").resolve(strict=True)
            if not (release / "ENABLED").is_file():
                return
            require((release / "ENABLED").read_text().strip() == (release / "COMMIT").read_text().strip())
            # Only the listed SQLite snapshots, the Pack Split records and the
            # acceptance journal leave this account. Never walk the state tree or open live purchases.
            copy_for_test(state, SITES[site][0], dest)
            copy_split_records(state / "records", dest)
            journal = state / "backup/accepted.jsonl"
            if journal.exists():
                require(not journal.is_symlink())
                shutil.copyfile(journal, dest / journal.name)
        config = home / ".config/backup.conf"
        require(not config.is_symlink() and config.stat().st_uid == os.getuid()
                and not config.stat().st_mode & 0o077)
        prefix = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
        subprocess.run(["/usr/bin/rclone", "--config", config, "copy", dest,
                        f"r2:kasor-{site}-backups/{site}/{prefix}"],
                       env={"HOME": str(home)}, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, check=True, timeout=480)


def space(root, records, extra=0):
    size = sum(p.stat().st_size for p in records.rglob("*") if p.is_file())
    require(shutil.disk_usage(root).free >= 2 * size + extra + 512 * 1024**2)


class Counted:
    """The upload, counting what arrived, so a slow one reports how far it got."""
    def __init__(self, stream, first=b""):
        self.stream, self.first, self.count = stream, first, len(first)

    def read(self, size=-1):
        if self.first:
            data, self.first = self.first[:size if size >= 0 else None], self.first[size:] if size >= 0 else b""
            return data
        data = self.stream.read(size)
        self.count += len(data)
        return data


def fetch(site, commit, dest):
    # The runner stored the release in this site's bucket. Only this account's own storage key reads it.
    config = Path.home() / ".config/backup.conf"
    require(not config.is_symlink() and config.stat().st_uid == os.getuid() and not config.stat().st_mode & 0o077)
    subprocess.run(["/usr/bin/rclone", "--config", config, "copyto",
                    f"r2:kasor-{site}-backups/releases/{commit}.tar.gz", dest],
                   env={"HOME": str(Path.home())}, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, check=True, timeout=240)


def unpack(release, site, commit):
    # The release arrives on the connection itself, or as "sha256:<digest>" naming the copy in storage:
    # a runner's link to this server has been as slow as 0.1 MB a second, its link to storage is not.
    first = sys.stdin.buffer.read(7)
    stored = None
    try:
        if first == b"sha256:":
            digest = sys.stdin.buffer.read(65).decode("ascii", "replace").strip()
            require(re.fullmatch("[0-9a-f]{64}", digest))
            stored = release.with_name(release.name + ".tar.gz")
            fetch(site, commit, stored)
            found = hashlib.sha256()
            with stored.open("rb") as file:
                for block in iter(lambda: file.read(1024 * 1024), b""):
                    found.update(block)
            require(found.hexdigest() == digest)
            upload = Counted(stored.open("rb"))
        else:
            upload = Counted(sys.stdin.buffer, first)
        try:
            with tarfile.open(fileobj=upload, mode="r|gz") as archive:
                for item in archive:
                    require(item.isfile() or item.isdir())
                    require("node_modules" not in Path(item.name).parts)
                    archive.extract(item, release, filter="data")
        except BaseException:
            print(f"received {upload.count} bytes", file=sys.stderr)
            raise
        finally:
            if stored:
                upload.stream.close()
    finally:
        if stored:
            stored.unlink(missing_ok=True)
    require((release / "COMMIT").read_text().strip() == commit)
    require((release / "SITE").read_text().strip() == site)
    require((release / "apps/web/.next/BUILD_ID").is_file())
    require(not (release / "ENABLED").exists())


def copy_release(source, release, site, commit):
    # A kept release becomes a candidate the way an upload does: its sources and build, then a fresh install.
    # Its dependencies, its acceptance and what it cached while it ran stay behind.
    def left_out(folder, names):
        here = Path(folder)
        return [name for name in names if name == "node_modules"
                or (here == source and name in ("ENABLED", "accept"))
                or (here == source / "apps/web/.next" and name == "cache")]
    shutil.copytree(source, release, symlinks=True, ignore=left_out, dirs_exist_ok=True)
    require((release / "COMMIT").read_text().strip() == commit)
    require((release / "SITE").read_text().strip() == site)
    require((release / "apps/web/.next/BUILD_ID").is_file())
    require(not (release / "ENABLED").exists())


def served(root):
    try:
        text = (root / SERVED).read_text()
    except FileNotFoundError:
        return []
    lines = [json.loads(line) for line in text.splitlines() if line.strip()]
    require(all(re.fullmatch("[0-9a-f]{40}", line["commit"]) and re.fullmatch("[0-9a-f-]{36}", line["worker"])
                and isinstance(line["at"], float) for line in lines))
    require(all(isinstance(pair, list) and len(pair) == 2 and all(isinstance(part, str) for part in pair)
                for pair in (line["withdraws"] for line in lines if "withdraws" in line)))
    return lines


def note_served(root, commit, worker):
    lines = served(root)
    pair = (commit, worker)
    if lines and (lines[-1]["commit"], lines[-1]["worker"]) == pair:
        return
    entry = dict(commit=commit, worker=worker, at=time.time())
    # Every upload is a new Worker version, so a pair seen before can only be a return to it: the pair it left
    # is withdrawn, on every line that names it, and is never gone back to.
    if any((line["commit"], line["worker"]) == pair for line in lines):
        entry["withdraws"] = [lines[-1]["commit"], lines[-1]["worker"]]
    tmp = root / (SERVED + ".next")
    tmp.write_text("".join(json.dumps(line) + "\n" for line in [*lines[-49:], entry]))
    sync(tmp)
    tmp.replace(root / SERVED)
    sync(root)


def schemas(release):
    try:
        found = json.loads((release / SCHEMAS).read_text())
    except (OSError, ValueError):
        return None
    if not (isinstance(found, dict) and found and all(type(v) is int for v in found.values())):
        return None
    return found


def packages(release):
    try:
        return sorted(os.listdir(release / "node_modules/.pnpm"))
    except FileNotFoundError:
        return []


def install(release, kept=None):
    require(run("corepack", "pnpm@10.24.0", "--version", cwd=release) == "10.24.0")
    command = ["corepack", "pnpm@10.24.0", "install", "--ignore-scripts", "--frozen-lockfile",
               "--filter", "./apps/web..."]
    if kept:
        # A kept release was installed here once, so the server's own store holds its packages: going back
        # should not wait on a registry, and asks it only for one the store lost.
        command.append("--prefer-offline")
    run(*command, cwd=release)
    # pnpm skips an optional package it cannot get and still succeeds. The candidate must hold exactly what
    # the kept release holds, or it is not that release.
    require(not kept or packages(release) == packages(kept))


def pull_record(site, enabled, records):
    # A community's Pulls are recorded on beta only, by the enabled server, in the records folder so a switch
    # snapshots and restores them with the rest. The file's place is never taken from the settings file.
    os.environ.pop("SOCIAL_DB_FILE", None)
    if site == "beta" and enabled and os.getenv("SOCIAL_ID_SECRET", "").strip():
        os.environ["SOCIAL_DB_FILE"] = str(records / PULLS)
    else:
        os.environ.pop("SOCIAL_ID_SECRET", None)


# The community bots' settings (docs/adr/0023), sent by each deploy from the site's GitHub environment. A bot runs
# only when its switch says "on" and its token is here; the server reads the file again when it changes.
BOT_SETTINGS = {
    "TELEGRAM_BOT": r"on|off",
    "DISCORD_BOT": r"on|off",
    "TELEGRAM_BOT_TOKEN": r"[0-9]{6,12}:[A-Za-z0-9_-]{30,64}",
    "DISCORD_BOT_TOKEN": r"[A-Za-z0-9_-]{16,40}\.[A-Za-z0-9_-]{4,12}\.[A-Za-z0-9_-]{20,64}",
}


def bots_request(site, command):
    """`bots <site> <commit>`: the bots' settings follow on the connection."""
    match = re.fullmatch(r"bots (beta|mainnet) [a-f0-9]{40}", command)
    if match:
        require(match[1] == site)
    return bool(match)


def bots(site):
    # Written apart from any release, so a deploy that changes nothing else still lands a changed setting.
    # A refusal names no line: the values are secrets.
    text = sys.stdin.buffer.read(4097)
    require(len(text) <= 4096)
    require(text.isascii())
    settings = {}
    for line in text.decode("ascii").splitlines():
        if not line.strip():
            continue
        name, equals, value = line.partition("=")
        require(equals and name in BOT_SETTINGS and name not in settings
                and re.fullmatch(BOT_SETTINGS[name], value))
        settings[name] = value
    target = Path.home() / "state" / site / "bots.env"
    new = target.with_name("bots.env.new")
    new.unlink(missing_ok=True)
    # Created private, so the tokens are never readable by another account, even for a moment.
    with os.fdopen(os.open(new, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as file:
        file.write("".join(f"{name}={value}\n" for name, value in settings.items()))
        file.flush()
        os.fsync(file.fileno())
    new.replace(target)
    sync(target.parent)


def bot_settings(site, enabled):
    # Only the enabled live server may call a platform; a trial or held one is never told where the tokens are.
    os.environ.pop("BOTS_FILE", None)
    os.environ.pop("BOTS_OFF_FILE", None)
    if enabled:
        state = Path.home() / "state" / site
        os.environ.update(BOTS_FILE=str(state / "bots.env"), BOTS_OFF_FILE=str(state / "bots.off"))


ROOM_RECORDS = {"ROOMS_DB_FILE": "rooms.sqlite", "FUNDED_ROOMS_DB_FILE": "funded-rooms.sqlite",
                "BOARD_DB_FILE": "board.sqlite"}


def room_record(network, records):
    for key, name in ROOM_RECORDS.items():
        os.environ.pop(key, None)
        if network == "devnet":
            path = records / name
            require(not path.is_symlink())
            os.environ[key] = str(path)


def signing_key(site, enabled, name):
    """The site's own key file, only for the enabled beta server; None without one. A key others can read refuses."""
    path = Path.home() / "state" / site / "private" / name
    if site != "beta" or not enabled or not (path.is_symlink() or path.exists()):
        return None
    require(path.is_file() and not path.is_symlink() and path.stat().st_uid == os.getuid()
            and not path.stat().st_mode & 0o077)
    return str(path)


def room_key(site, enabled):
    # Only the enabled beta server may sign for a funded room; without the file, rooms take no Entry.
    os.environ.pop("ROOM_SERVER_KEY_FILE", None)
    path = signing_key(site, enabled, "room-server.json")
    if path:
        os.environ["ROOM_SERVER_KEY_FILE"] = path


SPLIT_RECORDS = "pack-split.jsonl"
# The devnet program's shared payment accounts. The table is public: any server may use it.
SPLIT_TABLE = "jg9YrwYVak6zGAuNiM5cvZnhgFe4jDpGFUXR3UDa2Mi"


def split_lane(site, enabled, records):
    # Only the enabled beta server may run Pack Splits, with the key made on it and never from the settings file.
    # Its records stay in the records folder, so a switch snapshots and restores them with the rest.
    for key in ("PACK_SPLIT_SERVER_KEY_FILE", "PACK_SPLIT_RECORDS_FILE", "PACK_SPLIT_LOOKUP_TABLE"):
        os.environ.pop(key, None)
    path = signing_key(site, enabled, "split-server.json")
    if path:
        os.environ.update(PACK_SPLIT_SERVER_KEY_FILE=path, PACK_SPLIT_RECORDS_FILE=str(records / SPLIT_RECORDS),
                          PACK_SPLIT_LOOKUP_TABLE=SPLIT_TABLE)


def serve(site, trial):
    # systemd loads the server-only EnvironmentFile. Override every mutable path.
    root = Path.home() / site
    state = Path.home() / "state" / site
    network, port = SITES[site]
    release = (root / ("candidate" if trial else "kasor")).resolve(strict=True)
    records = (root / "test" if trial else state) / "records"
    require((release / "SITE").read_text().strip() == site)
    require(all((records / f).is_file() for f in FILES))
    require(os.getenv("TOKEN_PACK_ORIGIN"))
    for key, value in os.environ.items():
        if value and key.endswith(("_KEY_FILE", "_APPS_FILE")):
            require(Path(value).is_absolute() and Path(value).is_file() and os.access(value, os.R_OK))
    commit = (release / "COMMIT").read_text().strip()
    enabled = not trial and (release / "ENABLED").exists()
    if enabled:
        require((release / "ENABLED").read_text().strip() == commit)
    elif not trial:
        require((root / "pending/new").resolve() == release and not (root / "pending/restoring").exists())
    scratch = root / ("test" if trial else "held")
    if not enabled:
        scratch.mkdir(exist_ok=True)
        os.environ.pop("ALERT_WEBHOOK_URL", None)
        if os.getenv("PACK_STOCK_FILE"):
            os.environ["PACK_STOCK_FILE"] = str(scratch / "stock.json")
    os.environ.update(
        NODE_ENV="production", KASOR_HOST="origin", NEXT_PUBLIC_NETWORK=network,
        PORT=str(port + (100 if trial else 0)),
        KASOR_RUN_FILE=str(root / ("trial.run" if trial else "live.run")),
        NEXT_MANUAL_SIG_HANDLE="1", KASOR_COMMIT=commit,
        KASOR_MODE="enabled" if enabled else "held",
        PURCHASE_DB_FILE=str(records / FILES[0]), CHECKOUT_DB_FILE=str(records / FILES[1]),
        REFERRAL_DB_FILE=str(records / FILES[3]), PURCHASE_BACKUP_DIR=str((state if enabled else scratch) / "backup"),
    )
    room_record(network, records)
    room_key(site, enabled)
    split_lane(site, enabled, records)
    pull_record(site, enabled, records)
    bot_settings(site, enabled)
    os.chdir(release / "apps/web")
    os.execlp("node", "node", "scripts/origin.mjs")


PUBLIC = {"beta": "https://beta.kasor.app", "mainnet": "https://kasor.app"}


def purchase_check_request(site, command):
    """`purchase-check <site> <commit> [forced]` as (commit, forced), or None for any other command."""
    match = re.fullmatch(r"purchase-check (beta|mainnet) ([a-f0-9]{40})( forced)?", command)
    if not match:
        return None
    require(match[1] == site)
    return match[2], bool(match[3])


def has_purchase_check(site):
    """False for a live release built before the check existed, as after going back to one: nothing is run for it."""
    return (Path.home() / site / "kasor/apps/web/scripts/purchase-check.ts").is_file()


def purchase_check_unit(site, commit, forced):
    # One named unit, so the alert follower knows whose lines these are. A failed step is told by its own line and
    # exits clean; any other ending fails the unit, which the follower tells too. It takes no deploy lock.
    return ["systemd-run", "--user", "--quiet", "--collect", "--wait", "--unit", f"kasor-purchase-check-{site}",
            "-p", "RuntimeMaxSec=240",
            str(Path(__file__).resolve()), site, "purchase-check", commit, *(["forced"] if forced else [])]


def purchase_check(site, commit, forced):
    """Walks a purchase and a sale on the public site, signing nothing, with the live release's own code."""
    release = (Path.home() / site / "kasor").resolve(strict=True)
    environment = {"HOME": os.environ["HOME"], "PATH": os.environ["PATH"], "KASOR_COMMIT": commit}
    if forced:
        environment["PURCHASE_CHECK_FORCE_FAIL"] = "1"
    os.chdir(release / "apps/web")
    os.execvpe("node", ["node", "node_modules/tsx/dist/cli.mjs", "scripts/purchase-check.ts",
                        "--site", PUBLIC[site], "--journal"], environment)


def parse(site, command):
    match = re.fullmatch(r"(deploy|rollback|finish|check|report|previous|back|served) (beta|mainnet) ([a-f0-9]{40})"
                         r"(?: ([a-f0-9-]{36}) (beta|preview|apex)| release ([a-f0-9-]{36}))?", command)
    require(match and match[2] == site and (match[1] == "check") == bool(match[4])
            and (not match[6] or match[1] == "deploy"))
    return match[1], match[3], match[4], match[5], match[6]


def receive(site, command=None):
    args = parse(site, command) if command else ("recover", None, None, None, None)
    with (Path.home() / site / "deploy.lock").open("a") as lock:
        started = time.monotonic()
        deadline = started + 300
        while True:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if not command:
                    return  # the timer tries again next minute
                if time.monotonic() >= deadline:
                    raise TimeoutError("deploy lock")
                time.sleep(1)
        if command:
            timing("lock", time.monotonic() - started)
        change(site, *args)


def change(site, action, commit, version, address, release_hold=None):
    network, port = SITES[site]
    root = Path.home() / site
    state = Path.home() / "state" / site
    releases = root / "releases"
    live = root / "kasor"
    pending = root / "pending"
    records = state / "records"
    name = "kasor-" + site
    trial = "kasor-preflight@" + site
    test = root / "test"

    def current():
        path = live.resolve(strict=True)
        require(live.is_symlink() and path.parent == releases)
        return path

    def sha(path):
        return (path / "COMMIT").read_text().strip()

    def stopped():
        try:
            return unit("is-active", name) != "active"
        except subprocess.CalledProcessError:
            return True

    def active(path):
        return (path / "ENABLED").is_file() and (path / "ENABLED").read_text().strip() == sha(path)

    def clear_pending():
        # Retire atomically so partial cleanup can never look like a switch.
        with tempfile.TemporaryDirectory(dir=root) as tmp:
            pending.rename(Path(tmp) / "completed")
        if test.exists():
            shutil.rmtree(test)

    def end_pause(status):
        start = root / "refusing"
        if start.exists():
            since = float(start.read_text())
            ready = status["at"]
            timing("refused", max(0, (ready if ready >= since else time.time()) - since))
            start.unlink()
        if (root / "held").exists():
            shutil.rmtree(root / "held")

    def verify_enabled():
        release = current()
        require(active(release))
        with phase("enabled_local", 135):
            # If interrupted between accepting and restarting, only the proven
            # held invocation needs restarting. Never bounce an enabled process.
            info = read_marker(name)
            if (info.get("mode") == "held" and info.get("commit") == sha(release)
                    and info.get("id") == invocation_id(name, allow_stopped=True)):
                unit("restart", name)
            else:
                # A stopped unit keeps its last InvocationID, so that id cannot
                # say whether it runs. Starting a running unit changes nothing.
                unit("start", name)
            status = up(name, port, sha(release))
            end_pause(status)

    def accept():
        release = current()
        require(release == (pending / "new").resolve())
        old = (pending / "old").resolve()
        if not active(release):
            require((pending / "checked").is_file() and (pending / "checked").read_text() == sha(release))
            # The public check already tested this exact invocation. No second
            # catalogue rebuild in the refusal window.
            require(up(name, port, sha(release), "held")["id"] == (pending / "checked-run").read_text())
            (release / "accept").write_text(sha(release))
            sync(release / "accept")
            (release / "accept").replace(release / "ENABLED")
            sync(release)
        # ENABLED is the irreversible decision. Backup eligibility follows the
        # link and this marker, independent of pending or external services.
        note()
        verify_enabled()
        clear_pending()
        kept = [p for p in releases.iterdir() if p not in (release, old)
                and not p.is_symlink() and (p / "ENABLED").is_file()]
        # Going back leaves the folder it copied from: the same commit as the live release, and no use again.
        twins = [p for p in kept if sha(p) == sha(release)]
        older = sorted((p for p in kept if p not in twins),
                       key=lambda p: (p / "ENABLED").stat().st_mtime, reverse=True)
        for expired in twins + older[1:]:
            shutil.rmtree(expired)

    def note():
        # Every path to an accepted release passes here, whoever asked for it: the publisher's finish, a rollback
        # that found the release already enabled, the timer. A journal that cannot be written never fails an
        # accepted release: going back then refuses for want of a line naming what is live.
        try:
            seen = json.loads((root / "checked.json").read_text())
            if seen["commit"] == sha(current()):
                note_served(root, seen["commit"], seen["worker"])
        except Exception as error:
            try:
                print(f"accepted release not recorded ({type(error).__name__}): going back will refuse "
                      "until the next deploy", file=sys.stderr, flush=True)
            except OSError:
                pass

    def target():
        # Decided in one place for the question and for the switch, so the release the publisher was told
        # is the one switched to. The folder is None when only the Worker differs.
        if pending.exists():
            raise Refused("a switch is pending: let it finish or roll back first")
        release = current()
        require(active(release))
        try:
            lines = served(root)
        except Exception:
            raise Refused("the record of accepted releases cannot be read") from None
        if not lines or lines[-1]["commit"] != sha(release):
            raise Refused("this server has no record of accepting the live release: "
                          "it keeps one from the first deploy after the receiver was installed")
        now = lines[-1]
        withdrawn = [line["withdraws"] for line in lines if "withdraws" in line]
        chosen = next((line for line in reversed(lines[:-1]) if [line["commit"], line["worker"]] not in withdrawn
                       and (line["commit"], line["worker"]) != (now["commit"], now["worker"])), None)
        if not chosen:
            raise Refused("no earlier release is recorded")
        if chosen["commit"] == now["commit"]:
            return chosen, None, now["worker"]
        folder = next((p for p in sorted(releases.iterdir()) if p != release and not p.is_symlink()
                       and p.is_dir() and active(p) and sha(p) == chosen["commit"]), None)
        if not folder:
            raise Refused(f"release {chosen['commit']} is no longer kept on the server")
        old, new = schemas(folder), schemas(release)
        for path, listed in ((folder, old), (release, new)):
            if listed is None:
                raise Refused(f"release {sha(path)} was built before releases carried their record schema versions")
        for file, version in old.items():
            if new.get(file) != version:
                raise Refused(f"release {sha(release)} changed {file} from schema {version} to {new.get(file)}: "
                              f"{chosen['commit']} cannot open today's records. Go forward: revert it on the "
                              "branch and push, after that schema's downgrade from its decision record if the "
                              "revert cannot open the file either")
        return chosen, folder, now["worker"]

    def rollback():
        if not pending.exists():
            verify_enabled()
            return
        old = (pending / "old").resolve(strict=True)
        new = (pending / "new").resolve(strict=True)
        require(old.parent == new.parent == releases and active(old) and current() in (old, new))
        if current() == new:
            if (new / "ENABLED").exists():
                require(active(new))
                accept()
                return
            # A reboot while moving the directories must not let the held
            # process migrate the restored snapshot before we relink.
            require((pending / "records").is_dir() or (pending / "restoring").exists())
            (pending / "restoring").touch()
            sync(pending)
            unit("stop", name)
            snapshot = pending / "records"
            if snapshot.exists():
                if records.exists():
                    quarantine = state / "quarantine"
                    quarantine.mkdir(exist_ok=True)
                    dest = tempfile.mkdtemp(prefix=time.strftime("%Y%m%d-%H%M%S-"), dir=quarantine)
                    records.rename(Path(dest) / "records")
                    sync(dest)
                    sync(quarantine)
                    prune_quarantine(quarantine)
                    sync(state)
                snapshot.rename(records)
                sync(state)
                sync(pending)
            require(records.is_dir())
            link(live, old)
        # If the old link survived (or was already restored), its records
        # may contain new payments. The pending snapshot is obsolete.
        require(not (new / "ENABLED").exists())
        verify_enabled()
        clear_pending()
        shutil.rmtree(new)

    if action == "rollback":
        rollback()
        if sha(current()) == commit:
            print("accepted")
        return
    if action == "recover":
        if pending.exists() and time.time() - (pending / "started").stat().st_mtime >= ABANDONED_AFTER:
            rollback()
        else:
            listening(name, port)
        return
    if action == "served":
        # What the publisher asks after a finish it never heard back from: did the server accept this Worker?
        lines = served(root)
        require(lines and lines[-1]["commit"] == commit == sha(current()) and not pending.exists())
        print(lines[-1]["worker"])
        return
    if action == "previous":
        if sha(current()) != commit:
            raise Refused(f"the live release is {sha(current())}, not {commit}")
        chosen, _, worker = target()
        print(chosen["commit"], chosen["worker"], worker)
        return
    if action == "report":
        require(sha(current()) == commit and active(current()))
        with phase("external_monitor", 30):
            dependencies(name, port, commit, network)
        return
    if action == "check":
        require(sha(current()) == commit and (address == "beta") == (site == "beta"))
        host = {"preview": "kasor.kasor.workers.dev", "apex": "kasor.app",
                "beta": "beta.kasor.app"}[address]
        (root / "checked.json").unlink(missing_ok=True)
        if pending.exists():
            require((pending / "new").resolve() == current())
            (pending / "checked").unlink(missing_ok=True)
        if (pending / "ready").exists():
            timing("worker_switch", time.time() - (pending / "ready").stat().st_mtime)
        with phase("public", 75):
            run_id = invocation_id(name)
            probe(host, 443, commit, network, version)
            require(run_id == invocation_id(name))
        (root / "checked.json").write_text(json.dumps(dict(commit=commit, worker=version)))
        sync(root / "checked.json")
        if pending.exists():
            (pending / "checked-run").write_text(run_id)
            (pending / "checked").write_text(commit)
        return
    if action == "finish":
        require(sha(current()) == commit)
        if pending.exists():
            accept()
        else:
            verify_enabled()
            note()
        return

    source = None
    if action == "back":
        chosen, source, _ = target()
        require(chosen["commit"] == commit)
        if not source:
            # Only the Worker differs: the publisher moves it, and nothing here stops.
            verify_enabled()
            print("unchanged", commit)
            return
    if action == "deploy":
        try:
            last = served(root)[-1:]
        except Exception:
            last = []
        if last and "withdraws" in last[0]:
            # The branch still holds what was gone back from, and any push would put it back: this one too,
            # whatever else it carries. Only a person can say the branch no longer holds what broke, and says it
            # for this hold alone: an old run started again names an older hold, and releases nothing.
            left, worker = last[0]["withdraws"]
            if commit == left and release_hold == worker:
                raise Refused(f"{commit} is the release that was withdrawn: releasing the hold does not let it back")
            if release_hold != worker:
                raise Refused(f"release {left} on Worker {worker} was withdrawn by going back, and this site holds "
                              "deploys until one is started by hand, once the branch no longer holds what broke, "
                              f"with release hold {worker} (Deploy website)")
    if pending.exists() and (sha(current()) != commit or active(current()) or
                             (pending / "restoring").exists() or
                             time.time() - (pending / "started").stat().st_mtime >= ABANDONED_AFTER):
        rollback()
    old = current()
    if sha(old) == commit:
        while sys.stdin.buffer.read(1024 * 1024):
            pass
        if pending.exists():
            require((pending / "new").resolve() == old and not active(old))
            with phase("held_start", 120):
                sound(name, port, commit, network)
        else:
            verify_enabled()
            print("unchanged", sha(old))
        return

    require(not pending.exists() and active(old))
    require(records.stat().st_dev == root.stat().st_dev and not records.is_symlink())
    require(all((records / f).is_file() and not (records / f).is_symlink() for f in FILES))
    unit("stop", trial)
    for path in releases.iterdir():
        if (path != old and re.fullmatch(r"[0-9a-f]{40}-.+", path.name)
                and path.is_dir() and not path.is_symlink() and not (path / "ENABLED").exists()):
            shutil.rmtree(path)
    if test.exists():
        shutil.rmtree(test)
    space(root, records, 3 * 1024**3)
    record_lock = None
    candidate = Path(tempfile.mkdtemp(prefix=commit + "-", dir=releases))
    try:
        preparing = time.monotonic()
        with phase("receive", 300):
            if source:
                copy_release(source, candidate, site, commit)
            else:
                unpack(candidate, site, commit)
        stamp = candidate / "INPUTS"
        if (not source and stamp.is_file() and (old / "INPUTS").is_file()
                and re.fullmatch("[0-9a-f]{64}", stamp.read_text().strip())
                and stamp.read_bytes() == (old / "INPUTS").read_bytes()):
            verify_enabled()
            print("unchanged", sha(old))
            return
        with phase("install", 720):
            install(candidate, kept=source)
        space(root, records)
        test.mkdir()
        with phase("copy_test", 180):
            copy_for_test(state, network, test / "records", stopped=stopped())
        link(root / "candidate", candidate)
        try:
            with phase("preflight", 240):
                unit("start", trial)
                sound(trial, port + 100, commit, network)
        finally:
            unit("stop", trial)
        shutil.rmtree(test)
        space(root, records)
        with phase("before_stop", 75):
            # Wait for any backup snapshot already being taken before stopping.
            record_lock = (root / "records.lock").open("a")
            fcntl.flock(record_lock, fcntl.LOCK_EX)
        require(time.monotonic() - preparing < 1200)
        with tempfile.TemporaryDirectory(dir=root) as temp:
            stage = Path(temp) / "snapshot"
            stage.mkdir()
            link(stage / "old", old)
            link(stage / "new", candidate)
            (stage / "started").touch()
            sync(stage)
            stage.rename(pending)
            sync(root)
        # The timer can now recover even if killed immediately after stop.
        try:
            (root / "refusing").write_text(str(time.time()))
            with phase("drain", 75):
                unit("stop", name)
            with phase("snapshot", 120):
                snapshot = pending / "records"
                shutil.copytree(records, snapshot)
                for folder, _, files in os.walk(snapshot, topdown=False):
                    for file in files:
                        sync(Path(folder) / file)
                    sync(folder)
                sync(pending)
                link(live, candidate)
            record_lock.close()
            with phase("held_start", 120):
                unit("start", name)
                sound(name, port, commit, network)
                (pending / "ready").touch()
        except BaseException:
            rollback()
            raise
    finally:
        if record_lock:
            record_lock.close()
        if not pending.exists() and candidate.exists() and current() != candidate:
            shutil.rmtree(candidate)
        if test.exists():
            shutil.rmtree(test)


def bootstrap(site, commit):
    require(re.fullmatch("[0-9a-f]{40}", commit))
    releases = Path.home() / site / "releases"
    with tempfile.TemporaryDirectory(dir=releases) as tmp:
        path = Path(tmp) / "initial"
        path.mkdir()
        unpack(path, site, commit)
        install(path)
        (path / "ENABLED").write_text(commit)
        sync(path / "ENABLED")
        sync(path)
        path.rename(releases / "baseline")
        sync(releases)


def preflight_baseline(site):
    root = Path.home() / site
    network, port = SITES[site]
    trial = "kasor-preflight@" + site
    link(root / "candidate", (root / "kasor").resolve(strict=True))
    commit = (root / "candidate/COMMIT").read_text().strip()
    try:
        with phase("preflight", 240):
            unit("start", trial)
            sound(trial, port + 100, commit, network)
            authenticated_probe(site, trial, port + 100, commit)
    finally:
        unit("stop", trial)
        shutil.rmtree(root / "test")


def verify(site, local_only=False):
    release = Path.home() / site / "kasor"
    commit = (release / "COMMIT").read_text().strip()
    require((release / "ENABLED").read_text().strip() == commit)
    network, port = SITES[site]
    name = "kasor-" + site
    status = up(name, port, commit)
    authenticated_probe(site, name, port, commit)
    if not local_only:
        dependencies(name, port, commit, network)
    require(status["id"] == invocation_id(name))


if __name__ == "__main__":
    os.umask(0o077)
    try:
        site = sys.argv[1]
        if len(sys.argv) == 5 and sys.argv[2] == "export" and os.getuid() == 0:
            copy_for_test(Path(sys.argv[3]), SITES[site][0], Path(sys.argv[4]), allow_flat=True)
            sys.exit(0)
        require(site in SITES and pwd.getpwuid(os.getuid()).pw_name == "kasor-" + site)
        if len(sys.argv) == 2:
            command = os.environ["SSH_ORIGINAL_COMMAND"]
            if bots_request(site, command):
                bots(site)
                sys.exit(0)
            asked = purchase_check_request(site, command)
            if asked:
                if not has_purchase_check(site):
                    print("The live release has no purchase check. Nothing was run.")
                    sys.exit(0)
                os.execvp("systemd-run", purchase_check_unit(site, *asked))
            parse(site, command)
            # systemd owns the process even when sshd closes the session.
            os.execlp("systemd-run", "systemd-run", "--user", "--quiet", "--pipe",
                      "--wait", "--collect",
                      str(Path(__file__).resolve()), site, "receive", command)
        elif sys.argv[2] in ("live", "trial"):
            serve(site, sys.argv[2] == "trial")
        elif sys.argv[2] == "bootstrap":
            bootstrap(site, sys.argv[3])
        elif sys.argv[2] == "preflight":
            preflight_baseline(site)
        elif sys.argv[2] in ("verify", "check"):
            verify(site, local_only=sys.argv[2] == "check")
        elif sys.argv[2] == "backup":
            backup(site)
        elif sys.argv[2] == "recover":
            receive(site)
        elif sys.argv[2] == "purchase-check":
            require(len(sys.argv) in (4, 5) and sys.argv[4:] in ([], ["forced"]))
            purchase_check(site, sys.argv[3], len(sys.argv) == 5)
        else:
            require(sys.argv[2] == "receive" and len(sys.argv) == 4)
            receive(site, sys.argv[3])
    except Refused as refusal:
        print(f"refused: {refusal}")
        sys.exit(3)
    except Exception as error:
        trace = error.__traceback__
        while trace.tb_next:
            trace = trace.tb_next
        print(f"Origin operation failed ({type(error).__name__}, line {trace.tb_lineno}). "
              "Check unit health and pending rollback before retrying.", file=sys.stderr)
        sys.exit(1)
