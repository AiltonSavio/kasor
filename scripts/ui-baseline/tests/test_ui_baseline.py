import contextlib
import functools
import http.server
import io
import json
import os
import re
import sys
import tempfile
import threading
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import ui_baseline as ub  # noqa: E402

INDEX = {
    "entries": {
        "game-board--empty": {"id": "game-board--empty", "type": "story"},
        "game-board--docs": {"id": "game-board--docs", "type": "docs"},
        "lobby-card--default": {"id": "lobby-card--default", "type": "story"},
    }
}


def no_fetch(url):
    raise AssertionError(f"unexpected fetch of {url}")


class Viewports(unittest.TestCase):
    def test_parses_width_and_height(self):
        self.assertEqual(ub.parse_viewport("390x844"), {"width": 390, "height": 844})

    def test_rejects_anything_else(self):
        for bad in ("390", "390*844", "phone", ""):
            with self.assertRaises(ub.Problem):
                ub.parse_viewport(bad)


class Names(unittest.TestCase):
    def test_slug_keeps_story_ids_and_cleans_the_rest(self):
        self.assertEqual(ub.slug("game-board--empty"), "game-board--empty")
        self.assertEqual(ub.slug("Your Cards / empty"), "your-cards---empty")

    def test_slug_needs_a_letter_or_digit(self):
        with self.assertRaises(ub.Problem):
            ub.slug("//")


class Stories(unittest.TestCase):
    def test_only_stories_sorted_with_iframe_urls(self):
        screens = ub.story_screens(INDEX, "http://localhost:6006/")
        self.assertEqual([s["name"] for s in screens], ["game-board--empty", "lobby-card--default"])
        self.assertEqual(screens[0]["url"], "http://localhost:6006/iframe.html?id=game-board--empty&viewMode=story")
        self.assertEqual(screens[0]["waitFor"], ub.STORY_READY)

    def test_include_filters_by_id(self):
        screens = ub.story_screens(INDEX, "http://localhost:6006", "^lobby-")
        self.assertEqual([s["name"] for s in screens], ["lobby-card--default"])


    def test_ids_pick_exact_stories_and_name_the_ones_that_are_gone(self):
        screens = ub.story_screens(INDEX, "http://localhost:6006", ids=["lobby-card--default"])
        self.assertEqual([s["name"] for s in screens], ["lobby-card--default"])
        with self.assertRaisesRegex(ub.Problem, "lobby-card--renamed"):
            ub.story_screens(INDEX, "http://localhost:6006", ids=["lobby-card--renamed"])


class Plan(unittest.TestCase):
    MANIFEST = {
        "baseUrl": "http://localhost:3111",
        "viewports": ["390x844", "1440x900"],
        "screens": [{"name": "owned", "path": "/dev/screens/owned", "waitFor": "main"}, {"name": "yours", "path": "dev/screens/yours"}],
    }

    def test_screens_get_full_urls(self):
        plan = ub.make_plan(self.MANIFEST, no_fetch)
        self.assertEqual(plan["screens"][0], {"name": "owned", "url": "http://localhost:3111/dev/screens/owned", "waitFor": "main"})
        self.assertEqual(plan["screens"][1], {"name": "yours", "url": "http://localhost:3111/dev/screens/yours"})
        self.assertEqual(plan["maxDiffPixelRatio"], 0)
        self.assertEqual(plan["hide"], [])
        self.assertIsNone(plan["clock"])
        self.assertIsNone(plan["seed"])
        self.assertEqual(ub.make_plan({**self.MANIFEST, "seed": 0}, no_fetch)["seed"], 0)
        self.assertEqual(ub.make_plan({**self.MANIFEST, "clock": "2026-01-15T12:00:00Z"}, no_fetch)["clock"], "2026-01-15T12:00:00Z")
        self.assertFalse(plan["clockRuns"])
        self.assertEqual(ub.make_plan({**self.MANIFEST, "clockRuns": "^hub"}, no_fetch)["clockRuns"], "^hub")
        with self.assertRaises(ub.Problem):
            ub.make_plan({**self.MANIFEST, "clockRuns": "("}, no_fetch)
        self.assertTrue(ub.make_plan({**self.MANIFEST, "clock": "2026-01-15T12:00:00Z", "clockRuns": True}, no_fetch)["clockRuns"])
        self.assertEqual(ub.make_plan({**self.MANIFEST, "hide": ["[data-ticker]"]}, no_fetch)["hide"], ["[data-ticker]"])
        self.assertTrue(plan["fullPage"])

    def test_base_url_override_points_at_a_worktree_server(self):
        plan = ub.make_plan(self.MANIFEST, no_fetch, base_url="http://localhost:3117/")
        self.assertEqual(plan["screens"][0]["url"], "http://localhost:3117/dev/screens/owned")

    def test_storybook_stories_are_added_from_its_index(self):
        fetched = []

        def fetch(url):
            fetched.append(url)
            return json.dumps(INDEX)

        plan = ub.make_plan({"viewports": ["390x844"], "storybook": {"url": "http://localhost:6006"}}, fetch)
        self.assertEqual(fetched, ["http://localhost:6006/index.json"])
        self.assertEqual(len(plan["screens"]), 2)

    def test_duplicate_names_are_refused(self):
        manifest = {**self.MANIFEST, "screens": [{"name": "a b", "path": "/1"}, {"name": "a-b", "path": "/2"}]}
        with self.assertRaises(ub.Problem):
            ub.make_plan(manifest, no_fetch)

    def test_needs_viewports_and_screens(self):
        with self.assertRaises(ub.Problem):
            ub.make_plan({"baseUrl": "http://localhost:1", "screens": [{"name": "a", "path": "/"}]}, no_fetch)
        with self.assertRaises(ub.Problem):
            ub.make_plan({"viewports": ["390x844"]}, no_fetch)


class Files(unittest.TestCase):
    def test_one_file_per_screen_and_viewport(self):
        plan = ub.make_plan(Plan.MANIFEST, no_fetch)
        self.assertEqual(ub.files(plan), {"owned-390x844.png", "owned-1440x900.png", "yours-390x844.png", "yours-1440x900.png"})

    def test_select_takes_all_or_the_files_matching_only(self):
        expected = {"owned-390x844.png", "yours-390x844.png", "yours-360x640.png"}
        self.assertEqual(ub.select(expected, None), sorted(expected))
        self.assertEqual(ub.select(expected, "^yours"), ["yours-360x640.png", "yours-390x844.png"])
        for bad in ("^nothing", "("):
            with self.assertRaises(ub.Problem):
                ub.select(expected, bad)

    def test_orphans_are_approved_files_with_no_screen(self):
        self.assertEqual(ub.orphans(["owned-390x844.png", "gone-390x844.png"], {"owned-390x844.png"}), ["gone-390x844.png"])


class Ports(unittest.TestCase):
    def test_only_laptop_urls_need_a_tunnel(self):
        plan = {"screens": [{"name": "a", "url": "http://localhost:3111/x"}, {"name": "b", "url": "https://staging.example.com/y"},
                            {"name": "c", "url": "http://127.0.0.1:6006/z"}]}
        self.assertEqual(ub.tunnel_ports(plan, [4000]), [3111, 4000, 6006])

    def test_port_owners_reads_ss_output(self):
        text = (
            "== 3111\n"
            'LISTEN 0 128 127.0.0.1:3111 0.0.0.0:* users:(("sshd",pid=41,fd=9))\n'
            "== 3355\n"
            'LISTEN 0 511 *:3355 *:* users:(("node",pid=77,fd=21))\n'
            "== 4000\n"
            "== 5000\n"
            "LISTEN 0 128 127.0.0.1:5000 0.0.0.0:*\n"
        )
        self.assertEqual(ub.port_owners(text), {3111: ["sshd"], 3355: ["node"], 4000: [], 5000: ["?"]})

    def test_ports_to_open_skips_tunnels_and_refuses_other_servers(self):
        self.assertEqual(ub.ports_to_open({3111: ["sshd-session"], 3117: ["?"], 4000: []}), [4000])
        with self.assertRaises(ub.Problem):
            ub.ports_to_open({3355: ["node"]})


class Outcomes(unittest.TestCase):
    @staticmethod
    def spec(title, status, message=None):
        result = {"status": status, "errors": [{"message": message}] if message else []}
        return {"title": title, "tests": [{"results": [result]}]}

    def test_each_screenshot_is_match_new_differs_or_failed(self):
        report = {"suites": [{"specs": [], "suites": [{"specs": [
            self.spec("a.png", "passed"),
            self.spec("b.png", "failed", "Error: A snapshot doesn't exist at /x/b.png, writing actual."),
            self.spec("c.png", "failed", "Error: \x1b[2mexpect(\x1b[22mpage).toHaveScreenshot failed\n\n  4141 pixels (ratio 0.02 of all image pixels) are different.\n"),
            self.spec("d.png", "failed", "Error: Screenshot comparison failed:\n\n  Expected an image 390px by 1347px, received 390px by 1400px. 4 pixels (ratio 0.01 of all image pixels) are different."),
            self.spec("e.png", "timedOut", "Test timeout of 90000ms exceeded.\n  at x"),
        ]}]}]}
        report["suites"][0]["suites"][0]["specs"] += [
            {"title": "f.png", "tests": [{"results": [
                {"status": "failed", "errors": [{"message": "Error: A snapshot doesn't exist at /x/f.png, writing actual."}]},
                {"status": "passed", "errors": []}]}]},
            {"title": "g.png", "tests": [{"results": [
                {"status": "failed", "errors": [{"message": "12 pixels (ratio 0.01 of all image pixels) are different."}]},
                {"status": "passed", "errors": []}]}]},
        ]
        self.assertEqual(ub.outcomes(report), [
            ("a.png", "match", ""),
            ("b.png", "new", ""),
            ("c.png", "differs", "4141 pixels (ratio 0.02 of all image pixels) are different"),
            ("d.png", "differs", "Expected an image 390px by 1347px, received 390px by 1400px"),
            ("e.png", "failed", "Test timeout of 90000ms exceeded."),
            ("f.png", "new", ""),
            ("g.png", "match", ""),
        ])


class RuleRuns(unittest.TestCase):
    MANIFEST = {**Plan.MANIFEST, "viewports": ["390x844"], "ruleViewports": ["360x640"]}

    def test_rule_viewports_add_runs_without_a_screenshot(self):
        plan = ub.make_plan(self.MANIFEST, no_fetch)
        self.assertEqual(ub.files(plan), {"owned-390x844.png", "yours-390x844.png"})
        self.assertEqual(ub.rule_runs(plan), {"owned-360x640", "yours-360x640"})
        self.assertEqual(ub.select(ub.files(plan) | ub.rule_runs(plan), "^owned"), ["owned-360x640", "owned-390x844.png"])

    def test_a_rule_viewport_cannot_repeat_a_screenshot_viewport(self):
        with self.assertRaisesRegex(ub.Problem, "390x844"):
            ub.make_plan({**self.MANIFEST, "ruleViewports": ["390x844"]}, no_fetch)

    def test_tap_target_defaults_to_44_and_must_be_a_size(self):
        self.assertEqual(ub.make_plan(self.MANIFEST, no_fetch)["tapTarget"], 44)
        self.assertEqual(ub.make_plan({**self.MANIFEST, "tapTarget": 0}, no_fetch)["tapTarget"], 0)
        for bad in ("44", -1, True):
            with self.assertRaises(ub.Problem):
                ub.make_plan({**self.MANIFEST, "tapTarget": bad}, no_fetch)

    def test_stories_are_marked_so_document_rules_skip_them(self):
        self.assertTrue(all(s["story"] for s in ub.story_screens(INDEX, "http://localhost:6006")))
        self.assertNotIn("story", ub.make_plan(self.MANIFEST, no_fetch)["screens"][0])


class Allow(unittest.TestCase):
    FOUND = {
        "terms-390x844": [{"rule": "tap-target", "detail": 'a.footer "Privacy" takes taps on less than 44x44 px (drawn 60x20)'},
                          {"rule": "axe/color-contrast", "detail": "Elements must meet contrast: .muted"}],
        "owned-390x844": [{"rule": "tap-target", "detail": 'button.close "x" takes taps on less than 44x44 px (drawn 20x20)'}],
        "yours-390x844": [],
    }

    def test_nothing_allowed_keeps_every_finding_and_drops_clean_runs(self):
        broken, unused = ub.judge(self.FOUND, [])
        self.assertEqual(sorted(broken), ["owned-390x844", "terms-390x844"])
        self.assertEqual(len(broken["terms-390x844"]), 2)
        self.assertEqual(unused, [])

    def test_an_entry_allows_only_the_rule_screen_and_finding_it_names(self):
        allow = [{"rule": "tap-target", "screen": "^terms-", "match": "footer", "why": "a sentence of links"}]
        broken, unused = ub.judge(self.FOUND, allow)
        self.assertEqual([i["rule"] for i in broken["terms-390x844"]], ["axe/color-contrast"])
        self.assertEqual(len(broken["owned-390x844"]), 1)
        self.assertEqual(unused, [])

    def test_a_rule_family_is_named_with_a_star(self):
        broken, _ = ub.judge(self.FOUND, [{"rule": "axe/*", "why": "x"}])
        self.assertEqual([i["rule"] for i in broken["terms-390x844"]], ["tap-target"])
        self.assertEqual(len(ub.judge(self.FOUND, [{"rule": "axe", "why": "x"}])[0]["terms-390x844"]), 2)

    def test_an_entry_that_matches_nothing_is_handed_back(self):
        stale = {"rule": "sideways-scroll", "why": "fixed since"}
        self.assertEqual(ub.judge(self.FOUND, [stale])[1], [stale])

    def test_entries_need_a_rule_a_reason_and_valid_regexes(self):
        for bad in ({"rule": "tap-target"}, {"rule": "tap-target", "why": " "}, {"why": "x"}, "tap-target",
                    {"rule": "tap-target", "why": "x", "match": "("}, {"rule": "tap-target", "why": "x", "screens": "^a"}):
            with self.assertRaises(ub.Problem):
                ub.read_allow({"allow": [bad]})
        self.assertEqual(ub.read_allow({}), [])

    def test_counts_runs_per_rule_most_first(self):
        self.assertEqual(ub.rule_counts(ub.judge(self.FOUND, [])[0]), [("tap-target", 2), ("axe/color-contrast", 1)])


class Shards(unittest.TestCase):
    RUNS = sorted(f"{screen}-{size}.png" for screen in ("a", "b", "c", "d", "e") for size in ("390x844", "360x640")) + ["a-1440x900"]

    def test_every_run_lands_in_exactly_one_shard(self):
        parts = [ub.shard(self.RUNS, f"{k}/3") for k in (1, 2, 3)]
        self.assertEqual(sorted(run for part in parts for run in part), sorted(self.RUNS))

    def test_a_screen_keeps_all_its_sizes_in_one_shard(self):
        self.assertEqual(sorted(ub.shard(self.RUNS, "1/3")), ["a-1440x900", "a-360x640.png", "a-390x844.png", "d-360x640.png", "d-390x844.png"])

    def test_rejects_a_shard_outside_its_count(self):
        for bad in ("0/3", "4/3", "3", "a/b", "1/0"):
            with self.assertRaises(ub.Problem):
                ub.shard(self.RUNS, bad)


class Ssh(unittest.TestCase):
    def test_a_failed_remote_step_is_the_tool_s_own_message(self):
        failed = ub.subprocess.CompletedProcess([], 2)
        with mock.patch.object(ub.subprocess, "run", return_value=failed), mock.patch.object(ub, "HOST", "render"):
            with self.assertRaises(ub.Problem) as caught:
                ub.ssh("mkdir -p runs/x && tar x -C runs/x", check=True)
        self.assertIn("exit 2", str(caught.exception))


class LocalRenderMachine(unittest.TestCase):
    """UI_BASELINE_HOST=local: a session on the render machine itself runs the image there, with no ssh."""

    def test_runs_the_command_here_without_ssh(self):
        with mock.patch.object(ub.subprocess, "run", return_value=ub.subprocess.CompletedProcess([], 0)) as run, \
                mock.patch.object(ub, "HOST", "local"):
            ub.ssh("test -f x")
        self.assertEqual(run.call_args.args[0], ["bash", "-c", "test -f x"])
        self.assertEqual(run.call_args.kwargs["cwd"], ub.HOME)

    def test_needs_no_tunnel_to_its_own_servers(self):
        with mock.patch.object(ub, "HOST", "local"), mock.patch.object(ub, "listeners", side_effect=AssertionError("probed")):
            self.assertEqual(ub.open_ports([3111]), [])


class EmptyShard(unittest.TestCase):
    def test_a_shard_with_no_screens_passes_and_leaves_an_empty_rules_folder(self):
        folder = tempfile.mkdtemp()
        self.addCleanup(ub.shutil.rmtree, folder, True)
        with open(os.path.join(folder, "ui-baseline.json"), "w") as f:
            json.dump({"baseUrl": "http://localhost:1", "viewports": ["390x844"], "screens": [{"name": "a", "path": "/a"}]}, f)
        results = os.path.join(folder, "run")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = ub.main(["--manifest", os.path.join(folder, "ui-baseline.json"), "--shard", "2/2", "--here", "--results", results])
        self.assertEqual(code, 0, out.getvalue())
        self.assertEqual(os.listdir(os.path.join(results, "rules")), [])
        self.assertIn("nothing to check", out.getvalue())


class JudgeShards(unittest.TestCase):
    """CI's last step reads the rule findings every shard wrote, as one run."""

    def project(self, allow=(), pngs=("a-390x844.png", "b-390x844.png")):
        folder = tempfile.mkdtemp()
        self.addCleanup(ub.shutil.rmtree, folder, True)
        os.makedirs(os.path.join(folder, "ui-baselines"))
        for name in pngs:
            open(os.path.join(folder, "ui-baselines", name), "wb").close()
        manifest = {"baseUrl": "http://localhost:3111", "viewports": ["390x844"], "allow": list(allow),
                    "screens": [{"name": "a", "path": "/a"}, {"name": "b", "path": "/b"}]}
        with open(os.path.join(folder, "ui-baseline.json"), "w") as f:
            json.dump(manifest, f)
        return folder

    def shard_rules(self, findings):
        folder = tempfile.mkdtemp()
        self.addCleanup(ub.shutil.rmtree, folder, True)
        for run, issues in findings.items():
            with open(os.path.join(folder, f"{run}.json"), "w") as f:
                json.dump(issues, f)
        return folder

    def judge(self, project, *folders):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = ub.main(["--manifest", os.path.join(project, "ui-baseline.json"), "--judge-rules", *folders])
        return code, out.getvalue()

    def test_an_entry_used_by_another_shard_is_not_stale(self):
        allow = [{"rule": "tap-target", "screen": "^b-", "why": "b's links are a sentence"}]
        code, out = self.judge(self.project(allow), self.shard_rules({"a-390x844": []}),
                               self.shard_rules({"b-390x844": [{"rule": "tap-target", "detail": "a link"}]}))
        self.assertEqual(code, 0, out)

    def test_an_entry_no_shard_used_fails(self):
        allow = [{"rule": "tap-target", "screen": "^b-", "why": "b's links are a sentence"}]
        code, out = self.judge(self.project(allow), self.shard_rules({"a-390x844": []}), self.shard_rules({"b-390x844": []}))
        self.assertEqual(code, 1)
        self.assertIn("matches nothing any more", out)

    def test_a_broken_rule_fails(self):
        code, out = self.judge(self.project(), self.shard_rules({"a-390x844": [{"rule": "text-spills", "detail": "the title"}], "b-390x844": []}))
        self.assertEqual(code, 1)
        self.assertIn("text-spills: the title", out)

    def test_a_missing_shard_cannot_pass(self):
        with self.assertRaises(ub.Problem) as caught:
            self.judge(self.project(), self.shard_rules({"a-390x844": []}))
        self.assertIn("b-390x844", str(caught.exception))

    def test_an_approved_png_without_a_screen_fails(self):
        project = self.project(pngs=("a-390x844.png", "b-390x844.png", "gone-390x844.png"))
        code, out = self.judge(project, self.shard_rules({"a-390x844": [], "b-390x844": []}))
        self.assertEqual(code, 1)
        self.assertIn("gone-390x844.png", out)


class Here(unittest.TestCase):
    @unittest.skipIf(os.path.isdir(ub.IMAGE_BROWSERS), "this machine is the image")
    def test_refuses_to_shoot_outside_the_image(self):
        with self.assertRaises(ub.Problem) as caught:
            ub.run_here({}, "", set(), tempfile.mkdtemp(), False)
        self.assertIn("this machine's fonts", str(caught.exception))


class InImage(unittest.TestCase):
    def test_a_run_keeps_tmp_on_disk_so_chromium_s_files_do_not_count_as_memory(self):
        command = ub.in_image("runner-x", "npx playwright test", [("runs/r1", "/mnt/run")], tmp="runs/r1-tmp")
        self.assertIn("--tmp runs/r1-tmp ", command)
        self.assertIn("--bind runner-x /mnt/runner --bind runs/r1 /mnt/run", command)
        self.assertTrue(command.endswith("-- npx playwright test"))


class OneImage(unittest.TestCase):
    def test_ci_shoots_in_the_image_people_shoot_in(self):
        workflow = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../.github/workflows/ci.yml")
        with open(workflow) as f:
            images = re.findall(r"^\s+image:\s*(\S+)\s*$", f.read(), re.M)
        self.assertEqual(images, [ub.IMAGE])

    def test_the_runner_asks_for_the_image_s_playwright(self):
        with open(os.path.join(ub.HERE, "runner", "package.json")) as f:
            version = json.load(f)["dependencies"]["@playwright/test"]
        self.assertIn(f"playwright:v{version}-", ub.IMAGE)


@unittest.skipUnless(os.environ.get("UI_BASELINE_E2E"), "set UI_BASELINE_E2E=1 (and UI_BASELINE_HOST) to run the real browser in the image")
class RealBrowser(unittest.TestCase):
    """Two fixture pages through the whole command: one breaks every rule once, the other breaks none."""

    RULES = {"sideways-scroll", "past-its-box", "text-spills", "text-overlap", "under-pinned-bar", "tap-target", "console-error",
             "page-error", "failed-request", "axe/color-contrast", "axe/image-alt", "style-order"}

    def run_command(self, screens, *argv, **manifest):
        class Quiet(http.server.SimpleHTTPRequestHandler):
            def log_message(self, *args):
                pass

        handler = functools.partial(Quiet, directory=os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixture"))
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        folder = tempfile.mkdtemp(dir=os.path.expanduser("~/.cache"), prefix="ui-baseline-test-")
        self.addCleanup(ub.shutil.rmtree, folder, True)
        with open(os.path.join(folder, "ui-baseline.json"), "w") as f:
            json.dump({"name": "ui-baseline-fixture", "baseUrl": f"http://127.0.0.1:{server.server_port}", "viewports": ["390x844"],
                       "screens": [{"name": s, "path": f"/{s}.html"} for s in screens], **manifest}, f)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = ub.main(["--manifest", os.path.join(folder, "ui-baseline.json"), *argv])
        return code, out.getvalue()

    def test_a_clean_screen_passes_and_a_broken_one_names_every_rule(self):
        code, out = self.run_command(["good", "bad"], "--update", ruleViewports=["360x640"])
        self.assertEqual(code, 1, out)
        self.assertIn("rules: 2 of 4 runs break none", out)
        self.assertNotIn("rules    good-", out)
        for size in ("390x844", "360x640"):
            block = out.split(f"rules    bad-{size}\n")[1].split("  rules  ")[0]
            self.assertEqual({line.strip().split(": ")[0] for line in block.splitlines() if line.startswith("             ")}, self.RULES, out)

    def test_a_screen_that_draws_in_stages_is_checked_once_it_has_settled(self):
        code, out = self.run_command(["late"], "--update", clock="2026-01-15T12:00:00Z", clockRuns=True)
        self.assertEqual(code, 1, out)
        self.assertIn("sideways-scroll: the page is 7", out)

    def test_a_clock_that_runs_lets_a_timed_fade_in_finish(self):
        frozen = self.run_command(["fade"], "--update", clock="2026-01-15T12:00:00Z")[1]
        self.assertNotIn("sideways-scroll", frozen)
        named_another = self.run_command(["fade"], "--update", clock="2026-01-15T12:00:00Z", clockRuns="^late")[1]
        self.assertNotIn("sideways-scroll", named_another)
        code, out = self.run_command(["fade"], "--update", clock="2026-01-15T12:00:00Z", clockRuns="^fade")
        self.assertEqual(code, 1, out)
        self.assertIn("sideways-scroll: the page is 7", out)

    def test_approving_screenshots_does_not_approve_a_broken_rule(self):
        self.assertEqual(self.run_command(["good"], "--update")[0], 0)
        self.assertEqual(self.run_command(["bad"], "--update")[0], 1)

    def test_allowed_findings_pass_and_a_stale_entry_fails(self):
        everything = [{"rule": rule, "why": "the fixture breaks it on purpose"} for rule in sorted(self.RULES)]
        code, out = self.run_command(["bad"], "--update", allow=everything)
        self.assertEqual(code, 0, out)
        code, out = self.run_command(["good"], "--update", allow=everything[:1])
        self.assertEqual(code, 1, out)
        self.assertIn("matches nothing any more", out)


if __name__ == "__main__":
    unittest.main()
