import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { screens, viewports } from "../ui-baseline.json";

const directory = "src/app/dev/screens/[name]";
const read = (path: string) => readFileSync(path, "utf8");
const deferred = new Map([
  ["pack-or-pump-demo", "goes with Pack or Pump"],
  ["pack-or-pump-none", "goes with Pack or Pump"],
]);

function fixtureNames() {
  const page = read(join(directory, "page.tsx"));
  const names = new Set<string>();
  for (const [, name] of page.matchAll(/name === "([^"]+)"/g)) names.add(name);
  for (const [list] of page.matchAll(/\[[^\]]+\]\s*\.includes\(name\)/g))
    for (const [, name] of list.matchAll(/"([^"]+)"/g)) names.add(name);

  // Sibling pages select from *_FIXTURES arrays or the keys of their display data.
  for (const file of readdirSync(directory).filter((f) => f.endsWith("-fixtures.tsx"))) {
    const source = read(join(directory, file));
    for (const [, list] of source.matchAll(/const \w+_FIXTURES = \[([^\]]*)\]/g))
      for (const [, name] of list.matchAll(/"([^"]+)"/g)) names.add(name);
    for (const [, name] of source.matchAll(/"(ribbon-[\w-]+|pack-or-pump-[\w-]+)":/g)) names.add(name);
  }
  return names;
}

it("every dev screen has a consumer", () => {
  const sources = [read("README.md"), read("../../README.md"), ...screens.map((s) => s.path)];
  for (const dir of ["scripts", "test"]) {
    for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      if (!/\.[cm]?[jt]sx?$/.test(file) || file === "fixture-screens.test.ts") continue;
      sources.push(read(join(dir, file)));
    }
  }
  const consumers = new Set<string>();
  for (const source of sources)
    for (const [, name] of source.matchAll(/\/dev\/screens\/([\w-]+)/g)) consumers.add(name);
  for (const [, name] of sources[0].matchAll(/`(split-token-[\w-]+)`/g)) consumers.add(name);
  const payment = sources[0].match(/token-pay-<state>` \(([^)]+)\)/)?.[1] ?? "";
  for (const [, state] of payment.matchAll(/`([\w-]+)`/g)) consumers.add(`token-pay-${state}`);
  const names = fixtureNames();
  for (const { path } of screens) {
    const name = path.match(/^\/dev\/screens\/([\w-]+)/)?.[1];
    if (name) expect(names.has(name), `Missing fixture for ${path}`).toBe(true);
  }
  const unused = [...names].filter((name) => !consumers.has(name) && !deferred.has(name));
  expect(
    unused.sort(),
    "Add a baseline, script, test or README reference to /dev/screens/<name> or delete the fixture and its data",
  ).toEqual([]);
});

it("baseline PNGs match the screen and viewport pairs exactly", () => {
  const expected = screens.flatMap(({ name }) => viewports.map((size) => `${name}-${size}.png`));
  expect(
    readdirSync("ui-baselines")
      .filter((file) => file.endsWith(".png"))
      .sort(),
  ).toEqual(expected.sort());
});
