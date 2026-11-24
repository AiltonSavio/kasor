import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { address } from "@solana/kit";
import { afterEach, describe, expect, it } from "vitest";
import { fileSettleState, memorySettleState } from "../src/settle-state";

const CARD = address("4jSyN6uPxkWwEe42to8uinQ5Pj6R8ME2hyw4yq8rKM7h");
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-state-"));
  dirs.push(d);
  return d;
};

describe.each([
  ["the memory store", () => memorySettleState()],
  ["the file store", () => fileSettleState(dir())],
])("%s", (_name, make) => {
  it("keeps the signature and the last valid block height of a Settle that was sent, per Loan", async () => {
    const store = make();
    await store.put(CARD, 7n, { signature: "SIG7", lastValidBlockHeight: 123_456_789_012n });
    expect(await store.get(CARD, 7n)).toEqual({ signature: "SIG7", lastValidBlockHeight: 123_456_789_012n });
    expect(await store.get(CARD, 8n)).toBeNull();
  });

  it("forgets it", async () => {
    const store = make();
    await store.put(CARD, 7n, { signature: "SIG7", lastValidBlockHeight: 1n });
    await store.delete(CARD, 7n);
    expect(await store.get(CARD, 7n)).toBeNull();
    await expect(store.delete(CARD, 7n)).resolves.toBeUndefined();
  });
});

describe("the file store", () => {
  it("writes a private file and reads it back from a new store on the same directory, as after a restart", async () => {
    const d = dir();
    await fileSettleState(d).put(CARD, 7n, { signature: "SIG7", lastValidBlockHeight: 99n });
    const files = readdirSync(d);
    expect(files).toHaveLength(1);
    expect(statSync(join(d, files[0] ?? "")).mode & 0o077).toBe(0);
    expect(await fileSettleState(d).get(CARD, 7n)).toEqual({ signature: "SIG7", lastValidBlockHeight: 99n });
  });

  it("does not swallow a file it cannot parse", async () => {
    const d = dir();
    const store = fileSettleState(d);
    await store.put(CARD, 7n, { signature: "SIG7", lastValidBlockHeight: 99n });
    writeFileSync(join(d, readdirSync(d)[0] ?? ""), "{broken");
    await expect(store.get(CARD, 7n)).rejects.toThrow(/settle state/);
  });
});
