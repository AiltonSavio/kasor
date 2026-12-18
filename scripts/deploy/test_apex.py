"""Exercise the apex switch with a fake Cloudflare API behind a fake curl."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parent
APEX = ["kasor.app", "www.kasor.app"]
TOKEN = "token-value-never-an-argument"
BETA = ["devnet", "b" * 36, "1" * 40]
MAINNET = ["mainnet", "d" * 36, "2" * 40]

# The fake API keeps the domain records in $STATE/domains.json; a PUT replaces one Worker's set, as
# override_scope does, and moves a hostname held by another Worker, as override_existing_origin does.
# A host answers as the Worker that holds it: www with a 308 to kasor.app, any other with the 400 of a
# malformed Pack request, carrying the origin's commit only while that origin is reachable.
CURL = r'''#!/usr/bin/env python3
import json, os, sys
state = os.environ["STATE"]
args = sys.argv[1:]
url = next(a for a in args if a.startswith("https://"))
with open(f"{state}/calls", "a") as log:
    log.write(json.dumps(args) + "\n")
domains = json.load(open(f"{state}/domains.json"))
workers = json.load(open(f"{state}/workers.json"))
if url.startswith("https://api.cloudflare.com/"):
    if "-X" in args and args[args.index("-X") + 1] == "PUT":
        body = json.loads(args[args.index("--data") + 1])
        open(f"{state}/put.json", "w").write(json.dumps(body))
        script = url.split("/scripts/")[1].split("/")[0]
        if os.environ.get("FAIL") == "put" or script not in workers:
            print(json.dumps({"success": False, "errors": [{"code": 10007}]})); sys.exit(22)
        assert body["override_scope"] and body["override_existing_origin"]
        assert not body["override_existing_dns_record"]
        names = [o["hostname"] for o in body["origins"]]
        domains = [d for d in domains if d["service"] != script and d["hostname"] not in names]
        if os.environ.get("FAIL") != "ignored":
            domains += [{"hostname": n, "service": script} for n in names]
        json.dump(domains, open(f"{state}/domains.json", "w"))
        print(json.dumps({"success": True, "result": []}))
    else:
        key, value = url.split("?")[1].split("=")
        print(json.dumps({"success": True, "result": [d for d in domains if d[key] == value]}))
    sys.exit(0)
host = url.split("/")[2]
# Each site's own address answers even when the domain list leaves it out.
holder = {"kasor.kasor.workers.dev": "kasor", "beta.kasor.app": "kasor-beta"}.get(host) or next(
    (d["service"] for d in domains if d["hostname"] == host), None)
if holder not in workers:
    print("HTTP/2 404\r\n\r\n"); sys.exit(0)
network, version, origin = workers[holder]
if os.environ.get("FAIL") == "busy" and not os.path.exists(f"{state}/limited"):
    open(f"{state}/limited", "w").close()
    print("HTTP/2 429\r\n\r\n"); sys.exit(0)
if host == "www.kasor.app":
    head = "HTTP/2 308\r\nlocation: https://kasor.app/api/cc/generatePack\r\n"
elif os.environ.get("FAIL") == "origin":
    head = "HTTP/2 503\r\n"
elif os.environ.get("FAIL") == "transfer":
    print(f"HTTP/2 400\r\nx-kasor-origin: {origin}\r\nx-kasor-network: {network}\r\nx-kasor-version: {version}\r\n\r\n")
    sys.exit(18)
else:
    head = f"HTTP/2 400\r\nx-kasor-origin: {origin}\r\n"
proxy = "HTTP/1.1 200 Connection established\r\n\r\n" if os.environ.get("PROXY") else ""
print(f"{proxy}{head}x-kasor-network: {network}\r\nx-kasor-version: {version}\r\n\r\n")
'''


class Apex(unittest.TestCase):
    def run_apex(self, *args, workers=None, domains=None, failure="", proxy=""):
        workers = workers or {"kasor-beta": BETA, "kasor": MAINNET}
        domains = domains or [{"hostname": h, "service": "kasor-beta"}
                              for h in ["beta.kasor.app", *APEX]] + [
            {"hostname": "devnet.kasor.app", "service": "kasor-devnet"}]
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "workers.json").write_text(json.dumps(workers))
            (root / "domains.json").write_text(json.dumps(domains))
            (root / "calls").touch()
            (root / "curl").write_text(CURL)
            (root / "curl").chmod(0o700)
            result = subprocess.run(["bash", SCRIPT / "apex.sh", *args], capture_output=True, text=True,
                                    cwd=SCRIPT.parents[1], env={
                                        "PATH": f"{temp}:{os.environ['PATH']}", "STATE": temp,
                                        "FAIL": failure, "PROXY": proxy, "APEX_WAIT": "0" if failure != "busy" else "60",
                                        "APEX_PAUSE": "0",
                                        "CLOUDFLARE_API_TOKEN": TOKEN, "CLOUDFLARE_ACCOUNT_ID": "acct"})
            held = {d["hostname"]: d["service"] for d in json.loads((root / "domains.json").read_text())}
            self.assertNotIn(TOKEN, (root / "calls").read_text())
            put = json.loads((root / "put.json").read_text()) if (root / "put.json").exists() else None
            return result, held, put

    def test_owner_names_the_site_holding_both_apex_hosts(self):
        result, _, put = self.run_apex("owner")
        self.assertEqual((result.returncode, result.stdout), (0, "kasor-beta\n"), result.stderr)
        self.assertIsNone(put)

    def test_owner_refuses_a_split_or_unknown_holder(self):
        for apex, www in [("kasor-beta", "kasor"), ("kasor-apex", "kasor-apex")]:
            domains = [{"hostname": "kasor.app", "service": apex}, {"hostname": "www.kasor.app", "service": www}]
            result, _, _ = self.run_apex("owner", domains=domains)
            self.assertEqual(result.returncode, 1)
            self.assertIn(f"kasor.app on {apex}, www.kasor.app on {www}", result.stderr)

    def test_mainnet_takes_both_apex_hosts_and_beta_keeps_its_own(self):
        result, held, put = self.run_apex("mainnet", proxy="yes")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(held, {"beta.kasor.app": "kasor-beta", "kasor.app": "kasor",
                                "www.kasor.app": "kasor", "devnet.kasor.app": "kasor-devnet"})
        self.assertEqual(put["origins"], [{"hostname": h} for h in APEX])
        self.assertIn(f"kasor.app serves {' '.join(MAINNET)}", result.stdout)

    def test_waits_out_a_rate_limited_answer_before_moving(self):
        result, held, _ = self.run_apex("mainnet", failure="busy")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(held["kasor.app"], "kasor")

    def test_beta_undoes_the_switch_and_always_keeps_its_own_address(self):
        moved = [{"hostname": h, "service": "kasor"} for h in APEX]
        result, held, put = self.run_apex("beta", domains=moved)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(held, {"beta.kasor.app": "kasor-beta", "kasor.app": "kasor-beta",
                                "www.kasor.app": "kasor-beta"})
        self.assertEqual([o["hostname"] for o in put["origins"]], ["beta.kasor.app", *APEX])

    def test_refuses_a_worker_that_does_not_serve_its_network_with_its_origin(self):
        for workers, failure in [({"kasor-beta": BETA}, ""),
                                 ({"kasor-beta": BETA, "kasor": ["devnet", *MAINNET[1:]]}, ""),
                                 (None, "origin"), (None, "transfer")]:
            result, held, put = self.run_apex("mainnet", workers=workers, failure=failure)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("kasor.kasor.workers.dev", result.stderr)
            self.assertIsNone(put)
            self.assertEqual(held["kasor.app"], "kasor-beta")

    def test_fails_loudly_when_the_move_does_not_take(self):
        for failure in ["put", "ignored"]:
            result, _, _ = self.run_apex("mainnet", failure=failure)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("scripts/deploy/apex.sh beta", result.stderr)

    def test_usage(self):
        for args in [(), ("devnet",), ("mainnet", "extra")]:
            self.assertEqual(self.run_apex(*args)[0].returncode, 2)

    def test_no_wrangler_config_attaches_a_custom_domain_to_an_automatic_site(self):
        # `wrangler deploy` replaces a Worker's whole set of custom domains: a custom domain in either site's
        # config, or any config naming the apex, would move kasor.app the next time it is deployed.
        for path in (SCRIPT.parents[1] / "apps/web").glob("wrangler*.json*"):
            text = path.read_text()
            config = json.loads("\n".join(line for line in text.splitlines() if not line.strip().startswith("//")))
            for name, env in [("", config), *config.get("env", {}).items()]:
                single = [env["route"]] if "route" in env else []
                patterns = [r if isinstance(r, str) else r["pattern"] for r in env.get("routes", []) + single]
                self.assertFalse(set(patterns) & set(APEX), f"{path.name} {name}")
                if name in ("beta", "mainnet"):
                    self.assertEqual(patterns, [], f"{path.name} {name}")


if __name__ == "__main__":
    unittest.main()
