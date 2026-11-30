// The web app's tsconfig is incremental (Next writes that into it on every start), so `tsc --noEmit` reads and writes
// tsconfig.tsbuildinfo and believes it. On 2026-11-29, in one worktree, `tsc --noEmit` printed nothing after a module had
// lost two exports, until that file was deleted; then about 15 errors appeared. The miss could not be reproduced (see the
// commit that added this file for what was tried), so the cause is unknown. What is certain is that a check which reads no
// cache cannot be misled by one, and it takes the same three seconds: every script that type-checks the app turns it off.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

// On a project of one file with an incremental tsconfig, as the app's is: the app's own type-check commands neither
// write a cache nor touch one that is there, and still find the error.
describe("the app's type-check commands leave tsc's cache alone", () => {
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

  it("no cache is written, one that is there is not rewritten, and a type error is reported", () => {
    project = mkdtempSync(join(tmpdir(), "type-check-cache-"));
    writeFileSync(
      join(project, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { strict: true, noEmit: true, incremental: true },
        include: ["*.ts"],
      }),
    );
    const cache = join(project, "tsconfig.tsbuildinfo");
    const commands = typeChecks("../package.json");
    expect(commands.length).toBeGreaterThan(0);

    writeFileSync(join(project, "price.ts"), "export const price: number = 25;\n");
    for (const { name, command } of commands) {
      expect(check(command), `the type check in "${name}", on a correct file`).toEqual({
        exit: 0,
        output: "",
      });
      expect(existsSync(cache), `"${name}" wrote a cache`).toBe(false);
    }

    writeFileSync(cache, "left by an earlier run");
    writeFileSync(join(project, "price.ts"), 'export const price: number = "twenty-five";\n');
    for (const { name, command } of commands) {
      const found = check(command);
      expect(found.exit, `the type check in "${name}", on a wrong file`).not.toBe(0);
      expect(found.output).toContain("price.ts");
      expect(found.output).toContain("TS2322");
      expect(readFileSync(cache, "utf8")).toBe("left by an earlier run");
    }
  }, 60_000);
});
