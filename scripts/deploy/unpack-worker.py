"""The build job supplies data only. Never unpack over checkout scripts or config."""
from pathlib import Path
import sys
import tarfile

dest = Path("apps/web/.open-next")
dest.mkdir(mode=0o700)
with tarfile.open(sys.argv[1], "r:gz") as archive:
    for member in archive:
        path = Path(member.name)
        if (not (member.isfile() or member.isdir()) or path.is_absolute() or ".." in path.parts
                or path.parts[0] not in ("assets", "kasor-target", "bundle")):
            raise ValueError("unexpected Worker archive member")
        archive.extract(member, dest, filter="data")
if not (dest / "bundle/index.js").is_file():
    raise ValueError("missing bundled Worker entry")
