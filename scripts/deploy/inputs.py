"""Use tracked modes, paths and blob IDs. Treat unknown files as shared inputs."""
import hashlib
import platform
import re
import subprocess
import sys


def scope(path):
    if (path.startswith(("docs/", "tickets/", ".specs/", "programs/"))
            or path in ("Cargo.lock", "Cargo.toml", "Anchor.toml",
                        "apps/web/scripts/operator-board.html", "apps/web/scripts/operator-board.ts")
            or re.search(r"(^|/)test_[^/]+\.py$", path) or path.endswith(".md")
            or re.search(r"(^|/)(tests?|__tests__)/|\.(test|spec)\.[cm]?[jt]sx?$", path)):
        return "skip"
    if path.startswith(("apps/web/worker/", "apps/web/wrangler.", "apps/web/open-next.config.",
                        "apps/web/scripts/cloudflare.", "apps/web/scripts/cloudflare-settings.")):
        return "worker"
    return "both"


def fingerprint(tree, inputs):
    digest = hashlib.sha256()
    for value in inputs:
        digest.update(value.encode() + b"\0")
    for entry in tree.split(b"\0"):
        if entry and scope(entry.split(b"\t", 1)[1].decode()) == "both":
            digest.update(entry + b"\0")
    return digest.hexdigest()


if __name__ == "__main__":
    if sys.argv[1] == "superseded":
        paths = subprocess.check_output(["git", "diff", "--no-renames", "--name-only", "-z", "HEAD", sys.argv[2]])
        sys.exit(any(scope(p.decode()) != "skip" for p in paths.split(b"\0") if p))
    tree = subprocess.check_output(["git", "ls-tree", "-rz", "HEAD"])
    print(fingerprint(tree, [*sys.argv[1:], platform.system(), platform.machine(), *platform.libc_ver()]))
