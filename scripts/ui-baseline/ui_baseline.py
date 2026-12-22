#!/usr/bin/env python3
"""ui-baseline: compare an app's screens with their approved screenshots, and check each against the rules.

Run it in a folder that has ui-baseline.json, with the app's dev server (or Storybook) already running:

  ui-baseline                     compare every screen with its approved PNG in ui-baselines/
  ui-baseline --update            approve what the screens look like now (rewrites the PNGs that changed)
  ui-baseline --only REGEX        only the screenshots whose file name matches
  ui-baseline --base-url URL      use this server instead of the manifest's baseUrl (a worktree on another port)
  ui-baseline --storybook-url URL the same for the manifest's Storybook
  ui-baseline --shard 2/6         only the second of six equal parts of the runs (CI's shards)
  ui-baseline --here              run Playwright on this machine, which must be the pinned image itself (CI's job)
  ui-baseline --results DIR       write the run's files (shots, diffs, rules, report) to DIR
  ui-baseline --judge-rules DIR...  only judge the rule findings the shards wrote, and fail on a stale "allow" entry

ui-baseline.json:

  {"baseUrl": "http://localhost:3111",
   "viewports": ["390x844", "1440x900"],
   "screens": [{"name": "owned", "path": "/dev/screens/owned", "waitFor": "main"}],
   "storybook": {"url": "http://localhost:6006", "include": "^game-", "ids": ["screens-help--default"]},
   "hide": ["[data-ticker]"], "clock": "2026-01-15T12:00:00Z", "seed": 1, "maxDiffPixelRatio": 0, "fullPage": true, "ports": [4000],
   "ruleViewports": ["360x640"], "tapTarget": 44,
   "allow": [{"rule": "tap-target", "screen": "^terms-", "match": "footer", "why": "the footer links are a sentence"}]}

"screens" lists pages ("waitFor" is a selector that must exist before the screenshot). "storybook" adds every story,
or only the story ids in "ids"; "include" is a regex that narrows either by story id. "hide" makes elements that change
on their own (live prices) invisible while keeping their space. "clock" is the date and time every page believes it is,
so countdowns and deadlines read the same on every run. With "clockRuns": true (or a regex of the screen names it is for), time runs while a screen
loads, the screenshot waits until the screen has stopped adding to itself, time stops at "clock" for it, and the
page is asked for reduced motion: for an app whose fade-ins are
timed in JavaScript (React Native on the web), which a clock that never moves leaves invisible. "seed" makes Math.random give the same numbers on every load,
for pages that draw or deal something at random. "ports" are other laptop servers the pages call.

Screenshots are always taken inside one pinned container image, IMAGE below (Playwright's toHaveScreenshot), so a page
gives the same pixels wherever it runs: text is drawn by the image's fonts and font settings, not the machine's. A
person's run goes over ssh to the machine UI_BASELINE_HOST names, which pulls the image once and runs it in a bwrap
sandbox, without root; laptop servers reach it through an SSH tunnel on the same port. On that machine itself,
UI_BASELINE_HOST=local does the same with no ssh. CI's job runs in the same image
and passes --here. A screen
with no approved PNG gets one written and counts as a failure until that run is repeated. A screenshot that differs is
taken once more before it is reported, because a dev server compiling a page for the first time can give one wrong frame. Changing IMAGE, or the
Playwright version in runner/package.json, changes the browser: change both together, and approve every screen again.

The rules. A screenshot can be approved; a rule cannot. Every screen, at every viewport, fails when:

  sideways-scroll    the page is wider than the window
  past-its-box       an element reaches outside the bordered or filled box it sits in
  text-spills        text runs out of its own box
  text-overlap       two pieces of text are drawn over each other
  under-pinned-bar   at the end of the page, something sits under a bar pinned to the bottom
  tap-target         on a phone, a button, link or field takes taps on less than "tapTarget" px each way (default 44;
                     0 turns it off). Padding or a pseudo-element can widen that area without changing the look
  console-error      the page logged an error
  page-error         the page threw an exception nothing caught
  failed-request     a request failed or came back 400 or higher
  style-order        two stylesheets disagree on an element and weigh the same, so the one a build loads last wins: give
                     the rule that should win a selector that weighs more
  axe/<id>           an accessibility rule from axe-core (WCAG 2 A and AA: contrast, labels, names, roles)

"ruleViewports" are extra sizes where screens are checked against the rules and not photographed. An element that
breaks a layout rule on purpose carries data-layout-ok in the app's markup. "allow" is for the rest: each entry names
a "rule" (or "axe/*"), may narrow it with "screen" and "match" (regexes on NAME-WIDTHxHEIGHT and on the finding), and
must say "why". An entry that no longer matches anything fails a full run, so the list cannot outlive its reasons.

Exit 0: every screen matches and breaks no rule. 1: a screen differs, is new or breaks a rule. 2: the run could not start.
"""

import argparse
import contextlib
import hashlib
import io
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import tarfile
import time
import urllib.request
from urllib.parse import urlsplit

HERE = os.path.dirname(os.path.realpath(__file__))
HOME = os.path.expanduser("~")
# Playwright's own image, pinned by digest; .github/workflows/ci.yml runs the screens job in the same one.
IMAGE = "mcr.microsoft.com/playwright:v1.65.1-noble@sha256:1507cbfc550a63a6b7396791ca4f00df17beb56342d2447b3f106c306f525579"
IMAGE_BROWSERS = "/ms-playwright"  # only the image has this folder: --here refuses to run anywhere else
HOST = os.environ.get("UI_BASELINE_HOST")
CAP = os.environ.get("UI_BASELINE_CAP", "3G")
SSH = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=15", "-o", "ExitOnForwardFailure=yes"]
# Relative to the render machine's home, where ssh starts. Apart from the folders of a ui-baseline that runs Chromium
# outside the image, whose clean-up would take this one's runners for its own.
REMOTE_ROOT = ".local/share/ui-baseline-image"
REMOTE_RUNS = ".cache/ui-baseline/runs"
RESULTS = os.path.join(HOME, ".cache/ui-baseline")
KEEP_RUNS = 10
LAPTOP = {"localhost", "127.0.0.1"}
STORY_READY = "#storybook-root > *, .sb-show-errordisplay"  # the story rendered, or Storybook is showing its error


class Problem(Exception):
    """Something the person running the command has to fix; its message says what."""


def say(message):
    print(f"ui-baseline: {message}", flush=True)


# ---------- the plan: which screenshots a manifest asks for ----------

def parse_viewport(text):
    match = re.fullmatch(r"(\d+)x(\d+)", text.strip())
    if not match:
        raise Problem(f'viewport "{text}" is not WIDTHxHEIGHT, for example 390x844')
    return {"width": int(match[1]), "height": int(match[2])}


def slug(name):
    out = re.sub(r"[^a-z0-9-]", "-", name.lower()).strip("-")
    if not re.search(r"[a-z0-9]", out):
        raise Problem(f'screen name "{name}" has no letters or digits')
    return out


def story_screens(index, url, include=None, ids=None):
    stories = sorted(e["id"] for e in index.get("entries", {}).values() if e.get("type") == "story")
    if ids:
        gone = sorted(set(ids) - set(stories))
        if gone:
            raise Problem(f"Storybook has no story {', '.join(gone)}; it was renamed or removed, so fix \"ids\" in ui-baseline.json")
        stories = sorted(set(ids))
    pattern = re.compile(include) if include else None
    return [
        {"name": story, "url": f"{url.rstrip('/')}/iframe.html?id={story}&viewMode=story", "waitFor": STORY_READY, "story": True}
        for story in stories
        if not pattern or pattern.search(story)
    ]


def read_clock_runs(value):
    if isinstance(value, str):
        try:
            re.compile(value)
        except re.error as error:
            raise Problem(f'"clockRuns" in ui-baseline.json is not a valid regex ({error}): {value}')
        return value
    return bool(value)


def make_plan(manifest, fetch, base_url=None, storybook_url=None):
    viewports = [parse_viewport(v) for v in manifest.get("viewports") or []]
    if not viewports:
        raise Problem('ui-baseline.json needs "viewports", for example ["390x844"]')
    screens = []
    base = base_url or manifest.get("baseUrl")
    for entry in manifest.get("screens") or []:
        if not base:
            raise Problem('"screens" needs "baseUrl" in ui-baseline.json, or --base-url')
        if not entry.get("name") or not entry.get("path"):
            raise Problem(f'every screen needs "name" and "path": {json.dumps(entry)}')
        screen = {"name": slug(entry["name"]), "url": f"{base.rstrip('/')}/{entry['path'].lstrip('/')}"}
        if entry.get("waitFor"):
            screen["waitFor"] = entry["waitFor"]
        screens.append(screen)
    storybook = manifest.get("storybook")
    if storybook:
        url = storybook_url or storybook.get("url")
        if not url:
            raise Problem('"storybook" needs "url" in ui-baseline.json, or --storybook-url')
        screens += story_screens(json.loads(fetch(f"{url.rstrip('/')}/index.json")), url, storybook.get("include"), storybook.get("ids"))
    if not screens:
        raise Problem('ui-baseline.json lists no screens: add "screens" or "storybook"')
    names = [s["name"] for s in screens]
    repeated = sorted({n for n in names if names.count(n) > 1})
    if repeated:
        raise Problem(f"two screens would share a file name: {', '.join(repeated)}")
    rule_viewports = [parse_viewport(v) for v in manifest.get("ruleViewports") or []]
    twice = [f"{v['width']}x{v['height']}" for v in rule_viewports if v in viewports]
    if twice:
        raise Problem(f'"ruleViewports" repeats {", ".join(twice)} from "viewports", where the rules already run')
    tap_target = manifest.get("tapTarget", 44)
    if isinstance(tap_target, bool) or not isinstance(tap_target, (int, float)) or tap_target < 0:
        raise Problem(f'"tapTarget" is a size in px (0 turns the rule off), not {json.dumps(tap_target)}')
    return {
        "viewports": viewports,
        "ruleViewports": rule_viewports,
        "tapTarget": tap_target,
        "screens": screens,
        "hide": list(manifest.get("hide") or []),
        "clock": manifest.get("clock"),
        "clockRuns": read_clock_runs(manifest.get("clockRuns")),
        "seed": manifest.get("seed"),
        "maxDiffPixelRatio": manifest.get("maxDiffPixelRatio", 0),
        "fullPage": manifest.get("fullPage", True),
    }


def files(plan):
    return {f"{s['name']}-{v['width']}x{v['height']}.png" for s in plan["screens"] for v in plan["viewports"]}


def rule_runs(plan):
    """The runs that check the rules and take no screenshot: NAME-WIDTHxHEIGHT, with no .png."""
    return {f"{s['name']}-{v['width']}x{v['height']}" for s in plan["screens"] for v in plan["ruleViewports"]}


def select(expected, only):
    """The runs a command takes: all of them, or those whose name matches the --only regex."""
    if not only:
        return sorted(expected)
    try:
        chosen = sorted(f for f in expected if re.search(only, f))
    except re.error as error:
        raise Problem(f'--only "{only}" is not a valid regex: {error}') from error
    if not chosen:
        raise Problem(f'--only "{only}" matches none of the {len(expected)} runs, for example {sorted(expected)[0]}')
    return chosen


def orphans(present, expected):
    return sorted(set(present) - set(expected))


def outcomes(report):
    """One (file name, kind, detail) per screenshot in a Playwright JSON report; kind is match, new, differs or failed."""
    out = []

    def walk(suite):
        for spec in suite.get("specs", []):
            results = [r for t in spec.get("tests", []) for r in t.get("results", [])]
            last = results[-1] if results else {}
            messages = [[re.sub(r"\x1b\[[0-9;]*m", "", e.get("message", "")) for e in r.get("errors", [])] for r in results]
            text = messages[-1][0] if messages and messages[-1] else ""
            # The first try writes a missing screenshot and the retry then matches it: still new, not approved.
            if any("snapshot doesn't exist" in m for tries in messages for m in tries):
                out.append((spec["title"], "new", ""))
            elif last.get("status") == "passed":
                out.append((spec["title"], "match", ""))
            elif "are different" in text or "comparison failed" in text:
                found = re.search(r"\d[\d,]* pixels \(ratio [\d.]+ of all image pixels\) are different", text)
                size = re.search(r"Expected an image \d+px by \d+px, received \d+px by \d+px", text)
                out.append((spec["title"], "differs", (size or found).group(0) if size or found else ""))
            else:
                out.append((spec["title"], "failed", text.strip().splitlines()[0] if text.strip() else last.get("status", "did not run")))
        for child in suite.get("suites", []):
            walk(child)

    for suite in report.get("suites", []):
        walk(suite)
    return sorted(out)


# ---------- the rules: what each screen broke, and what the manifest allows ----------

def read_allow(manifest):
    entries = manifest.get("allow") or []
    for entry in entries:
        if not isinstance(entry, dict) or not entry.get("rule") or not str(entry.get("why") or "").strip():
            raise Problem(f'every "allow" entry needs "rule" and "why": {json.dumps(entry)}')
        unknown = sorted(set(entry) - {"rule", "screen", "match", "why"})
        if unknown:
            raise Problem(f'an "allow" entry has {", ".join(unknown)}; it takes "rule", "screen", "match" and "why": {json.dumps(entry)}')
        for key in ("screen", "match"):
            try:
                re.compile(entry.get(key) or "")
            except re.error as error:
                raise Problem(f'"allow" has a "{key}" that is not a valid regex: {json.dumps(entry)} ({error})') from error
    return entries


def allows(entry, run, issue):
    rule = entry["rule"]
    named = issue["rule"].startswith(rule[:-1]) if rule.endswith("/*") else issue["rule"] == rule
    return named and bool(re.search(entry.get("screen") or "", run)) and bool(re.search(entry.get("match") or "", issue["detail"]))


def judge(found, allow):
    """Splits what the screens broke ({run: [{rule, detail}]}) into what still counts, per run, and the "allow"
    entries that matched nothing."""
    used, broken = set(), {}
    for run, issues in sorted(found.items()):
        for issue in issues:
            hits = [i for i, entry in enumerate(allow) if allows(entry, run, issue)]
            used.update(hits)
            if not hits:
                broken.setdefault(run, []).append(issue)
    return broken, [entry for i, entry in enumerate(allow) if i not in used]


def read_rules(folder):
    """What each run wrote: {NAME-WIDTHxHEIGHT: [{rule, detail}]}."""
    found = {}
    for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        if name.endswith(".json"):
            with open(os.path.join(folder, name)) as f:
                found[name.removesuffix(".json")] = json.load(f)
    return found


def rule_counts(broken):
    """How many runs break each rule, most first: [(rule, runs)]."""
    counts = {}
    for issues in broken.values():
        for rule in {issue["rule"] for issue in issues}:
            counts[rule] = counts.get(rule, 0) + 1
    return sorted(counts.items(), key=lambda item: (-item[1], item[0]))


# ---------- reaching the laptop's servers from the render machine ----------

def tunnel_ports(plan, extra=()):
    ports = {int(p) for p in extra}
    for screen in plan["screens"]:
        url = urlsplit(screen["url"])
        if url.hostname in LAPTOP:
            ports.add(url.port or (443 if url.scheme == "https" else 80))
    return sorted(ports)


def port_owners(text):
    """Reads `== PORT` headers followed by `ss -ltnpH` lines: the programs listening on each of its ports."""
    owners, port = {}, None
    for line in text.splitlines():
        if line.startswith("== "):
            port = int(line[3:])
            owners[port] = []
        elif line.strip() and port is not None:
            owners[port] += re.findall(r'\("([^"]+)"', line) or ["?"]
    return owners


def ports_to_open(owners):
    """Ports that still need a tunnel. A port there whose listener is sshd, or has no visible owner, is a tunnel from
    this laptop: sshd holds forwarded ports in its root half, which `ss` cannot name for us. A listener `ss` can
    name is a server running on that machine itself, and its pages would be photographed in place of the laptop's."""
    tunnels = {"sshd", "sshd-session", "?"}
    taken = {port: names for port, names in owners.items() if set(names) - tunnels}
    if taken:
        detail = ", ".join(f"{port} ({'/'.join(sorted(set(names)))})" for port, names in sorted(taken.items()))
        raise Problem(f"on the render machine another server already uses port {detail}; run the laptop server on a different port")
    return sorted(port for port, names in owners.items() if not names)


def listening(port):
    with socket.socket() as sock:
        sock.settimeout(2)
        return sock.connect_ex(("127.0.0.1", port)) == 0


# ---------- the render machine ----------

def ssh(command, check=False, **kwargs):
    """Runs a shell command on the render machine, from its home folder: over ssh, or here when HOST is "local"."""
    if HOST == "local":
        run = subprocess.run(["bash", "-c", command], cwd=HOME, **kwargs)
    else:
        run = subprocess.run([*SSH, HOST, command], **kwargs)
    if run.returncode == 255:
        raise Problem(f"could not reach the render machine over ssh ({HOST})")
    if check and run.returncode:
        raise Problem(f"this failed on the render machine (exit {run.returncode}): {command}")
    return run


def listeners(ports):
    probe = "; ".join(f"echo '== {port}'; ss -ltnpH 'sport = :{port}'" for port in ports)
    return port_owners(ssh(probe, capture_output=True, text=True).stdout)


@contextlib.contextmanager
def tunnel(ports):
    """Holds laptop ports open on the render machine for the length of a run, in an ssh process of its own. When the ssh that
    ran Playwright also carried the tunnel, it stayed open after the run until the dev server dropped its last
    connection: 21 minutes once, until the server was stopped."""
    if not ports:
        yield
        return
    forwards = [arg for port in ports for arg in ("-R", f"127.0.0.1:{port}:localhost:{port}")]
    proc = subprocess.Popen([*SSH, "-N", *forwards, HOST], stdin=subprocess.DEVNULL)
    try:
        deadline = time.monotonic() + 20
        while not all(listeners(ports).get(port) for port in ports):
            if proc.poll() is not None or time.monotonic() > deadline:
                raise Problem(f"could not open the tunnel to the render machine for port {', '.join(map(str, ports))}")
            time.sleep(0.5)
        yield
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


def runner_files():
    """The runner folder and image.py as one tar, and a digest of both and of IMAGE: a runner is installed once per digest."""
    folder = os.path.join(HERE, "runner")
    sources = [(name, os.path.join(folder, name)) for name in sorted(os.listdir(folder)) if name != "node_modules"]
    sources.append(("image.py", os.path.join(HERE, "image.py")))
    digest, buf = hashlib.sha256(IMAGE.encode() + b"\0"), io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tar:
        for name, path in sources:
            with open(path, "rb") as f:
                digest.update(name.encode() + b"\0" + f.read() + b"\0")
            tar.add(path, arcname=name)
    return buf.getvalue(), digest.hexdigest()[:10]


def image_dir():
    return f"{REMOTE_ROOT}/image-{IMAGE.rpartition(':')[2][:12]}"


def in_image(runner, command, binds=(), tmp=None):
    """A shell command for the render machine that runs COMMAND in the image, with the runner at /mnt/runner, and
    /tmp in the folder TMP on disk when given."""
    mounts = " ".join(f"--bind {source} {target}" for source, target in [(runner, "/mnt/runner"), *binds])
    tmp_flag = f"--tmp {tmp} " if tmp else ""
    return f"python3 {runner}/image.py run {image_dir()} {mounts} {tmp_flag}--env UI_BASELINE_RUN=/mnt/run --chdir /mnt/runner -- {command}"


def ensure_runner():
    data, digest = runner_files()
    path = f"{REMOTE_ROOT}/runner-{digest}"
    if ssh(f"test -f {path}/.ready").returncode == 0:
        return path
    say("installing the screenshot runner, and the image if it is new, on the render machine (once per runner version)")
    command = (
        f"set -e; mkdir -p {path}; tar x -C {path}; python3 {path}/image.py pull {IMAGE} {image_dir()}; "
        f"{in_image(path, 'npm ci --no-fund --no-audit')} >/dev/null; touch {path}/.ready; "
        f"find {REMOTE_ROOT} -maxdepth 1 \\( -name 'runner-*' ! -name runner-{digest} -o -name 'image-*' ! -name {os.path.basename(image_dir())} \\) "
        f"-mtime +1 -exec rm -rf {{}} +"
    )
    if ssh(command, input=data).returncode:
        raise Problem("the runner did not install on the render machine; the lines above say why")
    return path


def open_ports(ports):
    """The laptop ports to tunnel to the render machine; none when it is this machine."""
    return ports_to_open(listeners(ports)) if ports and HOST != "local" else []


def pack(plan, baseline_dir, names):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tar:
        data = json.dumps(plan).encode()
        info = tarfile.TarInfo("plan.json")
        info.size = len(data)
        tar.addfile(info, io.BytesIO(data))
        folder = tarfile.TarInfo("baselines")
        folder.type, folder.mode = tarfile.DIRTYPE, 0o755
        tar.addfile(folder)
        for name in sorted(names):
            tar.add(os.path.join(baseline_dir, name), arcname=f"baselines/{name}")
    return buf.getvalue()


def keep_baselines(pulled, baseline_dir):
    """Copies approved screenshots the run wrote into the project; returns the new and the rewritten file names."""
    new, rewritten = [], []
    for name in sorted(os.listdir(pulled)) if os.path.isdir(pulled) else []:
        source, dest = os.path.join(pulled, name), os.path.join(baseline_dir, name)
        with open(source, "rb") as f:
            data = f.read()
        if os.path.exists(dest):
            with open(dest, "rb") as f:
                if f.read() == data:
                    continue
            rewritten.append(name)
        else:
            new.append(name)
        os.makedirs(baseline_dir, exist_ok=True)
        with open(dest, "wb") as f:
            f.write(data)
    return new, rewritten


def prune(folder):
    runs = sorted(d for d in os.listdir(folder) if os.path.isdir(os.path.join(folder, d)))
    for old in runs[:-KEEP_RUNS]:
        shutil.rmtree(os.path.join(folder, old), ignore_errors=True)


def fetch(url):
    try:
        with urllib.request.urlopen(url, timeout=10) as response:
            return response.read().decode()
    except OSError as error:
        raise Problem(f"could not read {url} ({error}); is Storybook running?") from error


def shard(runs, spec):
    """The runs of part K of N (SPEC is "K/N"). A screen's runs at every size stay in one part, and screens are dealt
    out in turn, so the parts differ by at most one screen."""
    match = re.fullmatch(r"(\d+)/(\d+)", spec)
    if not match or not 1 <= int(match[1]) <= int(match[2]):
        raise Problem(f'--shard "{spec}" is not K/N with K from 1 to N, for example 2/6')
    part, parts = int(match[1]), int(match[2])
    screens = sorted({re.sub(r"-\d+x\d+(\.png)?$", "", run) for run in runs})
    mine = set(screens[part - 1 :: parts])
    return [run for run in runs if re.sub(r"-\d+x\d+(\.png)?$", "", run) in mine]


def read_manifest(path):
    manifest_path = os.path.abspath(path)
    if not os.path.isfile(manifest_path):
        raise Problem(f"no manifest at {manifest_path}; run this where ui-baseline.json is, or pass --manifest")
    with open(manifest_path) as f:
        try:
            return manifest_path, json.load(f)
        except json.JSONDecodeError as error:
            raise Problem(f"{manifest_path} is not valid JSON: {error}") from error


def report_rules(found, allow, check_stale):
    """Prints what the screens broke after "allow"; returns whether anything still counts."""
    broken, unused = judge(found, allow)
    say(f"rules: {len(found) - len(broken)} of {len(found)} runs break none" + ("" if not broken else "; runs breaking each: " + ", ".join(f"{rule} {n}" for rule, n in rule_counts(broken))))
    for run_name, issues in broken.items():
        print(f"  rules    {run_name}")
        for issue in issues:
            print(f"             {issue['rule']}: {issue['detail']}")
    stale = unused if check_stale else []
    for entry in stale:
        say(f'this "allow" entry matches nothing any more; delete it from ui-baseline.json: {json.dumps(entry)}')
    return bool(broken or stale)


def judge_shards(manifest_path, manifest, folders):
    """CI's last step: the "allow" entries against every shard's findings together, so a stale entry is found, and an
    approved PNG whose screen is gone fails."""
    allow = read_allow(manifest)
    plan = make_plan(manifest, fetch)
    baseline_dir = os.path.join(os.path.dirname(manifest_path), "ui-baselines")
    present = [f for f in os.listdir(baseline_dir) if f.endswith(".png")] if os.path.isdir(baseline_dir) else []
    gone = orphans(present, files(plan))
    if gone:
        say(f"{len(gone)} approved screenshots have no screen any more; delete them: {', '.join(gone)}")
    found = {}
    for folder in folders:
        found.update(read_rules(folder))
    missing = sorted({run.removesuffix(".png") for run in files(plan) | rule_runs(plan)} - set(found))
    if missing:
        raise Problem(f"the shards left no rule findings for {len(missing)} runs, for example {missing[0]}; did a shard fail?")
    return 1 if report_rules(found, allow, check_stale=True) or gone else 0


def run_here(plan, baseline_dir, approved, results, update):
    """Runs Playwright on this machine, in RESULTS as the run folder. Only inside the image: elsewhere text would be
    drawn with this machine's fonts, and every screenshot would differ."""
    if not os.path.isdir(IMAGE_BROWSERS):
        raise Problem(f"--here runs only inside the image ({IMAGE}); without it, the screenshots take this machine's fonts")
    runner = os.path.join(HERE, "runner")
    if not os.path.isdir(os.path.join(runner, "node_modules")):
        raise Problem(f"the runner has no node_modules: run npm ci --no-fund --no-audit in {runner} first")
    os.makedirs(os.path.join(results, "baselines"), exist_ok=True)
    with open(os.path.join(results, "plan.json"), "w") as f:
        json.dump(plan, f)
    for name in approved:
        shutil.copy(os.path.join(baseline_dir, name), os.path.join(results, "baselines", name))
    with open(os.path.join(results, "playwright.log"), "w") as log:
        command = ["npx", "playwright", "test", *(["--update-snapshots"] if update else [])]
        return subprocess.run(command, cwd=runner, env={**os.environ, "UI_BASELINE_RUN": results}, stdout=log, stderr=subprocess.STDOUT).returncode


def run_there(plan, baseline_dir, approved, results, update, name, ports):
    """Runs Playwright in the image on the render machine, and brings its run folder back to RESULTS."""
    if not HOST:
        raise Problem("set UI_BASELINE_HOST to the ssh host that renders the screens (local on that machine itself), or run in the image with --here")
    runner = ensure_runner()
    forwards = open_ports(ports)
    run = f"{REMOTE_RUNS}/{name}-{secrets.token_hex(4)}"
    ssh(f"mkdir -p {run} && tar x -C {run}", input=pack(plan, baseline_dir, approved), check=True)
    try:
        flags = " --update-snapshots" if update else ""
        cap = f"systemd-run --user --scope -q -p MemoryMax={CAP} -p MemorySwapMax=0 --"
        playwright = in_image(runner, f"npx playwright test{flags}", [(run, "/mnt/run")], tmp=f"{run}-tmp")
        command = (
            f"export XDG_RUNTIME_DIR=/run/user/$(id -u); mkdir -p {run}-tmp; "
            f"if command -v systemd-run >/dev/null; then {cap} {playwright}; else {playwright}; fi > {run}/playwright.log 2>&1"
        )
        with tunnel(forwards):
            code = ssh(command).returncode
        pulled = ssh(f"cd {run} && tar c $(ls -d baselines results rules report.json playwright.log 2>/dev/null)", stdout=subprocess.PIPE, check=True).stdout
    finally:
        ssh(f"rm -rf {run} {run}-tmp")
    os.makedirs(results, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(pulled)) as tar:
        tar.extractall(results, filter="data")
    return code


def main(argv):
    parser = argparse.ArgumentParser(prog="ui-baseline", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--manifest", default="ui-baseline.json", help="the manifest file (default: ./ui-baseline.json)")
    parser.add_argument("--update", action="store_true", help="approve what the screens look like now")
    parser.add_argument("--only", metavar="REGEX", help="only screenshots whose file name matches")
    parser.add_argument("--shard", metavar="K/N", help="only part K of N of the runs")
    parser.add_argument("--base-url", help="server to use instead of the manifest's baseUrl")
    parser.add_argument("--storybook-url", help="Storybook to use instead of the manifest's storybook.url")
    parser.add_argument("--here", action="store_true", help="run Playwright on this machine, which must be the image")
    parser.add_argument("--results", metavar="DIR", help="the folder for the run's files")
    parser.add_argument("--judge-rules", metavar="DIR", nargs="+", help="judge the rule findings in these folders, and nothing else")
    args = parser.parse_args(argv)

    manifest_path, manifest = read_manifest(args.manifest)
    if args.judge_rules:
        return judge_shards(manifest_path, manifest, args.judge_rules)
    project_dir = os.path.dirname(manifest_path)
    baseline_dir = os.path.join(project_dir, "ui-baselines")
    name = slug(manifest.get("name") or os.path.basename(project_dir))

    allow = read_allow(manifest)
    plan = make_plan(manifest, fetch, args.base_url, args.storybook_url)
    expected = files(plan)
    runs = expected | rule_runs(plan)
    present = [f for f in os.listdir(baseline_dir) if f.endswith(".png")] if os.path.isdir(baseline_dir) else []
    plan["only"] = select(runs, args.only)
    if args.shard:
        plan["only"] = shard(plan["only"], args.shard)
    results = os.path.abspath(args.results) if args.results else os.path.join(RESULTS, name, time.strftime("%Y%m%d-%H%M%S"))
    if os.path.exists(results) and os.listdir(results):
        raise Problem(f"{results} is not empty; give --results a new folder")
    if not plan["only"]:
        # More shards than screens: this one has none, and the others cover every run.
        os.makedirs(os.path.join(results, "rules"))
        say(f"shard {args.shard} has no runs: nothing to check")
        return 0
    ports = tunnel_ports(plan, manifest.get("ports") or [])
    dead = [port for port in ports if not listening(port)]
    if dead:
        raise Problem(f"nothing is listening on laptop port {', '.join(map(str, dead))}; start the dev server first")

    approved = expected & set(present)
    where = "on this machine, in the image" if args.here else "in the image on the render machine"
    say(f"checking {len(plan['only'])} of {len(runs)} runs {where} ({len(expected)} take a screenshot)")
    if args.here:
        code = run_here(plan, baseline_dir, approved, results, args.update)
    else:
        code = run_there(plan, baseline_dir, approved, results, args.update, name, ports)
    new, rewritten = keep_baselines(os.path.join(results, "baselines"), baseline_dir)
    # What the run approved stays with its files too: CI's artifact carries the PNG to commit.
    os.makedirs(os.path.join(results, "approved"), exist_ok=True)
    for file in new + rewritten:
        shutil.copy(os.path.join(baseline_dir, file), os.path.join(results, "approved", file))
    shutil.rmtree(os.path.join(results, "baselines"), ignore_errors=True)
    if not args.results:
        prune(os.path.dirname(results))

    try:
        with open(os.path.join(results, "report.json")) as f:
            checked = outcomes(json.load(f))
    except (OSError, json.JSONDecodeError) as error:
        raise Problem(f"the run left no report (exit {code}); Playwright's output is in {results}/playwright.log") from error
    diffs = {}
    for root, _, names in os.walk(os.path.join(results, "results")):
        for f in names:
            if f.endswith("-diff.png"):
                diffs[f.removesuffix("-diff.png") + ".png"] = os.path.join(root, f)
    kinds = [kind for title, kind, _ in checked if title.endswith(".png")]
    failed = sum(kind == "failed" for _, kind, _ in checked)
    say(f"{len(kinds)} screenshots: {kinds.count('match')} match, {kinds.count('differs')} differ, {kinds.count('new')} new; {failed} of {len(checked)} runs failed")
    for title, kind, detail in checked:
        if kind == "differs":
            print(f"  differs  {title}  {detail}\n           {diffs.get(title, 'no diff image: the sizes differ')}")
        elif kind == "failed":
            print(f"  failed   {title}  {detail}")
    if new:
        say(f"{len(new)} new approved screenshots written to {baseline_dir}; look at them, commit them, then run again")
    if rewritten:
        say(f"{len(rewritten)} approved screenshots rewritten in {baseline_dir}: {', '.join(rewritten)}")
    gone = orphans(present, expected)
    if gone:
        say(f"{len(gone)} approved screenshots have no screen any more; delete them: {', '.join(gone)}")
    broken = report_rules(read_rules(os.path.join(results, "rules")), allow, check_stale=not args.only and not args.shard)
    say(f"run files: {results}")
    return 0 if checked and all(kind == "match" for _, kind, _ in checked) and not broken else 1


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Problem as problem:
        say(str(problem))
        sys.exit(2)
