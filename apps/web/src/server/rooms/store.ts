import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Address, address } from "@solana/kit";
import type { RoomRunnerDeps } from "./runner";

type Store = RoomRunnerDeps["store"];
type SlotRecord = Awaited<ReturnType<Store["read"]>>;
export function atomicJson(file: string, value: unknown) {
  const temp = `${file}.${randomUUID()}.tmp`;
  const data = JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2);
  writeFileSync(temp, data, { mode: 0o600, flag: "wx" });
  renameSync(temp, file);
}
const queues = new Map<Address, Promise<void>>();
export function roomStore(directory: string): Store {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = (room: Address) => join(directory, `${address(room)}.json`);
  function load(room: Address): [SlotRecord, SlotRecord] {
    try {
      return JSON.parse(readFileSync(file(room), "utf8"), (k, v) =>
        k === "price" || k === "requestedAt" ? BigInt(v) : v,
      );
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [{}, {}];
      throw e;
    }
  }
  return {
    async exclusive(room, run) {
      const previous = queues.get(room);
      let unlock!: () => void;
      const pending = new Promise<void>((resolve) => {
        unlock = resolve;
      });
      queues.set(room, pending);
      await previous;
      try {
        return await run();
      } finally {
        unlock();
        if (queues.get(room) === pending) queues.delete(room);
      }
    },
    async read(room, i) {
      return load(room)[i];
    },
    async save(room, i, record) {
      // Both Slots advance concurrently. Keep the read, change and rename in one turn.
      const slots = load(room);
      slots[i] = record;
      atomicJson(file(room), slots);
    },
  };
}
