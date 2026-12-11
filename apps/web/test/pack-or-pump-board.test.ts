import { describe, expect, it } from "vitest";
import { boardView, type PackOrPumpFile } from "@/server/packOrPump/board";
import { coinBoard, type Measured } from "@/server/packOrPump/rule";

const NOW = 1_796_400_000;
const SIDE = {
  code: "pokemon_25",
  name: "Pokémon Meadow",
  price: 25,
  bands: { lostOverHalf: 0.1, lostSome: 0.5, aboutEven: 0.35, doubled: 0.05 },
  typical: 0.8,
  average: 1.02,
  worst: 0.44,
  cards: 900,
};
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
    source: "sample",
    coin: coinBoard(coins(n), computedAtSec),
  },
  packs: { readAtSec: computedAtSec, sides: { pokemon_25: SIDE } },
});

describe("boardView: what the screen is told", () => {
  it("is loaded when the job measured within the last day and a bit", () => {
    expect(boardView(file(NOW - 25 * 3600), NOW)).toMatchObject({ state: "loaded", coin: { coins: 40 } });
  });

  it("is stale, with its date, when CoinGecko has not answered the job for over 26 hours (CoinGecko down, or the job)", () => {
    expect(boardView(file(NOW - 27 * 3600), NOW)).toMatchObject({
      state: "stale",
      computedAtSec: NOW - 27 * 3600,
    });
  });

  it("is unavailable with no file, a file it cannot read, or too few coins to read bands from", () => {
    expect(boardView(undefined, NOW)).toEqual({ state: "unavailable", packs: {} });
    expect(boardView({ board: "nonsense" }, NOW)).toEqual({ state: "unavailable", packs: {} });
  });

  it("still tells the pack side when there are too few coins", () => {
    expect(boardView(file(NOW, 29), NOW)).toEqual({
      state: "unavailable",
      packs: { pokemon_25: SIDE },
      packsReadAtSec: NOW,
    });
  });

  it("tells when the packs were read, so a pull's figure can carry its date", () => {
    expect(boardView(file(NOW - 3600), NOW)).toMatchObject({ state: "loaded", packsReadAtSec: NOW - 3600 });
  });
});
