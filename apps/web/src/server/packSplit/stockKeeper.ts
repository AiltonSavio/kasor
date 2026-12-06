import type { Pack } from "@/lib/packs";
import { newerReading, type StockValues } from "./pricing";

/** A pack found stale is not read again sooner than this, whether the last reading held or not. */
export const REREAD_GAP_MS = 10 * 60_000;

export type StockKeeperDeps = {
  /** The reading recorded in the repository. */
  checkedIn: (code: string) => StockValues | undefined;
  /** The pack's whole stock, read now; a sentence when its listing disagrees with what it states. */
  read: (pack: Pack) => Promise<StockValues | string>;
  packs: () => Promise<Pack[]>;
  now: () => number;
  alert: (event: string, detail: Record<string, unknown>) => void;
  /** Where new readings outlive a restart. */
  kept?: { load: () => Record<string, StockValues>; save: (all: Record<string, StockValues>) => void };
};

/**
 * Each pack's latest stock reading. The recorded one serves until it stops describing the pack (Cards sell); the
 * server then reads the pack again itself, one pack at a time, and serves the new reading. A reading that cannot be
 * taken is an alert, once until a reading succeeds, and the pack's tier question stays shut.
 */
export function createStockKeeper(deps: StockKeeperDeps) {
  const read = new Map<string, StockValues>(Object.entries(deps.kept?.load() ?? {}));
  const asked = new Map<string, number>();
  const failing = new Set<string>();
  const failed = (code: string, why: string) => {
    if (!failing.has(code)) deps.alert("pack-stock-stale", { code, why });
    failing.add(code);
  };
  let queue: Promise<void> = Promise.resolve();

  const reread = async (code: string) => {
    try {
      const pack = (await deps.packs()).find((p) => p.code === code);
      const result = pack ? await deps.read(pack) : "not an offered pack";
      if (typeof result === "string") return failed(code, result);
      failing.delete(code);
      read.set(code, result);
    } catch (error) {
      return failed(code, String(error));
    }
    try {
      deps.kept?.save(Object.fromEntries(read));
    } catch (error) {
      deps.alert("pack-stock-not-kept", { code, why: String(error) });
    }
  };

  return {
    stock(code: string): StockValues | undefined {
      return newerReading(read.get(code), deps.checkedIn(code));
    },
    /** The reading served for this pack no longer describes it. */
    stale(code: string): void {
      const last = asked.get(code);
      if (last !== undefined && deps.now() - last < REREAD_GAP_MS) return;
      asked.set(code, deps.now());
      queue = queue.then(() => reread(code));
    },
    /** The packs this server has read itself. */
    codes: (): string[] => [...read.keys()],
    /** Settles once no reading is under way. */
    idle: (): Promise<void> => queue,
  };
}
