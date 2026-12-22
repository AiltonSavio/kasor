import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { parse } = require("next/dist/compiled/babel/parser");
const { traverseFast } = require("next/dist/compiled/babel/types");

const OUTSIDE_CALLERS: Record<string, string> = {
  "/api/internal/checkout-rips": "scripts/checkout-fees.ts",
  "/api/internal/checkout-payouts": "scripts/operator-board.ts",
  "/api/internal/operator": "scripts/operator-board.ts",
  "/api/internal/rooms": "scripts/rooms-report.ts",
};

type Literal = {
  type: string;
  value?: string;
  quasis?: { value: { cooked: string } }[];
};

function apiPaths(file: string, code = readFileSync(file, "utf8")) {
  const paths = new Set<string>();
  if (!code.includes("/api")) return paths;
  const ast = parse(code, {
    sourceFilename: file,
    attachComment: false,
    sourceType: "unambiguous",
    plugins: file.endsWith("x") ? ["typescript", "jsx"] : ["typescript"],
  });
  traverseFast(ast, (node: Literal) => {
    const value =
      node.type === "TemplateLiteral"
        ? node.quasis?.map((part) => part.value.cooked).join("[]")
        : node.type === "StringLiteral"
          ? node.value
          : undefined;
    // The Worker also compares incoming paths when choosing a response.
    if (file === "worker/index.ts" && !value?.startsWith("https://kasor.internal/")) return;
    const path = value?.replace(/^(?:\[\]|https?:\/\/(?:kasor\.internal|origin))/, "").split(/[?#]/)[0];
    if (path === "/api" || path?.startsWith("/api/")) paths.add(path.replace(/\/$/, ""));
  });
  return paths;
}

function namesRoute(route: string, paths: Set<string>) {
  const pattern = route.replace(/\[[^/\]]+\]/g, "[]");
  if (/\/\[\.\.\.[^/]+\]$/.test(route)) {
    const prefix = pattern.slice(0, -"[]".length);
    return [...paths].some((path) => path.startsWith(prefix));
  }
  return paths.has(pattern);
}

it("distinguishes a dynamic route from its static siblings, children and comments", () => {
  const paths = apiPaths(
    "client.ts",
    [
      '// fetch("/api/tokens/find")',
      `fetch(\`/api/tokens/\${mint}/packs?limit=1\`)`,
      'fetch("/api/tokens/verdicts")',
    ].join("\n"),
  );
  expect(namesRoute("/api/tokens/[mint]/packs", paths)).toBe(true);
  expect(namesRoute("/api/tokens/[mint]", paths)).toBe(false);
  expect(namesRoute("/api/tokens/find", paths)).toBe(false);
});

it("the operator script names the route it uses", () => {
  for (const [route, caller] of Object.entries(OUTSIDE_CALLERS)) {
    if (caller.startsWith("scripts/")) expect(apiPaths(caller)).toContain(route);
  }
});

it("every API route has a caller", () => {
  const paths = apiPaths("worker/index.ts");
  for (const root of ["src", "../../packages/checkout/src"]) {
    for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (file.startsWith("app/dev/") || /(^|\/)(__tests__|tests?)\/|\.(test|spec|d)\./.test(file)) continue;
      if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
      for (const path of apiPaths(join(root, file))) {
        if (file !== `app${path}/route.ts`) paths.add(path);
      }
    }
  }
  const routes = readdirSync("src/app/api", { recursive: true, encoding: "utf8" })
    .filter((file) => file === "route.ts" || file.endsWith("/route.ts"))
    .map((file) => `/api/${file}`.slice(0, -"/route.ts".length));
  const missing = routes.filter((route) => !namesRoute(route, paths));
  expect(
    missing.filter((route) => !OUTSIDE_CALLERS[route]?.trim()).sort(),
    "Delete unused routes or name the caller in OUTSIDE_CALLERS",
  ).toEqual([]);
  expect(Object.keys(OUTSIDE_CALLERS).filter((route) => !missing.includes(route))).toEqual([]);
});
