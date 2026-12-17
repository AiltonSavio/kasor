"""Exercise the apex switch with a fake Cloudflare API behind a fake curl."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parent
APEX = ["kasor.app", "www.kasor.app"]
SITES = {"beta": ("kasor-beta", "beta.kasor.app", "devnet"),
         "mainnet": ("kasor", "kasor.kasor.workers.dev", "mainnet")}

# The fake API keeps the domain records in $STATE/domains.json; a PUT replaces one Worker's set, as
# override_scope does, and moves a hostname held by another Worker, as override_existing_origin does.
# A host answers with the network and version of the Worker that holds it.
CURL = r'''#!/usr/bin/env python3
import json, os, sys
state = os.environ["STATE"]
args = sys.argv[1:]
url = next(a for a in args if a.startswith("https://"))
with open(f"{state}/calls", "a") as log:
    log.write(" ".join(a for a in args if not a.startswith("Authorization")) + "\n")
domains = json.load(open(f"{state}/domains.json"))
workers = json.load(open(f"{state}/workers.json"))
if url.startswith("https://api.cloudflare.com/"):
    if "-X" in args and args[args.index("-X") + 1] == "PUT":
        body = json.loads(args[args.index("--data") + 1])
        open(f"{state}/calls", "a").write("PUT-BODY " + json.dumps(body) + "\n")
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
holder = {"kasor.kasor.workers.dev": "kasor"}.get(host) or next(
    (d["service"] for d in domains if d["hostname"] == host), None)
if holder not in workers:
    print("HTTP/2 404\r\n\r\n"); sys.exit(0)
network, version = workers[holder]
print(f"HTTP/2 400\r\nx-kasor-network: {network}\r\nx-kasor-version: {version}\r\n\r\n")
'''


class Apex(unittest.TestCase):
    def run_apex(self, *args, workers=None, domains=None, failure=""):
        workers = workers or {"kasor-beta": ["devnet", "b" * 36], "kasor": ["mainnet", "d" * 36]}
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
                                        "FAIL": failure, "APEX_WAIT": "0",
                                        "CLOUDFLARE_API_TOKEN": "fake", "CLOUDFLARE_ACCOUNT_ID": "acct"})
            held = {d["hostname"]: d["service"] for d in json.loads((root / "domains.json").read_text())}
            return result, held, (root / "calls").read_text()

    def test_owner_names_the_worker_holding_kasor_app(self):
        result, _, calls = self.run_apex("owner")
        self.assertEqual((result.returncode, result.stdout), (0, "kasor-beta\n"), result.stderr)
        self.assertNotIn("PUT", calls)

    def test_mainnet_takes_both_apex_hosts_and_beta_keeps_its_own(self):
        result, held, _ = self.run_apex("mainnet")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(held, {"beta.kasor.app": "kasor-beta", "kasor.app": "kasor",
                                "www.kasor.app": "kasor", "devnet.kasor.app": "kasor-devnet"})
        self.assertIn(f"kasor.app serves mainnet {'d' * 36}", result.stdout)

    def test_beta_undoes_the_switch_in_one_command(self):
        moved = [{"hostname": "beta.kasor.app", "service": "kasor-beta"},
                 *({"hostname": h, "service": "kasor"} for h in APEX)]
        result, held, calls = self.run_apex("beta", domains=moved)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(held, {"beta.kasor.app": "kasor-beta", "kasor.app": "kasor-beta",
                                "www.kasor.app": "kasor-beta"})
        put = json.loads(next(line for line in calls.splitlines() if line.startswith("PUT-BODY ")).split(" ", 1)[1])
        self.assertEqual([o["hostname"] for o in put["origins"]], ["beta.kasor.app", *APEX])

    def test_refuses_a_worker_that_does_not_serve_its_network(self):
        for workers in [{"kasor-beta": ["devnet", "b" * 36]},
                        {"kasor-beta": ["devnet", "b" * 36], "kasor": ["devnet", "d" * 36]}]:
            result, held, calls = self.run_apex("mainnet", workers=workers)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("kasor.kasor.workers.dev", result.stderr)
            self.assertNotIn("PUT", calls)
            self.assertEqual(held["kasor.app"], "kasor-beta")

    def test_fails_loudly_when_the_move_does_not_take(self):
        for failure in ["put", "ignored"]:
            result, _, _ = self.run_apex("mainnet", failure=failure)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("scripts/deploy/apex.sh beta", result.stderr)

    def test_usage(self):
        for args in [(), ("devnet",), ("mainnet", "extra")]:
            self.assertEqual(self.run_apex(*args)[0].returncode, 2)

    def test_no_wrangler_config_places_the_apex(self):
        # `wrangler deploy` replaces a Worker's whole set of custom domains: an apex route in either
        # site's config would move kasor.app the next time that site is created or its triggers deployed.
        text = (SCRIPT.parents[1] / "apps/web/wrangler.jsonc").read_text()
        config = json.loads("\n".join(line for line in text.splitlines() if not line.strip().startswith("//")))
        for site, (_, own, _) in SITES.items():
            patterns = [r["pattern"] for r in config["env"][site].get("routes", [])]
            self.assertFalse(set(patterns) & set(APEX), site)
        self.assertEqual([r["pattern"] for r in config["env"]["beta"]["routes"]], ["beta.kasor.app"])


if __name__ == "__main__":
    unittest.main()
