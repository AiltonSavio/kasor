/**
 * The art a pack wears: its price's pouch (`./pouches`). A category with a scene of its own (round 29) wears the same pouch
 * with its oval engraved by Astra and printed in the pouch's ink: `public/packs/scene/<category>-<pouch price>.webp`,
 * written by `design/round-29-illustrated-ovals/bake-all.sh` for every pouch. Each Pokémon price has its own scene
 * (ticket 70); the bake picks which scene goes in which pouch.
 */
import { CATEGORIES, MIXED } from "./packs";
import { pouchFor, pouchPriceFor } from "./pouches";

/** The categories whose packs show their engraved scene in the oval. */
export const SCENE_CATEGORIES: readonly string[] = [
  "pokemon",
  "onepiece",
  "baseball",
  "football",
  "basketball",
  "riftbound",
  "mixed",
  "soccer",
  "sports",
  "lorcana",
  "dragonball",
  "anime",
];

/**
 * The scene each named pack wears (tickets 73, 74 and 75), keyed by its name (`PACK_NAMES`, or the Mixed name for its
 * price), so two machines with one name, one on each network, share it. The file is `public/packs/scene/<scene>.webp`: the
 * art printed in the pouch of the pack's price by `bake-all.sh`, or for the named scenes of tickets 73 to 75 by
 * `design/ticket-73-card-game-scenes/bake-named.sh`. Watch and Gem Mint are no category of ours, so their packs find their
 * scenes here only.
 */
export const PACK_SCENES: Readonly<Record<string, string>> = {
  "Pokémon Meadow": "pokemon-25",
  "Pokémon Riverbank": "pokemon-riverbank",
  "Pokémon Storm Peak": "pokemon-50",
  "Pokémon Lightning": "pokemon-lightning",
  "Pokémon Sea Arch": "pokemon-100",
  "Pokémon Glacier": "pokemon-250",
  "Pokémon Aurora": "pokemon-aurora",
  "Pokémon Frostfall": "pokemon-500",
  "Pokémon Volcano": "pokemon-1000",
  "Pokémon Lava Flow": "pokemon-lava-flow",
  "Pokémon Ashfall": "pokemon-2500",
  "Pokémon Starfall": "pokemon-5000",
  "One Piece Calm Sea": "onepiece-calm-sea",
  "One Piece Fair Wind": "onepiece-fair-wind",
  "One Piece Trade Wind": "onepiece-trade-wind",
  "One Piece Full Sail": "onepiece-100",
  "One Piece High Seas": "onepiece-high-seas",
  "One Piece Deep Water": "onepiece-deep-water",
  "One Piece Far Horizon": "onepiece-far-horizon",
  "One Piece Lost Island": "onepiece-lost-island",
  "Riftbound Ruins": "riftbound-ruins",
  "Riftbound Runestone": "riftbound-100",
  "Riftbound Crystal": "riftbound-crystal",
  "Riftbound Skybreak": "riftbound-skybreak",
  "Mixed Treasure Chest": "mixed-250",
  "Mixed Hoard": "mixed-hoard",
  "Baseball Bullpen": "baseball-bullpen",
  "Baseball Dugout": "baseball-dugout",
  "Baseball Home Plate": "baseball-100",
  "Baseball Night Game": "baseball-night-game",
  "Baseball Grand Slam": "baseball-grand-slam",
  "Basketball Tip-Off": "basketball-tip-off",
  "Basketball Fast Break": "basketball-fast-break",
  "Basketball Alley-Oop": "basketball-alley-oop",
  "Basketball Slam Dunk": "basketball-250",
  "Basketball Last Shot": "basketball-last-shot",
  "Football Kickoff": "football-kickoff",
  "Football First Down": "football-first-down",
  "Football Goal Line": "football-100",
  "Football End Zone": "football-end-zone",
  "Football Hail Mary": "football-hail-mary",
  "Soccer Select": "soccer-select",
  "Soccer Reserve": "soccer-100",
  "Soccer Prestige": "soccer-prestige",
  "Sports Reserve": "sports-100",
  "Sports Signature": "sports-signature",
  "Lorcana Select": "lorcana-select",
  "Lorcana Reserve": "lorcana-100",
  "Lorcana Prestige": "lorcana-prestige",
  "Dragon Ball Select": "dragonball-select",
  "Dragon Ball Reserve": "dragonball-100",
  "Dragon Ball Prestige": "dragonball-prestige",
  "Anime Choice": "anime-75",
  "Watch Prestige": "watch-prestige",
  "Watch Signature": "watch-signature",
  "Gem Mint Ten": "gem-mint-ten",
};

/**
 * The pouch a pack wears: its own scene, else its category's scene at the nearest price (a machine the name table lacks),
 * printed in that pouch; else the pouch's own engraving.
 */
export const packArtFor = (pack: { name?: string; price: number; category?: string }): string => {
  const scene = pack.name === undefined ? undefined : PACK_SCENES[pack.name];
  if (scene) return `/packs/scene/${scene}.webp`;
  const id = [...CATEGORIES, MIXED].find((c) => c.label === pack.category)?.id;
  if (!id || !SCENE_CATEGORIES.includes(id)) return pouchFor(pack.price).src;
  return `/packs/scene/${id}-${pouchPriceFor(pack.price)}.webp`;
};

/** The lettering's ink and the shadow that lifts it off the foil: the pouch's own. */
export const packInkFor = (price: number): { ink: string; shadow: string } => {
  const { ink, shadow } = pouchFor(price);
  return { ink, shadow };
};
