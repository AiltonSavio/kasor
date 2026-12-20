"""Prints each screenshot's last result from a Playwright JSON report. Usage: python3 summary.py <report.json>"""
import json
import sys

out = []


def walk(suite):
    for spec in suite.get("specs", []):
        results = [r for t in spec["tests"] for r in t["results"]]
        out.append((spec["title"], results[-1]["status"] if results else "none", len(results)))
    for child in suite.get("suites", []):
        walk(child)


for suite in json.load(open(sys.argv[1]))["suites"]:
    walk(suite)
for title, status, tries in sorted(out):
    print(status, tries, title)
print("passed", sum(status == "passed" for _, status, _ in out), "of", len(out))
