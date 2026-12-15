import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { cashtag } from "@/lib/tokenTicker";

it("writes a ticker with one dollar sign, whether or not its symbol brings its own", () => {
  expect(cashtag("BONK")).toBe("$BONK");
  expect(cashtag("$WIF")).toBe("$WIF");
  expect(cashtag("$$WIF")).toBe("$WIF");
  expect(cashtag("  $wif ")).toBe("$wif");
});

const root = new URL("../src/", import.meta.url).pathname;
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });

it("no screen puts the dollar sign before a symbol by hand", () => {
  const byHand: string[] = [];
  for (const file of files(root).filter((f) => !f.endsWith("lib/tokenTicker.ts"))) {
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        for (const m of line.matchAll(/\$\{[^}]*symbol[^}]*\}/gi)) {
          const before = line.slice(0, m.index);
          // Inside a template this is a plain value unless a "$" stands right before it; outside one, the "$" is text.
          const inTemplate = (before.match(/`/g)?.length ?? 0) % 2 === 1;
          if (!inTemplate || before.endsWith("$")) byHand.push(`${file.slice(root.length)}:${i + 1}`);
        }
      });
  }
  expect(byHand, "Write a ticker with cashtag(symbol) from lib/tokenTicker.ts").toEqual([]);
});
