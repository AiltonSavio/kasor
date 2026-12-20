#!/usr/bin/env python3
"""Record and verify exact-tree CI results stored as GitHub Actions artifacts."""

from __future__ import annotations

import argparse
import io
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from typing import Any, Callable

API_BASE = "https://api.github.com"
API_HOST = "api.github.com"
ARTIFACT_PREFIX = "ci-tree-"
RECORD_FILENAME = "record.json"
EXPECTED_WORKFLOW_PATH = ".github/workflows/ci.yml"
EXPECTED_SCRIPT_PATH = ".github/scripts/verified_tree.py"
EXPECTED_DEPLOY_VERIFY_PATH = "scripts/deploy/verify.sh"
TRUSTED_BLOB_PATHS = (EXPECTED_WORKFLOW_PATH, EXPECTED_SCRIPT_PATH, EXPECTED_DEPLOY_VERIFY_PATH)
ALLOWED_EVENTS = frozenset({"pull_request", "push"})
TRUSTED_PUSH_BRANCH = "main"

JOB_CHANGES = "Detect Changed Areas"
JOB_LINT_SERVICE = "Lint & Service Verify"
JOB_LINT = "Lint, Unit Tests & Web Verify"
JOB_SECURITY = "Solana Security Standard"
JOB_SBF = "SBF Build & Full LiteSVM / SDK Suite"
JOB_RECORD = "Record Verified Tree"
JOB_SCREENS = "Screens"
WEB_SHARD_PREFIX = "Web Tests ("

SHA_RE = re.compile(r"^[0-9a-f]{40}$")
REPO_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")

MAX_ZIP_BYTES = 64 * 1024
MAX_RECORD_BYTES = 16 * 1024
MAX_ARTIFACT_PAGES = 5
HTTP_TIMEOUT_SECS = 15


class _StripAuthOnCrossHostRedirect(urllib.request.HTTPRedirectHandler):
    """Never forward Authorization to storage hosts returned by GitHub redirects."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new_parsed = urllib.parse.urlsplit(newurl)
        if new_parsed.scheme != "https":
            raise urllib.error.URLError(f"refusing non-HTTPS redirect: {newurl}")
        new_req = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new_req is None:
            return None
        old_host = (urllib.parse.urlsplit(req.full_url).hostname or "").lower()
        new_host = (new_parsed.hostname or "").lower()
        if new_host != old_host:
            new_req.remove_header("Authorization")
            new_req.remove_header("authorization")
        return new_req


def _is_pos_int(value: Any) -> bool:
    return type(value) is int and value > 0


def _parse_bool_flag(raw: str) -> bool:
    if raw == "true":
        return True
    if raw == "false":
        return False
    raise ValueError(f"expected 'true' or 'false', got {raw!r}")


def artifact_name_for_tree(tree: str) -> str:
    if not SHA_RE.match(tree):
        raise ValueError(f"invalid tree hash: {tree!r}")
    return f"{ARTIFACT_PREFIX}{tree}"


def build_record(
    *,
    tree: str,
    repo: str,
    event: str,
    run_id: int,
    run_attempt: int,
    head_sha: str,
    rust: bool,
    sbf_or_sdk: bool,
    screens: bool = False,
    web_shards: int = 3,
) -> dict[str, Any]:
    if not SHA_RE.match(tree):
        raise ValueError(f"invalid tree hash: {tree!r}")
    if not REPO_RE.match(repo):
        raise ValueError(f"invalid repository: {repo!r}")
    if event not in ALLOWED_EVENTS:
        raise ValueError(f"unsupported event: {event!r}")
    if not _is_pos_int(run_id) or not _is_pos_int(run_attempt):
        raise ValueError("run_id and run_attempt must be positive integers")
    if not _is_pos_int(web_shards):
        raise ValueError("web_shards must be a positive integer")
    if not SHA_RE.match(head_sha):
        raise ValueError(f"invalid head_sha: {head_sha!r}")
    return {
        "version": 1,
        "tree": tree,
        "repo": repo,
        "event": event,
        "run_id": run_id,
        "run_attempt": run_attempt,
        "head_sha": head_sha,
        "checks": {
            "js_lint_verify": True,
            "deploy_tests": True,
            "web_shards": web_shards,
            "rust": bool(rust),
            "sbf_or_sdk": bool(sbf_or_sdk),
            "screens": bool(screens),
        },
    }


def parse_record_zip(data: bytes) -> dict[str, Any]:
    if len(data) > MAX_ZIP_BYTES:
        raise ValueError(f"artifact zip exceeds {MAX_ZIP_BYTES} bytes")
    with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
        names = zf.namelist()
        if names != [RECORD_FILENAME]:
            raise ValueError(f"unexpected zip entries: {names!r}")
        info = zf.getinfo(RECORD_FILENAME)
        if info.file_size > MAX_RECORD_BYTES:
            raise ValueError(f"record exceeds {MAX_RECORD_BYTES} bytes")
        with zf.open(info, "r") as handle:
            raw = handle.read(MAX_RECORD_BYTES + 1)
    if len(raw) > MAX_RECORD_BYTES:
        raise ValueError(f"record exceeds {MAX_RECORD_BYTES} bytes")
    parsed = json.loads(raw.decode("utf-8"))
    if not isinstance(parsed, dict):
        raise ValueError("record must be a JSON object")
    return parsed


def verify_candidate(
    *,
    artifact: dict[str, Any],
    run: dict[str, Any],
    jobs_resp: dict[str, Any],
    record: dict[str, Any],
    repo: str,
    tree: str,
    require_rust: bool,
    require_sbf_or_sdk: bool,
    require_deploy_tests: bool,
    require_screens: bool = False,
) -> tuple[bool, str]:
    expected_name = artifact_name_for_tree(tree)
    if artifact.get("name") != expected_name:
        return False, "artifact name mismatch"
    if artifact.get("expired") is not False:
        return False, "artifact expired"

    art_wf = artifact.get("workflow_run")
    if not isinstance(art_wf, dict):
        return False, "artifact missing workflow_run"
    run_id = art_wf.get("id")
    if not _is_pos_int(run_id) or type(run.get("id")) is not int or run.get("id") != run_id:
        return False, "workflow run id mismatch"

    repo_obj = run.get("repository")
    head_repo_obj = run.get("head_repository")
    if not isinstance(repo_obj, dict) or repo_obj.get("full_name") != repo:
        return False, "run repository mismatch"
    if not isinstance(head_repo_obj, dict) or head_repo_obj.get("full_name") != repo:
        return False, "run head_repository is not this repository (fork or deleted repo)"

    repo_id = repo_obj.get("id")
    if not _is_pos_int(repo_id):
        return False, "missing repository id"
    if type(art_wf.get("repository_id")) is not int or art_wf.get("repository_id") != repo_id:
        return False, "artifact repository_id mismatch"
    if type(art_wf.get("head_repository_id")) is not int or art_wf.get("head_repository_id") != repo_id:
        return False, "artifact head_repository_id mismatch"

    event = run.get("event")
    if event not in ALLOWED_EVENTS:
        return False, f"disallowed event {event!r}"
    if event == "push" and run.get("head_branch") != TRUSTED_PUSH_BRANCH:
        return False, f"push run branch {run.get('head_branch')!r} is not {TRUSTED_PUSH_BRANCH!r}"
    if run.get("path") != EXPECTED_WORKFLOW_PATH:
        return False, f"unexpected workflow path {run.get('path')!r}"
    if run.get("status") != "completed":
        return False, f"run not completed ({run.get('status')!r})"
    if run.get("conclusion") != "success":
        return False, f"run not successful ({run.get('conclusion')!r})"

    run_attempt = run.get("run_attempt")
    if not _is_pos_int(run_attempt):
        return False, "invalid run_attempt"

    head_sha = run.get("head_sha")
    if not isinstance(head_sha, str) or not SHA_RE.match(head_sha):
        return False, "invalid run head_sha"

    html_url = run.get("html_url")
    expected_url_re = rf"https://github\.com/{re.escape(repo)}/actions/runs/{run_id}(?:/attempts/\d+)?"
    if not isinstance(html_url, str) or not re.fullmatch(expected_url_re, html_url):
        return False, "unexpected run html_url"

    if record.get("version") != 1 or type(record.get("version")) is not int:
        return False, "unsupported record version"
    if record.get("tree") != tree:
        return False, "record tree mismatch"
    if record.get("repo") != repo:
        return False, "record repo mismatch"
    if record.get("event") != event:
        return False, "record event mismatch"
    if record.get("run_id") != run_id or type(record.get("run_id")) is not int:
        return False, "record run_id mismatch"
    if record.get("run_attempt") != run_attempt or type(record.get("run_attempt")) is not int:
        return False, "record run_attempt mismatch"
    if record.get("head_sha") != head_sha:
        return False, "record head_sha mismatch"

    checks = record.get("checks")
    if not isinstance(checks, dict):
        return False, "record checks missing"
    if checks.get("js_lint_verify") is not True:
        return False, "js_lint_verify not recorded"
    if require_deploy_tests and checks.get("deploy_tests") is not True:
        return False, "deploy_tests not recorded"
    web_shards = checks.get("web_shards")
    if not _is_pos_int(web_shards):
        return False, "web_shards missing or invalid"
    if require_rust and checks.get("rust") is not True:
        return False, "rust checks not recorded"
    if require_sbf_or_sdk and checks.get("sbf_or_sdk") is not True:
        return False, "sbf_or_sdk checks not recorded"
    if require_screens and checks.get("screens") is not True:
        return False, "screens checks not recorded"

    jobs = jobs_resp.get("jobs")
    total_count = jobs_resp.get("total_count")
    if not isinstance(jobs, list) or type(total_count) is not int or total_count != len(jobs):
        return False, "incomplete jobs listing"

    conclusions: dict[str, str] = {}
    for job in jobs:
        if not isinstance(job, dict):
            return False, "invalid job entry"
        name = job.get("name")
        status = job.get("status")
        conclusion = job.get("conclusion")
        if not isinstance(name, str) or name in conclusions:
            return False, f"invalid or duplicate job name {name!r}"
        if status != "completed":
            return False, f"job {name!r} not completed"
        if conclusion not in ("success", "skipped"):
            return False, f"job {name!r} conclusion is {conclusion!r}"
        conclusions[name] = conclusion

    required_jobs = [JOB_CHANGES, JOB_LINT_SERVICE, JOB_LINT, JOB_RECORD]
    required_jobs.extend(f"{WEB_SHARD_PREFIX}{i}/{web_shards})" for i in range(1, web_shards + 1))
    if require_rust:
        required_jobs.append(JOB_SECURITY)
    if require_sbf_or_sdk:
        required_jobs.append(JOB_SBF)
    if require_screens:
        required_jobs.append(JOB_SCREENS)

    for job_name in required_jobs:
        if conclusions.get(job_name) != "success":
            return False, f"required job {job_name!r} did not succeed"

    extra_shards = [
        name for name in conclusions if name.startswith(WEB_SHARD_PREFIX) and name not in required_jobs
    ]
    if extra_shards:
        return False, f"unexpected web test shard jobs: {extra_shards!r}"

    return True, "ok"


class GitHubApiClient:
    def __init__(self, token: str):
        if not token:
            raise ValueError("missing GH_TOKEN")
        self._token = token
        self._opener = urllib.request.build_opener(_StripAuthOnCrossHostRedirect())

    def _get_bytes(self, path: str, *, accept: str, max_bytes: int) -> bytes:
        url = f"{API_BASE}{path}"
        parsed = urllib.parse.urlsplit(url)
        if parsed.scheme != "https" or (parsed.hostname or "").lower() != API_HOST:
            raise ValueError(f"refusing unexpected API url: {url}")
        req = urllib.request.Request(
            url,
            headers={
                "Accept": accept,
                "Authorization": f"Bearer {self._token}",
                "X-GitHub-Api-Version": "2022-11-28",
                "User-Agent": "kasor-verified-tree",
            },
            method="GET",
        )
        with self._opener.open(req, timeout=HTTP_TIMEOUT_SECS) as resp:
            data = resp.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise ValueError(f"response from {path} exceeded {max_bytes} bytes")
        return data

    def get_json(self, path: str) -> dict[str, Any]:
        raw = self._get_bytes(path, accept="application/vnd.github+json", max_bytes=2 * 1024 * 1024)
        data = json.loads(raw.decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError(f"expected JSON object from {path}")
        return data

    def download_artifact_zip(self, repo: str, artifact_id: int) -> bytes:
        return self._get_bytes(
            f"/repos/{repo}/actions/artifacts/{artifact_id}/zip",
            accept="application/vnd.github+json",
            max_bytes=MAX_ZIP_BYTES,
        )


def commit_tree_sha(*, repo: str, commit_sha: str, get_json: Callable[[str], dict[str, Any]]) -> str | None:
    if not SHA_RE.match(commit_sha):
        return None
    commit = get_json(f"/repos/{repo}/git/commits/{commit_sha}")
    tree_obj = commit.get("tree")
    if not isinstance(tree_obj, dict):
        return None
    tree_sha = tree_obj.get("sha")
    if not isinstance(tree_sha, str) or not SHA_RE.match(tree_sha):
        return None
    return tree_sha


def file_blob_sha(
    *,
    repo: str,
    ref: str,
    path: str,
    get_json: Callable[[str], dict[str, Any]],
) -> str | None:
    if not SHA_RE.match(ref):
        return None
    encoded_path = "/".join(urllib.parse.quote(part, safe="") for part in path.split("/"))
    resp = get_json(f"/repos/{repo}/contents/{encoded_path}?ref={ref}")
    if resp.get("type") != "file":
        return None
    sha = resp.get("sha")
    if not isinstance(sha, str) or not SHA_RE.match(sha):
        return None
    return sha


def parse_expected_blobs(items: list[str]) -> dict[str, str]:
    blobs: dict[str, str] = {}
    for item in items:
        if "=" not in item:
            raise ValueError(f"invalid --expected-blob {item!r}, expected path=sha")
        path, sha = item.split("=", 1)
        if not path or not SHA_RE.match(sha):
            raise ValueError(f"invalid --expected-blob {item!r}")
        blobs[path] = sha
    for required_path in TRUSTED_BLOB_PATHS:
        if required_path not in blobs:
            raise ValueError(f"missing required --expected-blob for {required_path}")
    return blobs


def find_verified_run(
    *,
    repo: str,
    tree: str,
    deployed_sha: str | None = None,
    expected_blobs: dict[str, str] | None = None,
    require_rust: bool,
    require_sbf_or_sdk: bool,
    require_deploy_tests: bool,
    get_json: Callable[[str], dict[str, Any]],
    require_screens: bool = False,
    download_zip: Callable[[str, int], bytes],
    log: Callable[[str], None] = lambda msg: print(msg, file=sys.stderr),
) -> dict[str, Any] | None:
    if not REPO_RE.match(repo):
        raise ValueError(f"invalid repository: {repo!r}")
    name = artifact_name_for_tree(tree)

    if deployed_sha is not None:
        api_tree = commit_tree_sha(repo=repo, commit_sha=deployed_sha, get_json=get_json)
        if api_tree != tree:
            log(f"Deployed commit {deployed_sha} tree ({api_tree}) does not equal {tree}; failing closed.")
            return None

    if expected_blobs is not None:
        for required_path in TRUSTED_BLOB_PATHS:
            if required_path not in expected_blobs or not SHA_RE.match(expected_blobs[required_path]):
                log(f"Missing or invalid expected blob for {required_path}; failing closed.")
                return None

    query_name = urllib.parse.quote(name, safe="")

    candidates: list[dict[str, Any]] = []
    for page in range(1, MAX_ARTIFACT_PAGES + 1):
        resp = get_json(f"/repos/{repo}/actions/artifacts?name={query_name}&per_page=100&page={page}")
        items = resp.get("artifacts")
        if not isinstance(items, list):
            raise ValueError("artifacts response missing list")
        for item in items:
            if isinstance(item, dict) and item.get("name") == name and item.get("expired") is False:
                candidates.append(item)
        total = resp.get("total_count")
        if not items or (type(total) is int and page * 100 >= total):
            break

    candidates.sort(key=lambda a: str(a.get("created_at") or ""), reverse=True)

    run_cache: dict[int, dict[str, Any]] = {}
    jobs_cache: dict[tuple[int, int], dict[str, Any]] = {}

    for artifact in candidates:
        artifact_id = artifact.get("id")
        art_wf = artifact.get("workflow_run")
        if not _is_pos_int(artifact_id) or not isinstance(art_wf, dict):
            continue
        run_id = art_wf.get("id")
        if not _is_pos_int(run_id):
            continue

        try:
            if run_id not in run_cache:
                run_cache[run_id] = get_json(f"/repos/{repo}/actions/runs/{run_id}")
            run = run_cache[run_id]
            run_attempt = run.get("run_attempt")
            if not _is_pos_int(run_attempt):
                log(f"Skipping artifact {artifact_id}: invalid run_attempt for run {run_id}")
                continue
            if (run_id, run_attempt) not in jobs_cache:
                jobs_cache[(run_id, run_attempt)] = get_json(
                    f"/repos/{repo}/actions/runs/{run_id}/attempts/{run_attempt}/jobs?per_page=100"
                )
            jobs_resp = jobs_cache[(run_id, run_attempt)]
            record = parse_record_zip(download_zip(repo, artifact_id))
        except (urllib.error.URLError, ValueError, KeyError, json.JSONDecodeError, zipfile.BadZipFile, OSError) as exc:
            log(f"Skipping artifact {artifact_id} (run {run_id}): {exc}")
            continue

        ok, reason = verify_candidate(
            artifact=artifact,
            run=run,
            jobs_resp=jobs_resp,
            record=record,
            repo=repo,
            tree=tree,
            require_rust=require_rust,
            require_sbf_or_sdk=require_sbf_or_sdk,
            require_deploy_tests=require_deploy_tests,
            require_screens=require_screens,
        )
        if not ok:
            log(f"Skipping artifact {artifact_id} (run {run_id}): {reason}")
            continue

        run_head_sha = run["head_sha"]
        if run["event"] == "push":
            try:
                run_tree = commit_tree_sha(repo=repo, commit_sha=run_head_sha, get_json=get_json)
            except (urllib.error.URLError, ValueError, KeyError, json.JSONDecodeError, OSError) as exc:
                log(f"Skipping artifact {artifact_id} (run {run_id}): commit tree check failed: {exc}")
                continue
            if run_tree != tree:
                log(
                    f"Skipping artifact {artifact_id} (run {run_id}): "
                    f"push commit tree {run_tree!r} != {tree!r}"
                )
                continue

        if expected_blobs is not None:
            blob_mismatch = None
            try:
                for path, want_sha in expected_blobs.items():
                    got_sha = file_blob_sha(repo=repo, ref=run_head_sha, path=path, get_json=get_json)
                    if got_sha != want_sha:
                        blob_mismatch = f"blob {path} at {run_head_sha} is {got_sha!r}, expected {want_sha!r}"
                        break
            except (urllib.error.URLError, ValueError, KeyError, json.JSONDecodeError, OSError) as exc:
                log(f"Skipping artifact {artifact_id} (run {run_id}): blob check failed: {exc}")
                continue
            if blob_mismatch is not None:
                log(f"Skipping artifact {artifact_id} (run {run_id}): {blob_mismatch}")
                continue

        return {
            "run_id": run["id"],
            "run_attempt": run["run_attempt"],
            "html_url": run["html_url"],
            "event": run["event"],
            "head_sha": run["head_sha"],
            "artifact_id": artifact_id,
            "tree": tree,
        }

    return None


def _append_file(path: str | None, content: str) -> None:
    if not path:
        return
    with open(path, "a", encoding="utf-8") as handle:
        handle.write(content)


def cmd_write(args: argparse.Namespace) -> int:
    record = build_record(
        tree=args.tree,
        repo=args.repo,
        event=args.event,
        run_id=args.run_id,
        run_attempt=args.run_attempt,
        head_sha=args.head_sha,
        rust=_parse_bool_flag(args.rust),
        sbf_or_sdk=_parse_bool_flag(args.sbf_or_sdk),
        screens=_parse_bool_flag(args.screens),
        web_shards=args.web_shards,
    )
    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    with open(args.output, "w", encoding="utf-8") as handle:
        json.dump(record, handle, indent=2, sort_keys=True)
        handle.write("\n")
    print(f"Wrote verified tree record for {args.tree} (run {args.run_id}, attempt {args.run_attempt})")
    return 0


def base_commit_ci_green(
    *,
    repo: str,
    base_sha: str,
    branch: str,
    get_json: Callable[[str], dict[str, Any]],
) -> bool:
    """Return True only when the latest CI push run for base_sha on branch succeeded."""
    if not REPO_RE.match(repo) or not SHA_RE.match(base_sha):
        return False
    encoded_branch = urllib.parse.quote(branch, safe="")
    resp = get_json(
        f"/repos/{repo}/actions/runs?head_sha={base_sha}&event=push&branch={encoded_branch}&per_page=100"
    )
    runs = resp.get("workflow_runs")
    if not isinstance(runs, list):
        return False
    matching = [
        r
        for r in runs
        if isinstance(r, dict)
        and r.get("path") == EXPECTED_WORKFLOW_PATH
        and r.get("event") == "push"
        and r.get("head_sha") == base_sha
        and r.get("head_branch") == branch
        and isinstance(r.get("repository"), dict)
        and r["repository"].get("full_name") == repo
        and isinstance(r.get("head_repository"), dict)
        and r["head_repository"].get("full_name") == repo
    ]
    if not matching:
        return False
    matching.sort(key=lambda r: (str(r.get("created_at") or ""), r.get("id") or 0), reverse=True)
    latest = matching[0]
    return latest.get("status") == "completed" and latest.get("conclusion") == "success"


def cmd_check(args: argparse.Namespace) -> int:
    try:
        token = os.environ.get("GH_TOKEN", "")
        client = GitHubApiClient(token)
        require_rust = args.require_rust
        require_sbf_or_sdk = args.require_sbf_or_sdk
        require_screens = args.require_screens
        if args.require_base_ci_sha and not (require_rust and require_sbf_or_sdk and require_screens):
            base_ok = base_commit_ci_green(
                repo=args.repo,
                base_sha=args.require_base_ci_sha,
                branch=args.require_base_ci_branch,
                get_json=client.get_json,
            )
            if not base_ok:
                print(
                    f"Base commit {args.require_base_ci_sha} does not have a green CI run on "
                    f"{args.require_base_ci_branch}; requiring full Rust, SBF and screens checks.",
                    file=sys.stderr,
                )
                require_rust = True
                require_sbf_or_sdk = True
                require_screens = True
        if not args.deployed_sha or not SHA_RE.match(args.deployed_sha):
            raise ValueError("missing or invalid --deployed-sha")
        expected_blobs = parse_expected_blobs(args.expected_blob)
        match = find_verified_run(
            repo=args.repo,
            tree=args.tree,
            deployed_sha=args.deployed_sha,
            expected_blobs=expected_blobs,
            require_rust=require_rust,
            require_sbf_or_sdk=require_sbf_or_sdk,
            require_deploy_tests=args.require_deploy_tests,
            require_screens=require_screens,
            get_json=client.get_json,
            download_zip=client.download_artifact_zip,
        )
    except Exception as exc:  # Fail closed on any lookup error.
        print(f"::warning::verified-tree lookup failed closed: {exc}", file=sys.stderr)
        _append_file(args.github_output, "skip=false\nverified_run_id=\nverified_run_url=\n")
        return 0

    if match is None:
        print(f"No matching verified CI run found for tree {args.tree}; running full checks.")
        _append_file(args.github_output, "skip=false\nverified_run_id=\nverified_run_url=\n")
        return 0

    msg = (
        f"Tree {args.tree} already passed CI in {match['event']} run "
        f"{match['run_id']} (attempt {match['run_attempt']}): {match['html_url']}"
    )
    print(msg)
    _append_file(
        args.github_output,
        f"skip=true\nverified_run_id={match['run_id']}\nverified_run_url={match['html_url']}\n",
    )
    _append_file(
        args.github_summary,
        f"Reused verified CI run [{match['run_id']}]({match['html_url']}) "
        f"for exact tree `{args.tree}` (attempt {match['run_attempt']}).\n",
    )
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Record and verify exact-tree CI runs.")
    sub = parser.add_subparsers(dest="command", required=True)

    p_write = sub.add_parser("write")
    p_write.add_argument("--tree", required=True)
    p_write.add_argument("--repo", required=True)
    p_write.add_argument("--event", required=True)
    p_write.add_argument("--run-id", type=int, required=True)
    p_write.add_argument("--run-attempt", type=int, required=True)
    p_write.add_argument("--head-sha", required=True)
    p_write.add_argument("--rust", required=True)
    p_write.add_argument("--sbf-or-sdk", required=True)
    p_write.add_argument("--screens", default="false")
    p_write.add_argument("--web-shards", type=int, default=3)
    p_write.add_argument("--output", required=True)
    p_write.set_defaults(func=cmd_write)

    p_check = sub.add_parser("check")
    p_check.add_argument("--repo", required=True)
    p_check.add_argument("--tree", required=True)
    p_check.add_argument("--deployed-sha", required=True)
    p_check.add_argument("--expected-blob", action="append", default=[])
    p_check.add_argument("--require-rust", action="store_true")
    p_check.add_argument("--require-sbf-or-sdk", action="store_true")
    p_check.add_argument("--require-screens", action="store_true")
    p_check.add_argument("--require-deploy-tests", action="store_true")
    p_check.add_argument("--require-base-ci-sha")
    p_check.add_argument("--require-base-ci-branch", default="main")
    p_check.add_argument("--github-output")
    p_check.add_argument("--github-summary")
    p_check.set_defaults(func=cmd_check)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
