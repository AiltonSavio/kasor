import { spawnSync } from "node:child_process";
import { expect } from "vitest";

/** A separate SQLite writer must be refused even without going through the store. */
export function expectWriterLocked(file: string) {
  const script = `
    const { DatabaseSync } = require("node:sqlite");
    const { writeSync } = require("node:fs");
    const db = new DatabaseSync(process.argv[1]);
    try {
      db.exec("BEGIN IMMEDIATE");
      writeSync(1, "opened");
    } catch (error) {
      writeSync(1, "refused:" + error.message);
    }
  `;
  const child = spawnSync(process.execPath, ["-e", script, file], { encoding: "utf8" });
  expect(child.status, child.stderr).toBe(0);
  expect(child.stdout, child.stderr).toBe("refused:database is locked");
}
