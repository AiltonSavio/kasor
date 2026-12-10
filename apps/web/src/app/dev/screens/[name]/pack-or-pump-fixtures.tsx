import { PackOrPumpScreen } from "@/components/PackOrPumpScreen";
import type { BoardView } from "@/lib/packOrPump";
import { categoryOf, type Pack, packName } from "@/lib/packs";
// A real round of the job on 2026-12-10: coins measured from CoinGecko, packs read from Collector Crypt, frozen for the screens.
import recorded from "./pack-or-pump-board.json";

const stored = recorded as unknown as Exclude<BoardView, { state: "unavailable" }>;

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
];

export function PackOrPumpFixture({ name }: { name: string }) {
  const view: BoardView =
    name === "pack-or-pump-none"
      ? { state: "unavailable", packs: stored.packs }
      : name === "pack-or-pump-down"
        ? { ...stored, state: "stale" }
        : name === "pack-or-pump-demo"
          ? { ...stored, state: "loaded", plan: "demo", source: "recorder" }
          : { ...stored, state: "loaded" };
  const pack = PACKS[0] as Pack;
  return (
    <PackOrPumpScreen
      code={pack.code}
      pack={pack}
      packs={PACKS}
      view={view}
      rip={{ label: "Rip · $25", disabled: false, onRip: () => {} }}
      howOpen={name === "pack-or-pump-demo"}
    />
  );
}
