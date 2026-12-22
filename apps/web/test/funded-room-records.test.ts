import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { address } from "@solana/kit";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openFundedRooms } from "@/server/rooms/records";

const room = address("2TUG2qvCxppzZREHeB2KTAUz86D7SbEERwC2zPN4J79e");
const other = address("eVf2r6u1BSkSAc8KhXGThqw71xTVVYjMFT7HhtJDdai");
let dir: string;
let clock: number;
const opened: (() => void)[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "funded-"));
  clock = 1_000_000;
});
afterEach(() => {
  for (const close of opened.splice(0)) close();
  rmSync(dir, { recursive: true, force: true });
});
function open(options: { leaseMs?: number; waitMs?: number } = {}) {
  const records = openFundedRooms({
    file: join(dir, "funded.sqlite"),
    network: "devnet",
    now: () => clock,
    leaseMs: 60_000,
    waitMs: 50,
    ...options,
  });
  let live = true;
  function close() {
    if (live) records.close();
    live = false;
  }
  opened.push(close);
  return { ...records, close };
}
const pack = { code: "eionepiece_25", price: 25_000_000n };
const later = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

it("keeps each Slot's record on its own, with exact amounts, across a restart", async () => {
  const first = open();
  await first.store.exclusive(room, async () => {
    await Promise.all([
      first.store.save(room, 0, { pack, requestedAt: 9_007_199_254_740_993n }),
      first.store.save(room, 1, { opening: true }),
    ]);
  });
  first.close();
  const again = open();
  expect(await again.store.read(room, 0)).toEqual({ pack, requestedAt: 9_007_199_254_740_993n });
  expect(await again.store.read(room, 1)).toEqual({ opening: true });
  expect(await again.store.read(other, 0)).toEqual({});
});
it("saves before it returns, even when the work then fails", async () => {
  const a = open();
  const b = open();
  await expect(
    a.store.exclusive(room, async () => {
      await a.store.save(room, 0, { pack });
      expect(await b.store.read(room, 0)).toEqual({ pack });
      throw new Error("Vault down");
    }),
  ).rejects.toThrow("Vault down");
  expect(await b.store.read(room, 0)).toEqual({ pack });
  await b.store.exclusive(room, async () => {});
});
it("lets one holder at a time work on a room, across separate openings of the file", async () => {
  const [a, b] = [open({ waitMs: 2000 }), open({ waitMs: 2000 })];
  const steps: string[] = [];
  const work = (name: string) => async () => {
    steps.push(`${name} in`);
    await later();
    steps.push(`${name} out`);
  };
  await Promise.all([
    a.store.exclusive(room, work("a")),
    b.store.exclusive(room, work("b")),
    a.store.exclusive(room, work("c")),
  ]);
  for (let i = 0; i < steps.length; i += 2) expect(steps[i + 1]).toBe(steps[i].replace("in", "out"));
  expect(steps).toHaveLength(6);
});
it("does not hold one room up for another", async () => {
  const [a, b] = [open(), open()];
  await a.store.exclusive(room, () => b.store.exclusive(other, async () => {}));
});
it("refuses a room someone else is working on instead of waiting for ever", async () => {
  const [a, b] = [open(), open()];
  await a.store.exclusive(room, async () => {
    await expect(b.store.exclusive(room, async () => {})).rejects.toMatchObject({ name: "RoomBusy" });
  });
});
it("a holder that lost its lease can no longer save or ask to go on", async () => {
  const [a, b] = [open(), open()];
  await a.store.exclusive(room, async () => {
    await a.store.save(room, 0, { pack });
    a.held(room);
    clock += 60_001;
    await b.store.exclusive(room, async () => {
      await b.store.save(room, 0, { pack, opening: true });
    });
    expect(() => a.held(room)).toThrow(expect.objectContaining({ name: "RoomLeaseLost" }));
    await expect(a.store.save(room, 0, { pack })).rejects.toMatchObject({ name: "RoomLeaseLost" });
  });
  expect(await b.store.read(room, 0)).toEqual({ pack, opening: true });
});
it("refuses a save by code that never took the room", async () => {
  await expect(open().store.save(room, 0, { pack })).rejects.toMatchObject({ name: "RoomLeaseLost" });
});
it("throws on an outage or a damaged row instead of answering that nothing was asked for", async () => {
  const a = open();
  await a.store.exclusive(room, () => a.store.save(room, 0, { pack }));
  const raw = new DatabaseSync(join(dir, "funded.sqlite"));
  raw.exec(`UPDATE slots SET record='{"pack":{"code":"x","price":"no"}}'`);
  raw.close();
  await expect(a.store.read(room, 0)).rejects.toThrow();
  a.close();
  await expect(a.store.read(room, 1)).rejects.toThrow();
});
it("refuses a file of the other network, even an empty one", () => {
  open().close();
  expect(() =>
    openFundedRooms({ file: join(dir, "funded.sqlite"), network: "mainnet", now: () => clock }),
  ).toThrow("holds devnet rows");
});
