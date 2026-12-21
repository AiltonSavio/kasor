import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs, {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { type Address, address } from "@solana/kit";
import type { RoomRunnerDeps } from "./runner";

type Store = RoomRunnerDeps["store"];
type SlotRecord = Awaited<ReturnType<Store["read"]>>;
export function atomicJson(file: string, value: unknown) {
  const temp = `${file}.${randomUUID()}.tmp`;
  const data = JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2);
  const fd = openSync(temp, "wx", 0o600);
  try {
    writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, file);
  const parent = openSync(dirname(file), "r");
  try {
    fs.fsyncSync(parent);
  } finally {
    closeSync(parent);
  }
}
const owned = new Set<string>();
function locked(): never {
  throw Object.assign(new Error("Another process owns this room directory"), { name: "RoomStoreLocked" });
}
function live(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}
function takeLock(directory: string) {
  const path = join(realpathSync(directory), ".room.lock");
  if (owned.has(path)) return;
  const pid = String(process.pid);
  const create = () => writeFileSync(path, pid, { flag: "wx", mode: 0o600 });
  try {
    create();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    // Serialize stale-PID replacement so two contenders cannot unlink each other's new lock.
    const fd = openSync(directory, "r");
    try {
      const guard = spawnSync("flock", ["-n", "3"], {
        stdio: ["ignore", "ignore", "ignore", fd],
        timeout: 2000,
      });
      if (guard.error) throw guard.error;
      if (guard.status !== 0) locked();
      const previous = Number(readFileSync(path, "utf8"));
      if (!Number.isSafeInteger(previous) || previous <= 0 || live(previous)) locked();
      unlinkSync(path);
      try {
        create();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") locked();
        throw error;
      }
    } finally {
      closeSync(fd);
    }
  }
  owned.add(path);
  process.once("exit", () => {
    try {
      if (readFileSync(path, "utf8") === pid) unlinkSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  });
}
const queues = new Map<Address, Promise<void>>();
export function roomStore(directory: string): Store {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  takeLock(directory);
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
