#!/usr/bin/env python3
"""Fetches a pinned container image into a folder, and runs a command inside it with bwrap, without root.

  image.py pull REGISTRY/REPO@sha256:DIGEST DIR    unpack the image's linux/amd64 files into DIR/rootfs
  image.py run DIR [--bind SOURCE /mnt/TARGET]... [--env KEY=VALUE]... [--chdir PATH] [--tmp DIR] -- COMMAND...
                                                   run COMMAND in DIR/rootfs, with each SOURCE folder at its TARGET

The machine shares its network with the command, so a server on localhost is reachable from inside. Every blob is
checked against its sha256, so DIR holds exactly the image the digest names. DIR/.ready marks a finished pull.
"""

import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import urllib.request

ACCEPT = ", ".join([
    "application/vnd.oci.image.index.v1+json",
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.docker.distribution.manifest.list.v2+json",
    "application/vnd.docker.distribution.manifest.v2+json",
])
ARCH = {"x86_64": "amd64", "aarch64": "arm64"}.get(platform.machine(), platform.machine())


class Problem(Exception):
    pass


def parse(ref):
    name, _, digest = ref.partition("@")
    registry, _, repo = name.partition("/")
    repo = repo.split(":")[0]
    if not digest.startswith("sha256:") or not repo:
        raise Problem(f"{ref} is not REGISTRY/REPO[:TAG]@sha256:DIGEST")
    return registry, repo, digest


def get(url, accept=None):
    request = urllib.request.Request(url, headers={"Accept": accept} if accept else {})
    return urllib.request.urlopen(request, timeout=60)


def checked(data, digest):
    if "sha256:" + hashlib.sha256(data).hexdigest() != digest:
        raise Problem(f"the registry sent bytes that do not match {digest}")
    return data


def manifest(registry, repo, digest):
    with get(f"https://{registry}/v2/{repo}/manifests/{digest}", ACCEPT) as response:
        body = json.loads(checked(response.read(), digest))
    if "manifests" in body:
        mine = [m for m in body["manifests"] if m.get("platform", {}).get("os") == "linux" and m["platform"].get("architecture") == ARCH]
        if not mine:
            raise Problem(f"the image has no linux/{ARCH} variant")
        return manifest(registry, repo, mine[0]["digest"])
    return body


class Hashing:
    """A readable stream that hashes what passes through it."""

    def __init__(self, raw):
        self.raw, self.sha = raw, hashlib.sha256()

    def read(self, size=-1):
        data = self.raw.read(size)
        self.sha.update(data)
        return data


def remove(path):
    if os.path.islink(path) or os.path.isfile(path):
        os.unlink(path)
    elif os.path.isdir(path):
        shutil.rmtree(path)


def inside(rootfs, name):
    """Where NAME is in the image, reading its folders' links as a container does: an absolute target starts at the
    image's root, and ".." stops there. So no link can lead a layer onto this machine's files."""
    path, hops = rootfs, 0
    parts = [p for p in os.path.dirname(name).split("/") if p not in ("", ".")]
    while parts:
        part = parts.pop(0)
        if part == "..":
            path = os.path.dirname(path) if path != rootfs else rootfs
            continue
        candidate = os.path.join(path, part)
        if os.path.islink(candidate):
            hops += 1
            if hops > 40:
                raise Problem(f"too many links on the way to {name}")
            target = os.readlink(candidate)
            parts = [p for p in target.split("/") if p not in ("", ".")] + parts
            if target.startswith("/"):
                path = rootfs
            continue
        path = candidate
    return os.path.join(path, os.path.basename(name))


def unpack(stream, rootfs):
    """Applies one layer: whiteout files delete what lower layers left; devices are skipped (bwrap gives /dev)."""
    written = set()
    with tarfile.open(fileobj=stream, mode="r|*") as tar:
        for member in tar:
            name = os.path.normpath(member.name.lstrip("/"))
            if name.startswith(".."):
                raise Problem(f"a layer writes outside the image: {member.name}")
            base = os.path.basename(name)
            if base == ".wh..wh..opq":
                here = os.path.dirname(inside(rootfs, name))
                for child in os.listdir(here) if os.path.isdir(here) else []:
                    if os.path.join(here, child) not in written:
                        remove(os.path.join(here, child))
                continue
            if base.startswith(".wh."):
                remove(inside(rootfs, os.path.join(os.path.dirname(name), base[4:])))
                continue
            if member.ischr() or member.isblk() or member.isfifo():
                continue
            target = inside(rootfs, name)
            if not member.isdir() and os.path.lexists(target):
                remove(target)
            # The folders on the way are real folders now, so tar writes exactly at the resolved place.
            member.name = os.path.relpath(target, rootfs)
            if member.islnk():
                member.linkname = os.path.relpath(inside(rootfs, os.path.normpath(member.linkname.lstrip("/"))), rootfs)
            member.mode |= 0o200 if not member.issym() else 0
            tar.extract(member, rootfs, set_attrs=not member.issym(), filter="fully_trusted")
            written.add(target)
        tar.members = []


def pull(ref, folder):
    if os.path.exists(os.path.join(folder, ".ready")):
        return
    registry, repo, digest = parse(ref)
    body = manifest(registry, repo, digest)
    shutil.rmtree(folder, ignore_errors=True)
    rootfs = os.path.realpath(os.path.join(folder, "rootfs"))
    os.makedirs(rootfs)
    with get(f"https://{registry}/v2/{repo}/blobs/{body['config']['digest']}") as response:
        config = json.loads(checked(response.read(), body["config"]["digest"]))
    for layer in body["layers"]:
        with get(f"https://{registry}/v2/{repo}/blobs/{layer['digest']}") as response:
            stream = Hashing(response)
            unpack(stream, rootfs)
            while stream.read(1 << 20):
                pass
            if "sha256:" + stream.sha.hexdigest() != layer["digest"]:
                raise Problem(f"layer {layer['digest']} did not match its digest")
    with open(os.path.join(folder, "config.json"), "w") as f:
        json.dump(config.get("config", {}), f)
    with open(os.path.join(folder, ".ready"), "w") as f:
        f.write(ref + "\n")


def run(folder, binds, env, chdir, command, tmp=None):
    """Runs COMMAND in the image with its own environment plus ENV, and each (source, target) of BINDS mounted under
    /mnt. The image's files stay read-only. /tmp is the folder TMP when given, on disk: in memory, Chromium's files
    there count against the run's memory cap."""
    with open(os.path.join(folder, "config.json")) as f:
        config = json.load(f)
    environment = dict(e.split("=", 1) for e in config.get("Env") or [])
    environment.update({"HOME": "/tmp", **env})
    args = ["bwrap", "--ro-bind", os.path.join(folder, "rootfs"), "/", "--dev", "/dev", "--tmpfs", "/dev/shm", "--proc", "/proc",
            *(["--bind", os.path.abspath(tmp), "/tmp"] if tmp else ["--tmpfs", "/tmp"]), "--tmpfs", "/mnt", "--ro-bind", "/etc/resolv.conf", "/etc/resolv.conf",
            "--ro-bind", "/etc/hosts", "/etc/hosts", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--die-with-parent",
            "--clearenv"]
    for source, target in binds:
        if not target.startswith("/mnt/"):
            raise Problem(f"a folder can only be mounted under /mnt, not at {target}")
        args += ["--bind", os.path.abspath(source), target]
    for key, value in environment.items():
        args += ["--setenv", key, value]
    args += ["--chdir", chdir, "--", *command]
    return subprocess.run(args).returncode


def main(argv):
    if len(argv) == 3 and argv[0] == "pull":
        pull(argv[1], argv[2])
        return 0
    if len(argv) >= 3 and argv[0] == "run" and "--" in argv:
        split = argv.index("--")
        options, command = argv[2:split], argv[split + 1:]
        binds, env, chdir, tmp = [], {}, "/tmp", None
        while options:
            flag = options.pop(0)
            if flag == "--bind" and len(options) >= 2:
                binds.append((options.pop(0), options.pop(0)))
            elif flag == "--env" and options and "=" in options[0]:
                key, _, value = options.pop(0).partition("=")
                env[key] = value
            elif flag == "--chdir" and options:
                chdir = options.pop(0)
            elif flag == "--tmp" and options:
                tmp = options.pop(0)
            else:
                raise Problem(f"unknown option {flag}")
        return run(argv[1], binds, env, chdir, command, tmp)
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Problem as problem:
        print(f"image.py: {problem}", file=sys.stderr)
        sys.exit(2)
