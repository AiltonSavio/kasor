import { NETWORK } from "@/lib/config";
import { originServer } from "./host";
import { checkedInStock, checkedInStocks } from "./packSplit/packStock";
import { newerReading, type StockValues } from "./packSplit/pricing";

/** Each pack's latest stock reading, and where to say one no longer describes its pack. */
export type StockSource = {
  stock(code: string): StockValues | undefined;
  stale(code: string): void;
};

export const PACK_STOCK_PATH = "/api/internal/pack-stock";
const ORIGIN_WAIT_MS = 3_000;

const recorded: StockSource = { stock: (code) => checkedInStock(NETWORK, code), stale: () => undefined };

/** The stock keeper also names the packs it has read, recorded or not. */
type Keeper = StockSource & { codes(): string[] };

// The startup code that starts the keeper and the routes that read it are separate module copies in Next: the keeper
// lives on the process, not in this module.
const KEY = Symbol.for("kasor.stockKeeper");
const slot = globalThis as unknown as { [KEY]?: Keeper };

/** The server that reads stock itself (the Pack Split lane's stock keeper) serves its readings from here on. */
export function serveStockFrom(source: Keeper): void {
  slot[KEY] = source;
}

/** The keeper this server serves, if it reads stock itself. */
export const servedKeeper = (): Keeper | undefined => slot[KEY];

/** Every reading this server serves: the recorded ones, and newer ones it read itself. */
export function stockReadings(): Record<string, StockValues> {
  const keeper = slot[KEY];
  const source = keeper ?? recorded;
  const codes = new Set([...Object.keys(checkedInStocks(NETWORK)), ...(keeper?.codes() ?? [])]);
  return Object.fromEntries(
    [...codes].flatMap((code) => {
      const reading = source.stock(code);
      return reading ? [[code, reading] as const] : [];
    }),
  );
}

type Origin = { fetch(request: Request): Promise<Response> };

/**
 * Where the pack list reads its stock from. A server with a stock keeper reads its own; the Worker, which reads no
 * stock, asks the Node server behind it, and falls back to the recorded readings when that server does not answer.
 */
export async function stockSource(origin: Origin | undefined = originServer()): Promise<StockSource> {
  const keeper = slot[KEY];
  if (keeper) return keeper;
  if (!origin) return recorded;
  try {
    const answer = await origin.fetch(
      new Request(`http://origin${PACK_STOCK_PATH}`, { signal: AbortSignal.timeout(ORIGIN_WAIT_MS) }),
    );
    if (!answer.ok) return recorded;
    const read = (await answer.json()) as Record<string, StockValues>;
    return {
      stock: (code) => newerReading(read[code], recorded.stock(code)),
      stale: () => undefined,
    };
  } catch {
    return recorded;
  }
}
