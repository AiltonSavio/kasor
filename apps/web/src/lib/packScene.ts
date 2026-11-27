/**
 * Round 29: an engraved scene inside each pack's oval, its hero the franchise's own object, printed in the pack's ink and
 * baked into the pouch (`public/packs/scene/<hero>/<category>-<price>.webp`, written by the round's `bake.sh`). The
 * `NEXT_PUBLIC_PACK_SCENE` setting picks the Pokémon hero size to compare: "large" (half the oval) or "small" (a third).
 */
import { CATEGORIES, MIXED } from "./packs";

export type SceneHero = "large" | "small";

/** The categories with a scene of their own. */
export const SCENE_CATEGORIES: readonly string[] = [
  "pokemon",
  "onepiece",
  "baseball",
  "football",
  "basketball",
  "riftbound",
  "mixed",
];

export function sceneHero(setting = process.env.NEXT_PUBLIC_PACK_SCENE): SceneHero | undefined {
  return setting === "large" || setting === "small" ? setting : undefined;
}

/** The category id for a pack's category label ("One Piece" is "onepiece"). */
const idOf = (label: string | undefined): string | undefined =>
  [...CATEGORIES, MIXED].find((c) => c.label === label)?.id;

/** The baked scene pouch for a pack in this build, when its category has a scene and its price has a pouch. */
export function scenePouch(src: string, price: number, category: string | undefined): string | undefined {
  const hero = sceneHero();
  const id = idOf(category);
  if (!hero || !id || !SCENE_CATEGORIES.includes(id)) return undefined;
  return src.replace(/\/packs\/pack-\d+\.webp$/, `/packs/scene/${hero}/${id}-${price}.webp`);
}
