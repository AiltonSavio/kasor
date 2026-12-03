#!/usr/bin/env python3
"""Fails when a relative link in a tracked Markdown file points at a path that does not exist."""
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
if broken:
    print("\n".join(broken), file=sys.stderr)
    print("These Markdown links point at paths that do not exist. Fix the link or the path.", file=sys.stderr)
    sys.exit(1)
