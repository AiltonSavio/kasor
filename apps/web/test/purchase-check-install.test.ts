import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The server runs the purchase check from a release whose install is the web app's packages alone (the receiver's
// `--filter ./apps/web...`): the workspace packages it imports from source have no `node_modules` there, and
// `scripts/purchase-check/resolve.mjs` finds their imports from the web app. So every package that anything the check
// loads imports must be one the web app itself declares. A laptop and GitHub install everything and cannot see this.
const web = resolve(import.meta.dirname, "..");
const repo = resolve(web, "../..");
const manifest = (folder: string) => JSON.parse(readFileSync(resolve(folder, "package.json"), "utf8"));
const declared = new Set(
  Object.keys({ ...manifest(web).dependencies, ...manifest(web).devDependencies }).filter(
    (name) => !name.startsWith("@kasor/"),
  ),
);
const WORKSPACE: Record<string, string> = {
  "@kasor/sdk": resolve(repo, "packages/sdk"),
  "@kasor/service": resolve(repo, "apps/service"),
  "@kasor/checkout": resolve(repo, "packages/checkout"),
};

function file(path: string): string | undefined {
  for (const end of ["", ".ts", ".tsx", ".mjs", "/index.ts", "/index.tsx"]) {
    const candidate = path + end;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return undefined;
}

function workspaceFile(specifier: string): string | undefined {
  const name = specifier.split("/").slice(0, 2).join("/");
  const folder = WORKSPACE[name];
  if (!folder) return undefined;
  const sub = `.${specifier.slice(name.length)}`;
  const { main, exports } = manifest(folder);
  const target = exports ? exports[sub === "." ? "." : sub] : sub === "." ? main : undefined;
  return typeof target === "string" ? resolve(folder, target) : undefined;
}

/** Every value import a file makes: type-only imports load nothing. */
function imports(source: string): string[] {
  const found: string[] = [];
  const statement = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^"';]*?\sfrom\s+)?["']([^"']+)["']/g;
  for (const match of source.matchAll(statement)) if (!match[2]) found.push(match[4] as string);
  for (const match of source.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) found.push(match[1] as string);
  return found;
}

function loaded(entry: string) {
  const seen = new Set<string>();
  const packages = new Map<string, string>();
  const queue = [entry];
  while (queue.length) {
    const path = queue.pop() as string;
    if (seen.has(path)) continue;
    seen.add(path);
    if (!/\.(ts|tsx|mjs)$/.test(path)) continue;
    for (const specifier of imports(readFileSync(path, "utf8"))) {
      if (specifier.startsWith("node:")) continue;
      const next = specifier.startsWith(".")
        ? file(resolve(dirname(path), specifier))
        : specifier.startsWith("@/")
          ? file(resolve(web, "src", specifier.slice(2)))
          : workspaceFile(specifier);
      if (next) queue.push(next);
      else if (!specifier.startsWith(".") && !specifier.startsWith("@/")) {
        const name = specifier
          .split("/")
          .slice(0, specifier.startsWith("@") ? 2 : 1)
          .join("/");
        if (!packages.has(name)) packages.set(name, path.slice(repo.length + 1));
      }
    }
  }
  return { files: seen.size, packages };
}

describe("the purchase check on the server's install", () => {
  it("loads only packages the web app itself declares", () => {
    const { files, packages } = loaded(resolve(web, "scripts/purchase-check.ts"));
    expect(files).toBeGreaterThan(100);
    const missing = [...packages].filter(([name]) => !declared.has(name));
    expect(missing.map(([name, from]) => `${name} (imported by ${from})`)).toEqual([]);
  });
});
