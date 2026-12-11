import { type CoinChoice, PackOrPumpScreen } from "@/components/PackOrPumpScreen";
import type { BoardView, ChipCoin, CoinRangeView } from "@/lib/packOrPump";
import { categoryOf, type Pack, packName } from "@/lib/packs";
// A real round of the job on 2026-12-10: coins measured from CoinGecko, packs read from Collector Crypt (read again on
// 2026-12-11 for their top pull), frozen for the screens.
import recorded from "./pack-or-pump-board.json";
// CoinGecko's answers of 2026-12-11 (`test/fixtures/coingecko/coin-range`) through the real coin routes.
import coins from "./pack-or-pump-coins.json";

const stored = recorded as unknown as Exclude<BoardView, { state: "unavailable" }>;
const trending = coins.trending as unknown as ChipCoin[];
const RANGES: Record<string, { coin: string; range: CoinRangeView }> = {
  "pack-or-pump-coin": {
    coin: "NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump",
    range: coins.ranges.coin as CoinRangeView,
  },
  "pack-or-pump-young": {
    coin: "GM8EysYT8NRSsoULdeYShbRsUdhoUoiB9EN4eW3YETCH",
    range: coins.ranges.young as CoinRangeView,
  },
  "pack-or-pump-too-new": {
    coin: "7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump",
    range: coins.ranges.tooNew as CoinRangeView,
  },
  "pack-or-pump-not-found": {
    coin: "6Mv4hEyudmHQNSsPwAsgKd2amDwumto6GMjE1iWpgQX8",
    range: coins.ranges.notFound as CoinRangeView,
  },
};

const packOf = (code: string, price: number): Pack => {
  const category = categoryOf(code);
  return {
    code,
    name: packName({ code, category, price }),
    category,
    price,
    buybackPct: 85,
    isPublic: true,
    tiers: [],
  };
};
const PACKS = [packOf("pokemon_25", 25), packOf("pokemon_50", 50), packOf("eipokemon_100", 100)];

export const PACK_OR_PUMP_FIXTURES = [
  "pack-or-pump",
  "pack-or-pump-down",
  "pack-or-pump-none",
  "pack-or-pump-demo",
  ...Object.keys(RANGES),
];

export function PackOrPumpFixture({ name }: { name: string }) {
  const view: BoardView =
    name === "pack-or-pump-none"
      ? { state: "unavailable", packs: stored.packs, packsReadAtSec: stored.packsReadAtSec }
      : name === "pack-or-pump-down"
        ? { ...stored, state: "stale" }
        : name === "pack-or-pump-demo"
          ? { ...stored, state: "loaded", plan: "demo", source: "recorder" }
          : { ...stored, state: "loaded" };
  const pack = PACKS[0] as Pack;
  const chosen = RANGES[name];
  const choice: CoinChoice = {
    coin: chosen?.coin,
    trending,
    range: chosen?.range,
    onCompare: () => {},
  };
  return (
    <PackOrPumpScreen
      code={pack.code}
      pack={pack}
      packs={PACKS}
      view={view}
      rip={{ label: "Rip · $25", disabled: false, onRip: () => {} }}
      howOpen={name === "pack-or-pump-demo"}
      choice={choice}
    />
  );
}
