import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { holdRunnerLock, openSplitDeps, startSplitRunner } from "@/server/packSplit/runtime";

it("retries a failed opening, sharing each start and keeping the runner's one lock", async () => {
  const dir = mkdtempSync(join(process.cwd(), ".split-runtime-"));
  const keyFile = join(dir, "server.json");
  const env = {
    NODE_ENV: "test",
    PACK_SPLIT_SERVER_KEY_FILE: keyFile,
    PACK_SPLIT_RECORDS_FILE: join(dir, "records.jsonl"),
    PACK_SPLIT_LOOKUP_TABLE: "11111111111111111111111111111111",
  } as const;
  const runner = Symbol.for("kasor.packSplitRunner");
  const slots = globalThis as unknown as { [key: symbol]: { lock: DatabaseSync } | undefined };
  vi.stubEnv("HOME", dir);
  vi.useFakeTimers();
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const sql = vi.spyOn(DatabaseSync.prototype, "exec");
  try {
    const { d, x } = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
    if (!d || !x) throw new Error("Missing Ed25519 key bytes");
    writeFileSync(keyFile, JSON.stringify([...Buffer.from(d, "base64url"), ...Buffer.from(x, "base64url")]));
    await startSplitRunner(env);
    const lock = slots[runner]?.lock;
    expect(lock).toBeDefined();

    renameSync(keyFile, `${keyFile}.away`);
    const failed = openSplitDeps(env);
    expect(openSplitDeps(env)).toBe(failed);
    await expect(failed).rejects.toThrow("ENOENT");

    renameSync(`${keyFile}.away`, keyFile);
    const retry = openSplitDeps(env);
    if (!retry) throw new Error("Split lane unavailable");
    expect(openSplitDeps(env)).toBe(retry);
    await expect(retry).resolves.toHaveProperty("server.address");
    expect(openSplitDeps(env)).toBe(retry);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(JSON.parse(errors.mock.calls[0][0]).reason).toContain("ENOENT");
    expect(slots[runner]?.lock).toBe(lock);
    expect(sql.mock.calls.filter(([statement]) => statement.includes("BEGIN EXCLUSIVE"))).toHaveLength(1);
    expect(holdRunnerLock((await retry).server.address)).toBeUndefined();
  } finally {
    slots[runner]?.lock.close();
    delete slots[runner];
    delete slots[Symbol.for("kasor.stockKeeper")];
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  }
});
