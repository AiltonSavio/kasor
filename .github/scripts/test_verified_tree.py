#!/usr/bin/env python3
"""Unit tests for .github/scripts/verified_tree.py."""

from __future__ import annotations

import io
import json
import os
import sys
import tempfile
import unittest
import zipfile
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import verified_tree as vt

REPO = "AiltonSavio/kasor"
REPO_ID = 123456
TREE = "a" * 40
OTHER_TREE = "b" * 40
HEAD_SHA = "c" * 40
RUN_ID = 50516477963
ATTEMPT = 1
ARTIFACT_ID = 987654


def make_zip(record: dict, name: str = vt.RECORD_FILENAME) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(name, json.dumps(record))
    return buf.getvalue()


def make_valid_fixture(
    *,
    rust: bool = False,
    sbf_or_sdk: bool = False,
    screens: bool = False,
    event: str = "pull_request",
    tree: str = TREE,
    run_id: int = RUN_ID,
    attempt: int = ATTEMPT,
    head_repo: str = REPO,
    head_repo_id: int = REPO_ID,
    workflow_path: str = vt.EXPECTED_WORKFLOW_PATH,
    run_status: str = "completed",
    run_conclusion: str = "success",
):
    artifact = {
        "id": ARTIFACT_ID,
        "name": f"ci-tree-{tree}",
        "expired": False,
        "created_at": "2026-12-19T17:24:18Z",
        "workflow_run": {
            "id": run_id,
            "repository_id": REPO_ID,
            "head_repository_id": head_repo_id,
        },
    }
    run = {
        "id": run_id,
        "event": event,
        "head_branch": "main" if event == "push" else "feat/some-pr",
        "path": workflow_path,
        "status": run_status,
        "conclusion": run_conclusion,
        "run_attempt": attempt,
        "head_sha": HEAD_SHA,
        "html_url": f"https://github.com/{REPO}/actions/runs/{run_id}",
        "repository": {"id": REPO_ID, "full_name": REPO},
        "head_repository": {"id": head_repo_id, "full_name": head_repo},
    }
    jobs = [
        {"name": vt.JOB_CHANGES, "status": "completed", "conclusion": "success"},
        {"name": vt.JOB_LINT_SERVICE, "status": "completed", "conclusion": "success"},
        {"name": "Web Tests (1/3)", "status": "completed", "conclusion": "success"},
        {"name": "Web Tests (2/3)", "status": "completed", "conclusion": "success"},
        {"name": "Web Tests (3/3)", "status": "completed", "conclusion": "success"},
        {"name": vt.JOB_LINT, "status": "completed", "conclusion": "success"},
        {
            "name": vt.JOB_SECURITY,
            "status": "completed",
            "conclusion": "success" if rust else "skipped",
        },
        {
            "name": vt.JOB_SBF,
            "status": "completed",
            "conclusion": "success" if sbf_or_sdk else "skipped",
        },
        {"name": vt.JOB_SCREENS, "status": "completed", "conclusion": "success" if screens else "skipped"},
        {"name": vt.JOB_RECORD, "status": "completed", "conclusion": "success"},
    ]
    jobs_resp = {"total_count": len(jobs), "jobs": jobs}
    record = vt.build_record(
        tree=tree,
        repo=REPO,
        event=event,
        run_id=run_id,
        run_attempt=attempt,
        head_sha=HEAD_SHA,
        rust=rust,
        sbf_or_sdk=sbf_or_sdk,
        screens=screens,
        web_shards=3,
    )
    return artifact, run, jobs_resp, record


def verify(artifact, run, jobs_resp, record, *, require_screens):
    return vt.verify_candidate(
        artifact=artifact,
        run=run,
        jobs_resp=jobs_resp,
        record=record,
        repo=REPO,
        tree=TREE,
        require_rust=False,
        require_sbf_or_sdk=False,
        require_screens=require_screens,
        require_deploy_tests=True,
    )


class ScreensTests(unittest.TestCase):
    def test_a_run_that_compared_the_screens_covers_a_web_push(self):
        ok, reason = verify(*make_valid_fixture(screens=True), require_screens=True)
        self.assertTrue(ok, reason)

    def test_a_run_without_the_screens_does_not_cover_a_web_push(self):
        ok, reason = verify(*make_valid_fixture(screens=False), require_screens=True)
        self.assertFalse(ok)
        self.assertEqual(reason, "screens checks not recorded")

    def test_a_record_of_screens_needs_the_screens_job_to_have_passed(self):
        artifact, run, jobs_resp, record = make_valid_fixture(screens=True)
        for job in jobs_resp["jobs"]:
            if job["name"] == vt.JOB_SCREENS:
                job["conclusion"] = "skipped"
        ok, reason = verify(artifact, run, jobs_resp, record, require_screens=True)
        self.assertFalse(ok)
        self.assertIn(vt.JOB_SCREENS, reason)

    def test_a_push_that_leaves_the_screens_alone_does_not_need_them(self):
        ok, reason = verify(*make_valid_fixture(screens=False), require_screens=False)
        self.assertTrue(ok, reason)

    def test_write_records_the_screens(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "record.json")
            args = ["write", "--tree", TREE, "--repo", REPO, "--event", "pull_request", "--run-id", str(RUN_ID),
                    "--run-attempt", "1", "--head-sha", HEAD_SHA, "--rust", "false", "--sbf-or-sdk", "false",
                    "--screens", "true", "--output", out]
            self.assertEqual(vt.main(args), 0)
            with open(out, encoding="utf-8") as fh:
                self.assertIs(json.load(fh)["checks"]["screens"], True)


class VerifiedTreeTests(unittest.TestCase):
    def test_valid_js_pr_run_matches_deploy_and_js_push(self):
        artifact, run, jobs_resp, record = make_valid_fixture(rust=False, sbf_or_sdk=False)
        ok, reason = vt.verify_candidate(
            artifact=artifact,
            run=run,
            jobs_resp=jobs_resp,
            record=record,
            repo=REPO,
            tree=TREE,
            require_rust=False,
            require_sbf_or_sdk=False,
            require_deploy_tests=True,
        )
        self.assertTrue(ok, reason)

    def test_js_only_pr_run_does_not_cover_rust_or_sbf_push(self):
        artifact, run, jobs_resp, record = make_valid_fixture(rust=False, sbf_or_sdk=False)
        ok_rust, _ = vt.verify_candidate(
            artifact=artifact,
            run=run,
            jobs_resp=jobs_resp,
            record=record,
            repo=REPO,
            tree=TREE,
            require_rust=True,
            require_sbf_or_sdk=False,
            require_deploy_tests=False,
        )
        self.assertFalse(ok_rust)
        ok_sbf, _ = vt.verify_candidate(
            artifact=artifact,
            run=run,
            jobs_resp=jobs_resp,
            record=record,
            repo=REPO,
            tree=TREE,
            require_rust=False,
            require_sbf_or_sdk=True,
            require_deploy_tests=False,
        )
        self.assertFalse(ok_sbf)

    def test_full_pr_run_covers_rust_sbf_and_deploy(self):
        artifact, run, jobs_resp, record = make_valid_fixture(rust=True, sbf_or_sdk=True)
        ok, reason = vt.verify_candidate(
            artifact=artifact,
            run=run,
            jobs_resp=jobs_resp,
            record=record,
            repo=REPO,
            tree=TREE,
            require_rust=True,
            require_sbf_or_sdk=True,
            require_deploy_tests=True,
        )
        self.assertTrue(ok, reason)

    def test_rejects_fork_run_and_deleted_head_repo(self):
        artifact, run, jobs_resp, record = make_valid_fixture(head_repo="mallory/kasor", head_repo_id=999)
        ok, reason = vt.verify_candidate(
            artifact=artifact,
            run=run,
            jobs_resp=jobs_resp,
            record=record,
            repo=REPO,
            tree=TREE,
            require_rust=False,
            require_sbf_or_sdk=False,
            require_deploy_tests=True,
        )
        self.assertFalse(ok)
        self.assertIn("fork", reason)

        artifact, run, jobs_resp, record = make_valid_fixture()
        run["head_repository"] = None
        ok, _ = vt.verify_candidate(
            artifact=artifact,
            run=run,
            jobs_resp=jobs_resp,
            record=record,
            repo=REPO,
            tree=TREE,
            require_rust=False,
            require_sbf_or_sdk=False,
            require_deploy_tests=True,
        )
        self.assertFalse(ok)

    def test_rejects_other_repository_or_workflow_or_event(self):
        artifact, run, jobs_resp, record = make_valid_fixture()
        run["repository"]["full_name"] = "other/repo"
        self.assertFalse(
            vt.verify_candidate(
                artifact=artifact,
                run=run,
                jobs_resp=jobs_resp,
                record=record,
                repo=REPO,
                tree=TREE,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
            )[0]
        )

        artifact, run, jobs_resp, record = make_valid_fixture(workflow_path=".github/workflows/evil.yml")
        self.assertFalse(
            vt.verify_candidate(
                artifact=artifact,
                run=run,
                jobs_resp=jobs_resp,
                record=record,
                repo=REPO,
                tree=TREE,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
            )[0]
        )

        artifact, run, jobs_resp, record = make_valid_fixture()
        run["event"] = "pull_request_target"
        record["event"] = "pull_request_target"
        self.assertFalse(
            vt.verify_candidate(
                artifact=artifact,
                run=run,
                jobs_resp=jobs_resp,
                record=record,
                repo=REPO,
                tree=TREE,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
            )[0]
        )

    def test_rejects_incomplete_failed_cancelled_or_stale_attempt(self):
        for status, conclusion in [
            ("in_progress", None),
            ("completed", "failure"),
            ("completed", "cancelled"),
        ]:
            artifact, run, jobs_resp, record = make_valid_fixture(
                run_status=status,
                run_conclusion=conclusion,
            )
            self.assertFalse(
                vt.verify_candidate(
                    artifact=artifact,
                    run=run,
                    jobs_resp=jobs_resp,
                    record=record,
                    repo=REPO,
                    tree=TREE,
                    require_rust=False,
                    require_sbf_or_sdk=False,
                    require_deploy_tests=True,
                )[0]
            )

        artifact, run, jobs_resp, record = make_valid_fixture(attempt=2)
        record["run_attempt"] = 1
        self.assertFalse(
            vt.verify_candidate(
                artifact=artifact,
                run=run,
                jobs_resp=jobs_resp,
                record=record,
                repo=REPO,
                tree=TREE,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
            )[0]
        )

    def test_rejects_tree_mismatch_and_missing_deploy_tests_check(self):
        artifact, run, jobs_resp, record = make_valid_fixture()
        record["tree"] = OTHER_TREE
        self.assertFalse(
            vt.verify_candidate(
                artifact=artifact,
                run=run,
                jobs_resp=jobs_resp,
                record=record,
                repo=REPO,
                tree=TREE,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
            )[0]
        )

        artifact, run, jobs_resp, record = make_valid_fixture()
        record["checks"]["deploy_tests"] = False
        self.assertFalse(
            vt.verify_candidate(
                artifact=artifact,
                run=run,
                jobs_resp=jobs_resp,
                record=record,
                repo=REPO,
                tree=TREE,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
            )[0]
        )

    def test_rejects_missing_or_partial_or_duplicate_job_list(self):
        artifact, run, jobs_resp, record = make_valid_fixture()
        jobs_resp["total_count"] = 99
        self.assertFalse(
            vt.verify_candidate(
                artifact=artifact,
                run=run,
                jobs_resp=jobs_resp,
                record=record,
                repo=REPO,
                tree=TREE,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
            )[0]
        )

        artifact, run, jobs_resp, record = make_valid_fixture()
        jobs_resp["jobs"][1]["conclusion"] = "failure"
        self.assertFalse(
            vt.verify_candidate(
                artifact=artifact,
                run=run,
                jobs_resp=jobs_resp,
                record=record,
                repo=REPO,
                tree=TREE,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
            )[0]
        )

        artifact, run, jobs_resp, record = make_valid_fixture()
        jobs_resp["jobs"].append({"name": vt.JOB_LINT, "status": "completed", "conclusion": "success"})
        jobs_resp["total_count"] = len(jobs_resp["jobs"])
        self.assertFalse(
            vt.verify_candidate(
                artifact=artifact,
                run=run,
                jobs_resp=jobs_resp,
                record=record,
                repo=REPO,
                tree=TREE,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
            )[0]
        )

    def test_rejects_missing_or_failed_web_test_shard(self):
        artifact, run, jobs_resp, record = make_valid_fixture()
        jobs_resp["jobs"][3]["conclusion"] = "failure"
        ok, reason = vt.verify_candidate(
            artifact=artifact,
            run=run,
            jobs_resp=jobs_resp,
            record=record,
            repo=REPO,
            tree=TREE,
            require_rust=False,
            require_sbf_or_sdk=False,
            require_deploy_tests=True,
        )
        self.assertFalse(ok)
        self.assertIn("failure", reason)

        artifact, run, jobs_resp, record = make_valid_fixture()
        jobs_resp["jobs"] = [j for j in jobs_resp["jobs"] if j["name"] != "Web Tests (3/3)"]
        jobs_resp["total_count"] = len(jobs_resp["jobs"])
        ok, reason = vt.verify_candidate(
            artifact=artifact,
            run=run,
            jobs_resp=jobs_resp,
            record=record,
            repo=REPO,
            tree=TREE,
            require_rust=False,
            require_sbf_or_sdk=False,
            require_deploy_tests=True,
        )
        self.assertFalse(ok)
        self.assertIn("Web Tests (3/3)", reason)

        artifact, run, jobs_resp, record = make_valid_fixture()
        run["html_url"] = f"https://github.com/{REPO}/actions/runs/{RUN_ID}\n"
        self.assertFalse(
            vt.verify_candidate(
                artifact=artifact,
                run=run,
                jobs_resp=jobs_resp,
                record=record,
                repo=REPO,
                tree=TREE,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
            )[0]
        )

    def test_rejects_unexpected_zip_entries_and_oversize(self):
        with self.assertRaises(ValueError):
            vt.parse_record_zip(make_zip({"a": 1}, name="../evil.json"))
        with self.assertRaises(ValueError):
            vt.parse_record_zip(b"x" * (vt.MAX_ZIP_BYTES + 1))

    def test_find_verified_run_skips_bad_artifact_and_uses_valid_older(self):
        bad_art, bad_run, bad_jobs, bad_rec = make_valid_fixture(
            run_id=222, head_repo="fork/kasor", head_repo_id=888
        )
        bad_art["id"] = 200
        bad_art["created_at"] = "2026-12-19T18:00:00Z"

        good_art, good_run, good_jobs, good_rec = make_valid_fixture(run_id=111)
        good_art["id"] = 100
        good_art["created_at"] = "2026-12-19T17:00:00Z"

        def get_json(path: str):
            if "/actions/artifacts?" in path:
                return {"total_count": 2, "artifacts": [bad_art, good_art]}
            if path.endswith("/runs/222"):
                return bad_run
            if path.endswith("/runs/111"):
                return good_run
            if path.endswith("/runs/222/attempts/1/jobs?per_page=100"):
                return bad_jobs
            if path.endswith("/runs/111/attempts/1/jobs?per_page=100"):
                return good_jobs
            raise AssertionError(path)

        def download_zip(_repo: str, artifact_id: int) -> bytes:
            return make_zip(bad_rec if artifact_id == 200 else good_rec)

        match = vt.find_verified_run(
            repo=REPO,
            tree=TREE,
            require_rust=False,
            require_sbf_or_sdk=False,
            require_deploy_tests=True,
            get_json=get_json,
            download_zip=download_zip,
            log=lambda _m: None,
        )
        self.assertIsNotNone(match)
        self.assertEqual(match["run_id"], 111)

    def test_cmd_check_fails_closed_when_api_errors(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "out")
            with mock.patch.dict(os.environ, {"GH_TOKEN": "tok"}, clear=False):
                with mock.patch.object(vt.GitHubApiClient, "get_json", side_effect=OSError("boom")):
                    rc = vt.main(
                        [
                            "check",
                            "--repo",
                            REPO,
                            "--tree",
                            TREE,
                            "--deployed-sha",
                            HEAD_SHA,
                            "--expected-blob",
                            f".github/workflows/ci.yml={'1' * 40}",
                            "--expected-blob",
                            f".github/scripts/verified_tree.py={'2' * 40}",
                            "--expected-blob",
                            f"scripts/deploy/verify.sh={'3' * 40}",
                            "--require-deploy-tests",
                            "--github-output",
                            out,
                        ]
                    )
            self.assertEqual(rc, 0)
            with open(out, encoding="utf-8") as fh:
                content = fh.read()
            self.assertIn("skip=false\n", content)

    def test_cmd_write_round_trips_through_zip_and_verify(self):
        with tempfile.TemporaryDirectory() as tmp:
            rec_path = os.path.join(tmp, "record.json")
            rc = vt.main(
                [
                    "write",
                    "--tree",
                    TREE,
                    "--repo",
                    REPO,
                    "--event",
                    "pull_request",
                    "--run-id",
                    str(RUN_ID),
                    "--run-attempt",
                    "1",
                    "--head-sha",
                    HEAD_SHA,
                    "--rust",
                    "false",
                    "--sbf-or-sdk",
                    "false",
                    "--output",
                    rec_path,
                ]
            )
            self.assertEqual(rc, 0)
            with open(rec_path, encoding="utf-8") as fh:
                record = json.load(fh)
            parsed = vt.parse_record_zip(make_zip(record))
            artifact, run, jobs_resp, _ = make_valid_fixture(rust=False, sbf_or_sdk=False)
            ok, reason = vt.verify_candidate(
                artifact=artifact,
                run=run,
                jobs_resp=jobs_resp,
                record=parsed,
                repo=REPO,
                tree=TREE,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
            )
            self.assertTrue(ok, reason)

    def test_strip_auth_on_cross_host_redirect(self):
        import urllib.error
        import urllib.request

        handler = vt._StripAuthOnCrossHostRedirect()
        req = urllib.request.Request(
            "https://api.github.com/repos/AiltonSavio/kasor/actions/artifacts/1/zip",
            headers={"Authorization": "Bearer secret"},
        )
        redirected = handler.redirect_request(
            req,
            io.BytesIO(),
            302,
            "Found",
            {},
            "https://pipelines.actions.githubusercontent.com/blob?sig=xyz",
        )
        self.assertIsNotNone(redirected)
        self.assertFalse(redirected.has_header("Authorization"))

        with self.assertRaises(urllib.error.URLError):
            handler.redirect_request(
                req,
                io.BytesIO(),
                302,
                "Found",
                {},
                "http://pipelines.actions.githubusercontent.com/blob?sig=xyz",
            )

    def test_rejects_bad_html_url_and_bool_ids(self):
        artifact, run, jobs_resp, record = make_valid_fixture()
        run["html_url"] = f"https://github.com/{REPO}/actions/runs/{RUN_ID}\nspoof"
        self.assertFalse(
            vt.verify_candidate(
                artifact=artifact,
                run=run,
                jobs_resp=jobs_resp,
                record=record,
                repo=REPO,
                tree=TREE,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
            )[0]
        )

        artifact, run, jobs_resp, record = make_valid_fixture(run_id=1)
        run["id"] = True
        self.assertFalse(
            vt.verify_candidate(
                artifact=artifact,
                run=run,
                jobs_resp=jobs_resp,
                record=record,
                repo=REPO,
                tree=TREE,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
            )[0]
        )

    def test_base_commit_ci_green_checks_latest_main_push_run(self):
        base = "d" * 40
        good_run = {
            "id": 20,
            "created_at": "2026-12-19T17:10:00Z",
            "path": vt.EXPECTED_WORKFLOW_PATH,
            "event": "push",
            "head_sha": base,
            "head_branch": "main",
            "status": "completed",
            "conclusion": "success",
            "repository": {"full_name": REPO},
            "head_repository": {"full_name": REPO},
        }
        old_failed = dict(good_run, id=10, created_at="2026-12-19T17:00:00Z", conclusion="failure")
        self.assertTrue(
            vt.base_commit_ci_green(
                repo=REPO,
                base_sha=base,
                branch="main",
                get_json=lambda _p: {"workflow_runs": [old_failed, good_run]},
            )
        )
        new_failed = dict(good_run, id=30, created_at="2026-12-19T17:20:00Z", conclusion="failure")
        self.assertFalse(
            vt.base_commit_ci_green(
                repo=REPO,
                base_sha=base,
                branch="main",
                get_json=lambda _p: {"workflow_runs": [good_run, new_failed]},
            )
        )
        self.assertFalse(
            vt.base_commit_ci_green(
                repo=REPO,
                base_sha=base,
                branch="main",
                get_json=lambda _p: {"workflow_runs": []},
            )
        )

    def test_cmd_check_upgrades_to_full_checks_when_base_ci_not_green(self):
        artifact, run, jobs_resp, record = make_valid_fixture(rust=False, sbf_or_sdk=False)
        base = "d" * 40

        deployed_sha = "e" * 40
        blobs = {
            ".github/workflows/ci.yml": "1" * 40,
            ".github/scripts/verified_tree.py": "2" * 40,
            "scripts/deploy/verify.sh": "3" * 40,
        }

        def fake_get_json(_self, path: str):
            if path.endswith(f"/git/commits/{deployed_sha}"):
                return {"tree": {"sha": TREE}}
            if "/contents/" in path:
                for p, sha in blobs.items():
                    if p.replace("/", "%2F") in path or p in path:
                        return {"type": "file", "sha": sha}
            if "/actions/runs?head_sha=" in path:
                return {"workflow_runs": []}
            if "/actions/artifacts?" in path:
                return {"total_count": 1, "artifacts": [artifact]}
            if path.endswith(f"/runs/{RUN_ID}"):
                return run
            if path.endswith(f"/runs/{RUN_ID}/attempts/1/jobs?per_page=100"):
                return jobs_resp
            raise AssertionError(path)

        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "out")
            with mock.patch.dict(os.environ, {"GH_TOKEN": "tok"}, clear=False):
                with mock.patch.object(vt.GitHubApiClient, "get_json", fake_get_json):
                    with mock.patch.object(
                        vt.GitHubApiClient, "download_artifact_zip", lambda _s, _r, _a: make_zip(record)
                    ):
                        rc = vt.main(
                            [
                                "check",
                                "--repo",
                                REPO,
                                "--tree",
                                TREE,
                                "--deployed-sha",
                                deployed_sha,
                                "--expected-blob",
                                f".github/workflows/ci.yml={blobs['.github/workflows/ci.yml']}",
                                "--expected-blob",
                                f".github/scripts/verified_tree.py={blobs['.github/scripts/verified_tree.py']}",
                                "--expected-blob",
                                f"scripts/deploy/verify.sh={blobs['scripts/deploy/verify.sh']}",
                                "--require-deploy-tests",
                                "--require-base-ci-sha",
                                base,
                                "--require-base-ci-branch",
                                "main",
                                "--github-output",
                                out,
                            ]
                        )
            self.assertEqual(rc, 0)
            with open(out, encoding="utf-8") as fh:
                self.assertIn("skip=false\n", fh.read())

    def test_rejects_non_main_push_record(self):
        artifact, run, jobs_resp, record = make_valid_fixture(event="push")
        run["head_branch"] = "throwaway-branch"
        ok, reason = vt.verify_candidate(
            artifact=artifact,
            run=run,
            jobs_resp=jobs_resp,
            record=record,
            repo=REPO,
            tree=TREE,
            require_rust=False,
            require_sbf_or_sdk=False,
            require_deploy_tests=True,
        )
        self.assertFalse(ok)
        self.assertIn("main", reason)

    def test_find_verified_run_checks_deployed_tree_push_tree_and_blobs(self):
        deployed_sha = "e" * 40
        blobs = {
            ".github/workflows/ci.yml": "1" * 40,
            ".github/scripts/verified_tree.py": "2" * 40,
            "scripts/deploy/verify.sh": "3" * 40,
        }
        artifact, run, jobs_resp, record = make_valid_fixture(event="push")

        def make_get_json(*, api_tree=TREE, run_tree=TREE, bad_blob=None):
            def get_json(path: str):
                if path == f"/repos/{REPO}/git/commits/{deployed_sha}":
                    return {"tree": {"sha": api_tree}}
                if path == f"/repos/{REPO}/git/commits/{HEAD_SHA}":
                    return {"tree": {"sha": run_tree}}
                if path.startswith(f"/repos/{REPO}/contents/"):
                    for p, sha in blobs.items():
                        if path.startswith(f"/repos/{REPO}/contents/{p}?"):
                            return {"type": "file", "sha": "9" * 40 if p == bad_blob else sha}
                if "/actions/artifacts?" in path:
                    return {"total_count": 1, "artifacts": [artifact]}
                if path.endswith(f"/runs/{RUN_ID}"):
                    return run
                if path.endswith(f"/runs/{RUN_ID}/attempts/1/jobs?per_page=100"):
                    return jobs_resp
                raise AssertionError(path)

            return get_json

        # Happy path: deployed tree, push commit tree, and all 3 blobs match.
        self.assertIsNotNone(
            vt.find_verified_run(
                repo=REPO,
                tree=TREE,
                deployed_sha=deployed_sha,
                expected_blobs=blobs,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
                get_json=make_get_json(),
                download_zip=lambda _r, _a: make_zip(record),
                log=lambda _m: None,
            )
        )
        # Deployed commit tree mismatch rejected.
        self.assertIsNone(
            vt.find_verified_run(
                repo=REPO,
                tree=TREE,
                deployed_sha=deployed_sha,
                expected_blobs=blobs,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
                get_json=make_get_json(api_tree=OTHER_TREE),
                download_zip=lambda _r, _a: make_zip(record),
                log=lambda _m: None,
            )
        )
        # Push run's commit tree mismatch rejected.
        self.assertIsNone(
            vt.find_verified_run(
                repo=REPO,
                tree=TREE,
                deployed_sha=deployed_sha,
                expected_blobs=blobs,
                require_rust=False,
                require_sbf_or_sdk=False,
                require_deploy_tests=True,
                get_json=make_get_json(run_tree=OTHER_TREE),
                download_zip=lambda _r, _a: make_zip(record),
                log=lambda _m: None,
            )
        )
        # Any modified trusted blob rejected.
        for bad in blobs:
            self.assertIsNone(
                vt.find_verified_run(
                    repo=REPO,
                    tree=TREE,
                    deployed_sha=deployed_sha,
                    expected_blobs=blobs,
                    require_rust=False,
                    require_sbf_or_sdk=False,
                    require_deploy_tests=True,
                    get_json=make_get_json(bad_blob=bad),
                    download_zip=lambda _r, _a: make_zip(record),
                    log=lambda _m: None,
                ),
                f"should reject mismatch in {bad}",
            )

    def test_workflows_pin_all_actions_and_share_verify_script(self):
        import re

        repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
        uses_re = re.compile(r"uses:\s*([^@\s]+)@([^\s]+)")
        sha_re = re.compile(r"^[0-9a-f]{40}$")
        for rel in (".github/workflows/ci.yml", ".github/workflows/deploy.yml"):
            with open(os.path.join(repo_root, rel), encoding="utf-8") as fh:
                text = fh.read()
            matches = uses_re.findall(text)
            self.assertTrue(matches, f"no uses: found in {rel}")
            for action, ref in matches:
                self.assertRegex(ref, sha_re, f"{rel}: action {action}@{ref} is not SHA-pinned")
            self.assertIn("./scripts/deploy/verify.sh", text, f"{rel} must call shared verify.sh")
            self.assertIn("vitest run --shard=${{ matrix.shard }}/3", text, f"{rel} must shard vitest 3 ways")
        with open(os.path.join(repo_root, ".github/workflows/deploy.yml"), encoding="utf-8") as fh:
            deploy_text = fh.read()
        self.assertNotIn("apps/web/.next/cache", deploy_text)
        self.assertNotIn("http.extraheader", deploy_text)
        self.assertIn(
            "if: ${{ !cancelled() && needs.build.result == 'success' && needs.verify-gate.result == 'success' }}",
            deploy_text,
        )


if __name__ == "__main__":
    unittest.main()
