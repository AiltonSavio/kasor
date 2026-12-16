import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
/** Server code that may name the vault's API base itself. */
const ALLOWED = new Map([
  ["src/server/vaultApi.ts", "the one client: it adds the partner key"],
  [
    "src/server/attestor.ts",
    "the Attestor's buyback quote for a Draw, through @kasor/service; it creates no Pack",
  ],
]);

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* sources(path);
    else if (/\.tsx?$/.test(name)) yield path;
  }
}

describe("every server request to the vault", () => {
  it("goes through vaultApi, so the partner key cannot be left off", () => {
    const offenders: string[] = [];
    for (const dir of ["src/server", "src/app", "worker"]) {
      for (const file of sources(join(ROOT, dir))) {
        const name = relative(ROOT, file);
        if (ALLOWED.has(name)) continue;
        const text = readFileSync(file, "utf8");
        if (/\bCC_API\b|\.ccApi\b|\bccApi:/.test(text)) offenders.push(name);
      }
    }
    expect(offenders, "reach the vault with vaultApi() from src/server/vaultApi.ts").toEqual([]);
  });
});
