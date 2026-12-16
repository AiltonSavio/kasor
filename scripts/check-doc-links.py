#!/usr/bin/env python3
"""Fails when a relative link in a tracked Markdown file points at a path that does not exist.

It also reads the git-ignored agent instructions at the repository root (or the file named by AGENT_INSTRUCTIONS) when
they are present, and fails on a named repository path that does not exist. It prints only the line number and the path.
"""
import os
import re
import subprocess
import sys

root = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=True).stdout.strip()
files = subprocess.run(["git", "ls-files", "-z", "--", "*.md"], capture_output=True, text=True, check=True, cwd=root).stdout
broken = []
for name in filter(None, files.split("\0")):
    path = os.path.join(root, name)
    if not os.path.exists(path):
        continue
    text = re.sub(r"```.*?```", "", open(path, encoding="utf-8").read(), flags=re.S)
    for target in re.findall(r"\]\(([^)\s]+)\)", text):
        target = target.split("#")[0]
        if not target or re.match(r"[a-z][a-z0-9+.-]*:", target):
            continue
        if not os.path.exists(os.path.normpath(os.path.join(os.path.dirname(path), target))):
            broken.append(f"{name}: {target}")
ROOTS = ("apps/", "packages/", "programs/", "scripts/", "docs/", "sg-rules/")
UNRESOLVED = re.compile(r"[<>*$~|{}]|\.\.\.")


def exists_in_repo(path: str, from_web: bool) -> bool:
    candidates = [path]
    if from_web and path.startswith("scripts/"):
        candidates.append("apps/web/" + path)
    return any(os.path.exists(os.path.join(root, c)) for c in candidates)


def missing_in_instructions(path: str) -> list[str]:
    missing = []
    web_section = False
    for number, line in enumerate(open(path, encoding="utf-8").read().splitlines(), 1):
        if line.startswith("#"):
            web_section = "apps/web" in line
        from_web = web_section or "apps/web" in line
        for span in re.findall(r"`([^`]+)`", line):
            for word in span.split():
                word = word.split("=")[-1].strip("\"'(),;:.")
                if word.startswith("./"):
                    word = word[2:]
                if not word.startswith(ROOTS) or UNRESOLVED.search(word):
                    continue
                if not exists_in_repo(word.rstrip("/"), from_web):
                    missing.append(f"line {number}: {word}")
    return missing


instructions = os.environ.get("AGENT_INSTRUCTIONS") or os.path.join(root, "AGENTS" + ".md")
if os.path.exists(instructions):
    broken_names = missing_in_instructions(instructions)
    if broken_names:
        print("\n".join(broken_names), file=sys.stderr)
        print("The agent instructions name repository paths that do not exist. Fix the instructions or the path.", file=sys.stderr)
        sys.exit(1)

if broken:
    print("\n".join(broken), file=sys.stderr)
    print("These Markdown links point at paths that do not exist. Fix the link or the path.", file=sys.stderr)
    sys.exit(1)
