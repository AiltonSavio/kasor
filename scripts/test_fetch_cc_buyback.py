"""No network: each cluster's RPC is a function that answers or fails."""
import base64
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
import urllib.error
from unittest import mock

spec = importlib.util.spec_from_file_location("fetch", Path(__file__).with_name("fetch-cc-buyback.py"))
fetch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fetch)

TESTED = b"\x7fELF the tested build"
UPGRADED = b"\x7fELF the build Collector Crypt put in its place"
MAINNET, DEVNET = "api.mainnet-beta.solana.com", "api.devnet.solana.com"


def deployed(elf):
    data = base64.b64encode(bytes(45) + elf).decode()
    return lambda: io.BytesIO(json.dumps({"result": {"value": {"data": [data, "base64"]}}}).encode())


def down():
    raise urllib.error.URLError("connection refused")


def no_account():
    return io.BytesIO(json.dumps({"result": {"value": None}}).encode())


class Check(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.copy = Path(folder.name) / "cc_buyback.so"
        self.asked = []
        self.rpc = {MAINNET: deployed(TESTED), DEVNET: deployed(TESTED)}
        for patch in (
            mock.patch.object(fetch, "SIZE", len(TESTED)),
            mock.patch.object(fetch, "SHA256", hashlib.sha256(TESTED).hexdigest()),
            mock.patch.object(fetch, "OUT", self.copy),
            mock.patch.object(fetch.time, "sleep"),
            mock.patch.object(fetch.urllib.request, "urlopen", self.answer),
            mock.patch.dict(os.environ, {"GITHUB_ACTIONS": ""}),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def answer(self, request, timeout):
        self.asked.append(request.host)
        return self.rpc[request.host]()

    def check(self):
        """The exit code and everything the check printed."""
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = fetch.main(["--check"])
        return code, out.getvalue()

    def test_the_tested_build_on_both_clusters_passes(self):
        code, said = self.check()
        self.assertEqual(code, 0)
        self.assertEqual(self.asked, [MAINNET, DEVNET])
        self.assertNotIn("changed", said)

    def test_an_upgrade_on_one_cluster_names_it_its_build_and_the_next_step(self):
        self.rpc[DEVNET] = deployed(UPGRADED)
        code, said = self.check()
        self.assertEqual(code, 1)
        self.assertIn("mainnet: runs the tested build", said)
        self.assertIn("devnet: Collector Crypt changed cc_buyback", said)
        self.assertIn(f"SIZE = {len(UPGRADED)}", said)
        self.assertIn(hashlib.sha256(UPGRADED).hexdigest(), said)
        self.assertIn("./scripts/test.sh", said)
        self.assertIn("once mainnet and devnet both run it", said)
        self.assertNotIn("mainnet: Collector Crypt changed", said)

    def test_an_rpc_that_is_down_is_never_an_upgrade(self):
        self.rpc[MAINNET] = down
        code, said = self.check()
        self.assertEqual(code, 1)
        self.assertIn("mainnet: could not read", said)
        self.assertIn("connection refused", said)
        self.assertIn("devnet: runs the tested build", said)
        self.assertNotIn("changed", said)
        self.assertEqual(self.asked.count(MAINNET), 3)

    def test_an_answer_without_the_program_is_never_an_upgrade(self):
        self.rpc[DEVNET] = no_account
        code, said = self.check()
        self.assertEqual(code, 1)
        self.assertIn("devnet: could not read", said)
        self.assertNotIn("changed", said)

    def test_an_rpc_that_answers_on_the_second_try_passes(self):
        answers = iter([down, deployed(TESTED)])
        self.rpc[MAINNET] = lambda: next(answers)()
        self.assertEqual(self.check()[0], 0)

    def test_an_upgrade_is_told_while_the_other_cluster_is_down(self):
        self.rpc.update({MAINNET: down, DEVNET: deployed(UPGRADED)})
        code, said = self.check()
        self.assertEqual(code, 1)
        self.assertIn("mainnet: could not read", said)
        self.assertIn("devnet: Collector Crypt changed cc_buyback", said)

    def test_a_tested_copy_already_downloaded_hides_nothing(self):
        self.copy.write_bytes(TESTED)
        self.rpc[MAINNET] = deployed(UPGRADED)
        self.assertEqual(self.check()[0], 1)
        self.assertEqual(self.copy.read_bytes(), TESTED)

    def test_github_gets_each_problem_as_one_annotation(self):
        self.rpc.update({MAINNET: deployed(UPGRADED), DEVNET: down})
        with mock.patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}):
            _, said = self.check()
        annotations = [line for line in said.splitlines() if line.startswith("::error")]
        self.assertEqual(len(annotations), 2)
        self.assertIn("mainnet: Collector Crypt changed cc_buyback", annotations[0])
        self.assertIn(hashlib.sha256(UPGRADED).hexdigest(), annotations[0])
        self.assertIn("devnet: could not read", annotations[1])


if __name__ == "__main__":
    unittest.main()
