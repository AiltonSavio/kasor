type Candle = { at: number; close: number; volume: number };

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" ? (v as Raw) : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" || typeof v === "number" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
};

/** A pool's hourly candles, oldest first. */
export function parseCandles(body: unknown): Candle[] {
  const rows = list(obj(obj(obj(body)?.data)?.attributes)?.ohlcv_list);
  return rows
    .flatMap((row): Candle[] => {
      const r = list(row).map(num);
      const [at, , , , close, volume] = r;
      return at !== undefined && close !== undefined && volume !== undefined ? [{ at, close, volume }] : [];
    })
    .sort((a, b) => a.at - b.at);
}
