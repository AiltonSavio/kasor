import { describe, expect, it } from "vitest";
import { type Candle, coinBoard, type Launch, type Measured, measureCoin } from "@/server/packOrPump/rule";

const H = 3600;
const LAUNCH_HOUR = 1_796_000_400; // a whole hour
const launch = (over: Partial<Launch> = {}): Launch => ({
  pool: "pool",
  token: "token",
  dex: "pump-fun",
  origin: "launchpad",
  symbol: "ANA",
  name: "Ana coin",
  launchSec: LAUNCH_HOUR + 600,
  ...over,
});
const candle = (hour: number, close: number, volume = 50_000): Candle => ({
  at: LAUNCH_HOUR + hour * H,
  close,
  volume,
});
const alive = { reserveUsd: 40_000 };

describe("measureCoin: $25 bought at the close of the launch hour, sold 72 hours later", () => {
  it("prices the exit at the close of the hour that ends 73 hours after the launch hour began", () => {
    const m = measureCoin(
      launch(),
      [candle(0, 2), candle(10, 3), candle(72, 1), candle(73, 9)],
      undefined,
      alive,
    );
    expect(m.kind).toBe("measured");
    if (m.kind !== "measured") return;
    expect(m.ratio).toBe(0.5);
    expect(m.vanished).toBe(false);
    expect(m.staleHours).toBe(0);
    expect(m.launchVolumeUsd).toBe(50_000);
  });

  it("leaves out a coin with no trade in its launch hour, and one that traded under $10,000 in it", () => {
    expect(measureCoin(launch(), [candle(1, 2), candle(72, 2)], undefined, alive)).toMatchObject({
      kind: "left out",
      reason: "no trade in its launch hour",
    });
    expect(measureCoin(launch(), [candle(0, 2, 9_999), candle(72, 2)], undefined, alive)).toMatchObject({
      kind: "left out",
      reason: "under the floor",
    });
  });

  it("leaves out a new pool of an older coin: the pool it trades in now traded before this one opened", () => {
    const top = [candle(-3, 5), candle(40, 6)];
    expect(measureCoin(launch(), [candle(0, 2), candle(5, 3)], top, alive)).toMatchObject({
      kind: "left out",
      reason: "an older coin",
    });
  });

  it("counts a coin whose token has under $1,000 of liquidity left as a total loss, whatever its pool's price says", () => {
    const m = measureCoin(launch(), [candle(0, 2), candle(72, 200)], undefined, { reserveUsd: 999 });
    expect(m).toMatchObject({ kind: "measured", ratio: 0, vanished: true });
  });

  it("prices a coin that moved to another pool from that pool, and says how long before the exit it last traded", () => {
    const top = [candle(30, 8), candle(60, 6)];
    const m = measureCoin(launch(), [candle(0, 2), candle(20, 4)], top, alive);
    expect(m).toMatchObject({ kind: "measured", ratio: 3, staleHours: 12 });
  });

  it("draws the hold hour by hour as a share of the entry, the last hour at nothing for a vanished coin", () => {
    const m = measureCoin(launch(), [candle(0, 2), candle(2, 4), candle(72, 1)], undefined, alive);
    if (m.kind !== "measured") throw new Error("not measured");
    expect(m.path).toHaveLength(73);
    expect(m.path.slice(0, 4)).toEqual([1, 1, 2, 2]);
    expect(m.path[72]).toBe(0.5);
    const gone = measureCoin(launch(), [candle(0, 2), candle(2, 4)], undefined, { reserveUsd: 0 });
    if (gone.kind !== "measured") throw new Error("not measured");
    expect(gone.path[71]).toBe(2);
    expect(gone.path[72]).toBe(0);
  });
});

const measured = (ratio: number, over: Partial<Measured> = {}): Measured => ({
  ...launch({ pool: `p${ratio}-${Math.random()}` }),
  kind: "measured",
  ratio,
  vanished: ratio === 0,
  staleHours: 0,
  launchVolumeUsd: 20_000,
  path: [1, ratio],
  ...over,
});

describe("coinBoard: the coins launched in the last week, in four bands", () => {
  const NOW = LAUNCH_HOUR + 80 * H;

  it("shares the coins out into the four bands, with the middle result and the worst", () => {
    // Worked by hand: 0, 0, 0.4 lost over half; 0.5, 0.89 lost 10 to 50%; 0.9, 1.5, 1.99 about even or up; 2, 40 doubled.
    const coins = [0, 0, 0.4, 0.5, 0.89, 0.9, 1.5, 1.99, 2, 40].map((r) => measured(r));
    const board = coinBoard(coins, NOW);
    expect(board.coins).toBe(10);
    expect(board.bands).toEqual({ lostOverHalf: 0.3, lostSome: 0.2, aboutEven: 0.3, doubled: 0.2 });
    expect(board.typical).toBe(0.895);
    expect(board.worst).toBe(0);
    expect(board.vanished).toBe(0.2);
  });

  it("leaves out coins launched more than a week before the newest exit it could have", () => {
    const old = measured(5, { launchSec: NOW - 73 * H - 7 * 24 * H - 1 });
    const board = coinBoard([old, measured(1)], NOW);
    expect(board.coins).toBe(1);
  });

  it("says how coins from a launchpad and coins opened straight on a DEX did, each on its own", () => {
    const coins = [
      measured(0, { origin: "dex" }),
      measured(0, { origin: "dex" }),
      measured(1, { origin: "dex" }),
      measured(0.8),
      measured(0.9),
    ];
    expect(coinBoard(coins, NOW).origins).toEqual({
      launchpad: { coins: 2, typical: 0.85 },
      dex: { coins: 3, typical: 0 },
    });
  });

  it("shows up to three real coins a band, the most traded at launch first, never one priced past 1,000x", () => {
    const coins = [
      measured(3, { symbol: "A", launchVolumeUsd: 10_000 }),
      measured(4, { symbol: "B", launchVolumeUsd: 90_000 }),
      measured(5_000, { symbol: "BROKEN", launchVolumeUsd: 900_000 }),
      measured(2.2, { symbol: "SPIKED", launchVolumeUsd: 800_000, path: [1, 4_000, 2.2] }),
      measured(2, { symbol: "C", launchVolumeUsd: 50_000 }),
      measured(2.5, { symbol: "D", launchVolumeUsd: 40_000 }),
    ];
    const shown = coinBoard(coins, NOW).examples.doubled.map((e) => e.symbol);
    expect(shown).toEqual(["B", "C", "D"]);
  });

  it("shows each symbol once, and no coin that had stopped trading a day before the exit", () => {
    const coins = [
      measured(1, { symbol: "A", launchVolumeUsd: 90_000, staleHours: 30 }),
      measured(1.2, { symbol: "B", launchVolumeUsd: 80_000 }),
      measured(1.3, { symbol: "B", launchVolumeUsd: 70_000 }),
      measured(0.95, { symbol: "C", launchVolumeUsd: 60_000 }),
    ];
    const shown = coinBoard(coins, NOW).examples.aboutEven.map((e) => `${e.symbol} ${e.ratio}`);
    expect(shown).toEqual(["B 1.2", "C 0.95"]);
  });

  it("counts the even coins that stopped trading a day or more before the exit", () => {
    const coins = [measured(1, { staleHours: 30 }), measured(1, { staleHours: 2 }), measured(0)];
    expect(coinBoard(coins, NOW).stopped).toBeCloseTo(1 / 3);
  });
});
