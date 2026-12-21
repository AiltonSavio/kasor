import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { parse } = require("next/dist/compiled/babel/parser");
const { traverseFast } = require("next/dist/compiled/babel/types");

type Node = {
  type: string;
  value?: string;
  name?: string;
  source?: Node;
  callee?: Node;
  arguments?: Node[];
  quasis?: { value: { cooked: string } }[];
};

type Dependency = string | { directory: string };

function importsOf(file: string, code = readFileSync(file, "utf8")) {
  const names: Dependency[] = [];
  const ast = parse(code, {
    sourceFilename: file,
    attachComment: false,
    sourceType: "unambiguous",
    plugins: file.endsWith("x") ? ["typescript", "jsx"] : ["typescript"],
  });
  traverseFast(ast, (node: Node) => {
    const dynamic = node.callee?.type === "Import" || node.type === "ImportExpression";
    const commonJS = node.type === "CallExpression" && node.callee?.name === "require";
    const source = node.source ?? (dynamic || commonJS ? node.arguments?.[0] : undefined);
    if (source?.type === "StringLiteral" && source.value) names.push(source.value);
    if (source?.type === "TemplateLiteral" && source.quasis?.length) {
      const prefix = source.quasis[0].value.cooked;
      if (source.quasis.length === 1) names.push(prefix);
      else if (dynamic && prefix.includes("/")) {
        names.push({ directory: prefix.slice(0, prefix.lastIndexOf("/") + 1) });
      }
    }
  });
  return names;
}

const KEPT: Record<string, string> = {
  "src/lib/loanModel/fixtures.ts": "in-memory ports and clock for Loan model tests",
  "src/server/referrals/totals.ts": "operator report in scripts/referrals-report.ts",
  "src/server/operator/analytics.ts": "operator board in scripts/operator-board.ts",
  "src/server/operator/payoutTx.ts": "operator board in scripts/operator-board.ts",
  "src/server/operator/plan.ts": "operator board in scripts/operator-board.ts",
  "src/server/operator/reconcile.ts": "monthly fee reconciliation in scripts/fee-reconcile.ts",
  "src/server/operator/payoutFate.ts": "operator board in scripts/operator-board.ts",
  "src/server/operator/verify.ts": "operator board in scripts/operator-board.ts",
  "src/server/rooms/gate.ts":
    "funded Mystery Pack Rooms are closed until the pilot gates pass; the room route reads it when they open",
  "src/server/rooms/runner.ts":
    "funded Mystery Pack Rooms are closed until the pilot gates pass; used by scripts/room-devnet.ts",
  "src/server/rooms/chain.ts":
    "funded Mystery Pack Rooms are closed until the pilot gates pass; used by scripts/room-devnet.ts",
  "src/server/rooms/store.ts":
    "funded Mystery Pack Rooms are closed until the pilot gates pass; used by scripts/room-devnet.ts",
  "src/server/rooms/vault.ts":
    "funded Mystery Pack Rooms are closed until the pilot gates pass; used by scripts/room-devnet.ts",
};

const extensions = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];
const dev = "src/app/dev/";
const route =
  /^src\/app\/(?:.*\/)?(?:page|layout|route|loading|error|global-error|not-found|template|default|robots|sitemap|manifest|icon|apple-icon|opengraph-image|twitter-image)\.[jt]sx?$/;

function resolve(files: Set<string>, from: string, dependency: Dependency): string[] {
  const name = typeof dependency === "string" ? dependency : dependency.directory;
  if (!name.startsWith("@/") && !name.startsWith(".")) return [];
  const path = join(name.startsWith("@/") ? "src" : dirname(from), name.replace(/^@\//, ""));
  if (typeof dependency !== "string") {
    const directory = join(path, ".");
    return [...files].filter((file) => dirname(file) === directory);
  }
  if (files.has(path)) return [path];
  const base = path.replace(/\.jsx?$/, "");
  for (const ext of extensions) {
    if (files.has(base + ext)) return [base + ext];
  }
  for (const ext of extensions) {
    const index = join(base, `index${ext}`);
    if (files.has(index)) return [index];
  }
  return [];
}

it("follows local modules, including re-exports and lazy screens, without treating text or assets as code", () => {
  const from = "src/app/page.tsx";
  const files = new Set(["src/lib/data/index.ts", "src/app/info.ts", "src/components/Card.tsx"]);
  const names = importsOf(
    from,
    [
      'import { read } from "@/lib/data";',
      'export * from "./info.js";',
      'const Card = lazy(() => import("../components/Card"));',
      'import "./globals.css";',
      'import icon from "./icon.svg";',
      '// import "./ignored";',
      "const sample = \"import('./ignored')\";",
    ].join("\n"),
  );
  expect(names.flatMap((name) => resolve(files, from, name))).toEqual([...files]);
  expect(names).not.toContain("./ignored");
});

it("finds relative CommonJS dependencies", () => {
  const from = "worker/index.ts";
  const files = new Set(["worker/helper.cjs"]);
  const names = importsOf(from, 'require("./helper"); require("external");');
  expect(names.flatMap((name) => resolve(files, from, name))).toEqual([...files]);
});

it("finds every module in the directory of an interpolated import", () => {
  const from = "src/app/page.tsx";
  const files = new Set(["src/app/cards/A.ts", "src/app/cards/B.tsx", "src/app/other.ts"]);
  const names = importsOf(from, `import(\`./cards/\${name}\`);`);
  expect(names.flatMap((name) => resolve(files, from, name))).toEqual([
    "src/app/cards/A.ts",
    "src/app/cards/B.tsx",
  ]);
});

it.each([
  "loading",
  "error",
  "global-error",
  "not-found",
  "template",
  "default",
  "robots",
  "sitemap",
  "manifest",
  "icon",
  "apple-icon",
  "opengraph-image",
  "twitter-image",
])("includes Next's %s convention as a live entry", (name) => {
  expect(route.test(`src/app/${name}.tsx`)).toBe(true);
});

// It parses every source file: about 9 s alone, past the 20 s default while the merge check runs two suites at once.
it("every source file is reachable from a live entry or kept for a named reason", { timeout: 60_000 }, () => {
  const files = new Set(["public/sw.js"]);
  for (const root of ["src", "worker"]) {
    for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".d.ts") && extensions.some((ext) => file.endsWith(ext)))
        files.add(join(root, file));
    }
  }

  const live = new Set(["worker/index.ts", "src/instrumentation.ts", "public/sw.js"]);
  for (const file of files) {
    if (!file.startsWith(dev) && route.test(file)) live.add(file);
  }
  for (const file of live) {
    for (const fileName of importsOf(file)) {
      for (const target of resolve(files, file, fileName)) {
        if (!target.startsWith(dev)) live.add(target);
      }
    }
  }

  const unreachable = [...files].filter((file) => !live.has(file) && !file.startsWith(dev));
  expect(
    unreachable.filter((file) => !KEPT[file]?.trim()).sort(),
    "Delete each unreachable file, move it under src/app/dev, or add it to KEPT with a reason",
  ).toEqual([]);
  expect(
    Object.keys(KEPT).filter((file) => !unreachable.includes(file)),
    "Drop stale KEPT entries",
  ).toEqual([]);
});
