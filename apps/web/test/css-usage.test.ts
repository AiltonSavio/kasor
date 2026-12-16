import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, it } from "vitest";

const fromNext = createRequire(require.resolve("next/package.json"));
const postcss = fromNext("postcss") as {
  parse(css: string): { walkRules(visit: (rule: { selector: string }) => void): void };
};

// Keep the suffixes finite: token screens and the code highlighter both use tk-.
const templates = {
  "cd-": ["row", "tile", "large", "plenty", "close", "last", "ended"],
  "chart-": ["profit", "loss"],
  "chart-label-": ["liq"],
  "empty-pack-": ["left", "centre", "right"],
  "foot-": ["product", "learn", "network"],
  "shelf-left-": ["last"],
  "split-page-": ["running", "result"],
  "title-": ["medium", "small"],
  "tk-": ["keyword", "string", "call", "comment"],
  "tone-": ["profit", "loss", "amber", "neutral"],
};

it("every CSS class is named in source, a script or a test", () => {
  const names = new Set<string>();
  const prefixes = new Set<string>();
  const classes = new Set<string>();
  for (const dir of ["src", "scripts", "test", "worker", "bombadil"]) {
    for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      const path = join(dir, file);
      if (path === "test/css-usage.test.ts") continue;
      if (file.endsWith(".css")) {
        postcss.parse(readFileSync(path, "utf8")).walkRules(({ selector }) => {
          for (const match of selector.matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)) classes.add(match[1]);
        });
      } else if (/\.[cm]?[jt]sx?$/.test(file)) {
        const code = readFileSync(path, "utf8");
        for (const match of code.matchAll(/([\w-]+-)\$\{/g)) prefixes.add(match[1]);
        for (const name of code.match(/[\w-]+/g) ?? []) names.add(name);
      }
    }
  }
  for (const [prefix, suffixes] of Object.entries(templates)) {
    if (prefixes.has(prefix)) {
      for (const suffix of suffixes) names.add(prefix + suffix);
    }
  }
  expect([...classes].filter((name) => !names.has(name)).sort()).toEqual([]);
});
