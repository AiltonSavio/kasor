"""Writes a Playwright plan for one shard of ui-baseline.json's screens, and copies their approved PNGs.
Usage: python3 plan.py <manifest> <base url> <run dir> <shard> <shards>"""
import json
import shutil
import sys
from pathlib import Path

manifest_path, base, run, shard, shards = sys.argv[1], sys.argv[2], Path(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
manifest = json.loads(Path(manifest_path).read_text())
viewports = [dict(zip(("width", "height"), map(int, v.split("x")))) for v in manifest["viewports"]]
screens = [
    {"name": s["name"], "url": f"{base.rstrip('/')}/{s['path'].lstrip('/')}", **({"waitFor": s["waitFor"]} if s.get("waitFor") else {})}
    for s in manifest["screens"]
]
runs = sorted(f"{s['name']}-{v['width']}x{v['height']}.png" for s in screens for v in viewports)
only = runs[shard - 1 :: shards]
plan = {
    "viewports": viewports,
    "ruleViewports": [],
    "tapTarget": manifest.get("tapTarget", 44),
    "screens": screens,
    "hide": manifest.get("hide", []),
    "clock": manifest.get("clock"),
    "clockRuns": manifest.get("clockRuns", False),
    "seed": manifest.get("seed"),
    "maxDiffPixelRatio": manifest.get("maxDiffPixelRatio", 0),
    "fullPage": manifest.get("fullPage", True),
    "only": only,
}
(run / "baselines").mkdir(parents=True, exist_ok=True)
(run / "plan.json").write_text(json.dumps(plan))
approved = Path(manifest_path).parent / "ui-baselines"
for name in only:
    if (approved / name).exists():
        shutil.copy(approved / name, run / "baselines" / name)
print(f"shard {shard}/{shards}: {len(only)} of {len(runs)} screenshots")
