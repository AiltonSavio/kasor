import { describe, expect, it } from "vitest";
import { boardView, type PackOrPumpFile } from "@/server/packOrPump/board";
import { coinBoard, type Measured } from "@/server/packOrPump/rule";

const NOW = 1_796_400_000;
const coins = (n: number): Measured[] =>
  Array.from({ length: n }, (_, i) => ({
    pool: `p${i}`,
    token: `t${i}`,
    dex: "pump-fun",
    origin: "launchpad",
    symbol: `C${i}`,
    name: `Coin ${i}`,
    launchSec: NOW - 80 * 3600,
    kind: "measured",
    ratio: i % 2,
    vanished: i % 2 === 0,
    staleHours: 0,
    launchVolumeUsd: 20_000,
    path: [1, i % 2],
  }));
const file = (computedAtSec: number, n = 40): PackOrPumpFile => ({
  board: {
    computedAtSec,
    plan: "analyst",
    coin: coinBoard(coins(n), computedAtSec),
    sources: { poll: 0, sample: n },
  },
  packs: { readAtSec: computedAtSec, sides: {} },
});

describe("boardView: what the screen is told", () => {
  it("is loaded when the job measured within the last day and a bit", () => {
    expect(boardView(file(NOW - 25 * 3600), NOW)).toMatchObject({ state: "loaded", coin: { coins: 40 } });
  });

  it("is stale, with its date, when the job has not measured for over 26 hours (CoinGecko down, or the job)", () => {
    expect(boardView(file(NOW - 27 * 3600), NOW)).toMatchObject({
      state: "stale",
      computedAtSec: NOW - 27 * 3600,
    });
  });

  it("is unavailable with no file, a file it cannot read, or too few coins to read bands from", () => {
    expect(boardView(undefined, NOW)).toEqual({ state: "unavailable" });
    expect(boardView({ board: "nonsense" }, NOW)).toEqual({ state: "unavailable" });
    expect(boardView(file(NOW, 29), NOW)).toEqual({ state: "unavailable" });
  });
});
