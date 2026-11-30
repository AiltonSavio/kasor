// The web app's tsconfig is incremental (Next writes that into it on every start), so `tsc --noEmit` reads and writes
// tsconfig.tsbuildinfo. On 2026-11-29 a stale one let `pnpm verify` pass with real type errors until the file was deleted.
// Every script that type-checks the app turns the cache off; without it the check takes the same three seconds.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const scripts = (pkg: string) => JSON.parse(read(pkg)).scripts as Record<string, string>;
/** Each `tsc …` command inside the scripts, up to the next `&&`. */
const typeChecks = (pkg: string) =>
  Object.entries(scripts(pkg)).flatMap(([name, script]) =>
    script
      .split("&&")
      .map((part) => part.trim())
      .filter((part) => /^tsc\b/.test(part))
      .map((command) => ({ name, command })),
  );

describe("the type check never trusts a cache from an earlier run", () => {
  it("the web app's lint and verify both type-check, with the cache off", () => {
    const checks = typeChecks("../package.json");
    expect(checks.map((c) => c.name).sort()).toEqual(["lint", "verify"]);
    for (const { command } of checks) expect(command).toBe("tsc --noEmit --incremental false");
  });

  it("the service and the SDK keep no cache to go stale: their tsconfig is not incremental", () => {
    for (const config of ["../../service/tsconfig.json", "../../../packages/sdk/tsconfig.json"]) {
      const options = JSON.parse(read(config)).compilerOptions as Record<string, unknown>;
      expect(options.incremental ?? false).toBe(false);
      expect(options.composite ?? false).toBe(false);
      expect(options.tsBuildInfoFile).toBeUndefined();
    }
  });
});

// The hazard itself, on a project of one file: tsc believes a cache that records the files as they are and no error for
// them, and reports nothing. How a run left the web app such a cache on 2026-11-29 was not found (62 commits replayed in
// order and shuffled, and 16 planted errors, never produced one), so here the cache is made wrong by hand.
describe("a cache that wrongly records the files as clean", () => {
  const app = fileURLToPath(new URL("..", import.meta.url));
  let project: string;
  afterEach(() => rmSync(project, { recursive: true, force: true }));

  /** Runs a `tsc …` command of the app on the small project; its exit code and what it printed. */
  const check = (command: string) => {
    const [, ...args] = command.split(" ");
    const run = spawnSync(join(app, "node_modules/.bin/tsc"), [...args, "-p", project], {
      cwd: app,
      encoding: "utf8",
    });
    return { exit: run.status, output: run.stdout + run.stderr };
  };

  it("fools a cached check, and not the check verify and lint run", () => {
    project = mkdtempSync(join(tmpdir(), "type-check-cache-"));
    writeFileSync(
      join(project, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { strict: true, noEmit: true, incremental: true },
        include: ["*.ts"],
      }),
    );
    writeFileSync(join(project, "price.ts"), 'export const price: number = "twenty-five";\n');

    // a cached run sees the error and writes it into its cache
    expect(check("tsc --noEmit").exit).not.toBe(0);
    const cache = join(project, "tsconfig.tsbuildinfo");
    const recorded = JSON.parse(readFileSync(cache, "utf8")) as Record<string, unknown>;
    expect(recorded.semanticDiagnosticsPerFile).toBeDefined();

    // the cache now says: these very files, no error
    delete recorded.semanticDiagnosticsPerFile;
    writeFileSync(cache, JSON.stringify(recorded));
    const cached = check("tsc --noEmit");
    expect(
      cached,
      "tsc no longer trusts such a cache: this test and the flag may have had their day",
    ).toEqual({
      exit: 0,
      output: "",
    });

    // the app's own command, read from its scripts
    for (const { name, command } of typeChecks("../package.json")) {
      const real = check(command);
      expect(real.exit, `the type check in "${name}"`).not.toBe(0);
      expect(real.output).toContain("price.ts");
      expect(real.output).toContain("TS2322");
    }
  }, 60_000);
});
