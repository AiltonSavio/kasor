import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getAddressDecoder } from "@solana/kit";
import { expect, it, vi } from "vitest";
import { holdRunnerLock, startSplitRunner } from "@/server/packSplit/runtime";

function writeKey(file: string) {
  const { d, x } = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
  if (!d || !x) throw new Error("Missing Ed25519 key bytes");
  const publicKey = Buffer.from(x, "base64url");
  writeFileSync(file, JSON.stringify([...Buffer.from(d, "base64url"), ...publicKey]));
  return getAddressDecoder().decode(publicKey);
}

it.each(["disappears", "changes"])(
  "refuses startup and releases the lock if the key file %s during acquisition",
  async (change) => {
    const dir = mkdtempSync(join(process.cwd(), ".split-lock-"));
    const file = join(dir, "server.json");
    const original = writeKey(file);
    const runner = Symbol.for("kasor.packSplitRunner");
    const slots = globalThis as unknown as { [key: symbol]: { lock: DatabaseSync } | undefined };
    vi.stubEnv("HOME", dir);
    vi.useFakeTimers();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const exec = DatabaseSync.prototype.exec;
    vi.spyOn(DatabaseSync.prototype, "exec").mockImplementationOnce(function (
      this: DatabaseSync,
      sql: string,
    ) {
      exec.call(this, sql);
      if (sql.includes("BEGIN EXCLUSIVE")) {
        if (change === "disappears") renameSync(file, `${file}.away`);
        else writeKey(file);
      }
    });
    try {
      await startSplitRunner({
        NODE_ENV: "test",
        PACK_SPLIT_SERVER_KEY_FILE: file,
        PACK_SPLIT_RECORDS_FILE: join(dir, "records.jsonl"),
        PACK_SPLIT_LOOKUP_TABLE: "11111111111111111111111111111111",
      });
      expect(slots[runner] === undefined).toBe(true);
      expect(JSON.parse(errors.mock.calls[0][0]).reason).toContain(
        change === "disappears" ? "ENOENT" : "server key changed",
      );
      const lock = holdRunnerLock(original);
      expect(lock).toBeDefined();
      lock?.close();
    } finally {
      slots[runner]?.lock.close();
      delete slots[runner];
      delete slots[Symbol.for("kasor.stockKeeper")];
      vi.restoreAllMocks();
      vi.useRealTimers();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
