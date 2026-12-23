#!/usr/bin/env python3
"""Downloads Collector Crypt's deployed cc_buyback program for the tests, into target/fixtures/cc_buyback.so.

The program is Collector Crypt's, so the repository's current files carry no copy. The tests run against one known
build, named by SIZE and SHA256. A copy already downloaded keeps working after Collector Crypt upgrades the program; a
new download is then refused, with the new build's size and hash. Put those here, run ./scripts/test.sh and the service
suite, and commit them only if both pass.

With --check it ignores the local copy and downloads nothing for the tests: it reads each cluster and fails when one
does not run the tested build, or could not be read. .github/workflows/buyback-program.yml runs that every day.
"""
import base64
import hashlib
import http.client
import json
import os
import sys
import time
import urllib.request
from pathlib import Path

SIZE = 374872
SHA256 = "351b423e630497c0ea1c62c4c3a653b294d5df3eb09f0af17435c4d270300cec"
PROGRAM_DATA = "5y3uNYXXbYC9PnSoox8avkMy51ZLwZ9m1mRLP974c4kZ"
PROGRAM_DATA_HEADER = 45
CLUSTERS = {"mainnet": "https://api.mainnet-beta.solana.com", "devnet": "https://api.devnet.solana.com"}
ATTEMPTS = 3
UNREADABLE = (OSError, ValueError, http.client.HTTPException)
OUT = Path(__file__).resolve().parent.parent / "target/fixtures/cc_buyback.so"


def is_tested(elf):
    return len(elf) == SIZE and hashlib.sha256(elf).hexdigest() == SHA256


def download(url):
    body = {"jsonrpc": "2.0", "id": 1, "method": "getAccountInfo", "params": [PROGRAM_DATA, {"encoding": "base64"}]}
    request = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as response:
        reply = json.load(response)
    if not (reply.get("result") or {}).get("value"):
        raise ValueError(f"no program data in the reply: {reply.get('error')}")
    elf = base64.b64decode(reply["result"]["value"]["data"][0])[PROGRAM_DATA_HEADER:]
    # An account may be longer than the program in it: the rest is zeros.
    return elf[:SIZE] if not any(elf[SIZE:]) else elf


def read_cluster(url):
    for attempt in range(ATTEMPTS):
        time.sleep(attempt * 5)
        try:
            return download(url), None
        except UNREADABLE as error:
            problem = error
    return None, problem


def report(problem):
    # GitHub shows an ::error line on the run's page and in its failure email.
    print(f"::error::{problem}" if os.environ.get("GITHUB_ACTIONS") else problem)


def check():
    failed = False
    for cluster, url in CLUSTERS.items():
        elf, problem = read_cluster(url)
        if elf is not None and is_tested(elf):
            print(f"{cluster}: runs the tested build")
            continue
        failed = True
        if elf is None:
            report(f"{cluster}: could not read cc_buyback, so its build is unknown: {problem}. Run this again.")
            continue
        found = hashlib.sha256(elf).hexdigest()
        report(
            f"{cluster}: Collector Crypt changed cc_buyback. It now has SIZE = {len(elf)} and "
            f'SHA256 = "{found}". Settles on {cluster} are untested on this build: put the two values in '
            "scripts/fetch-cc-buyback.py and run ./scripts/test.sh and pnpm --filter @kasor/service test. Commit the "
            "values only if both pass, once mainnet and devnet both run it: the tests know one build."
        )
    return 1 if failed else 0


def fetch():
    if OUT.exists() and is_tested(OUT.read_bytes()):
        return
    problems = []
    for attempt in range(ATTEMPTS):
        time.sleep(attempt * 5)
        for url in CLUSTERS.values():
            try:
                elf = download(url)
            except UNREADABLE as error:
                problems.append(f"{url}: {error}")
                continue
            if not is_tested(elf):
                found = hashlib.sha256(elf).hexdigest()
                problems.append(f"{url}: the deployed program is not the tested one: SIZE {len(elf)}, SHA256 {found}")
                continue
            OUT.parent.mkdir(parents=True, exist_ok=True)
            part = OUT.with_suffix(f".{os.getpid()}.part")
            part.write_bytes(elf)
            part.replace(OUT)
            print(f"cc_buyback downloaded from {url}")
            return
    raise SystemExit("\n".join(["cc_buyback was not downloaded (if it was upgraded, see this script):", *problems]))



def main(arguments):
    if arguments == ["--check"]:
        return check()
    if arguments:
        raise SystemExit("usage: fetch-cc-buyback.py [--check]")
    return fetch()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
