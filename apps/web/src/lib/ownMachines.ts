import { PACK_NAMES } from "./packNames";

/**
 * Kasor's own machines (GLOSSARY.md): our code, then the builder machine it sells from. Mainnet sells these and nothing
 * else. A new machine is one line here; a type and price the app has never sold also needs its name in `PACK_NAMES`.
 */
export const OWN_MACHINES: Readonly<Record<string, string>> = {
  yu07w_vortex_25: "bf_poke25",
  yu07w_amber_50: "bf_poke50",
  yu07w_delta_100: "bf_poke100",
  yu07w_comet_250: "bf_poke250",
  yu07w_orbit_500: "bf_poke500",
  yu07w_dune_50: "bf_op50",
  yu07w_raven_100: "bf_op100",
  yu07w_cobalt_250: "bf_op250",
  yu07w_ivory_500: "bf_op500",
  yu07w_summit_25: "bf_sports25",
  yu07w_maple_50: "bf_sports50",
  yu07w_verde_100: "bf_sports100",
  yu07w_jetty_250: "bf_sports250",
  yu07w_basalt_500: "bf_sports500",
  yu07w_crest_25: "bf_basketball25",
  yu07w_comet_50: "bf_basketball50",
  yu07w_flint_100: "bf_basketball100",
  yu07w_gale_250: "bf_basketball250",
  yu07w_kite_500: "bf_basketball500",
  yu07w_quill_25: "bf_soccer25",
  yu07w_yonder_50: "bf_soccer50",
  yu07w_summit_100: "bf_soccer100",
  yu07w_quartz_250: "bf_soccer250",
  yu07w_delta_500: "bf_soccer500",
  yu07w_mesa_25: "bf_football25",
  yu07w_nimbus_50: "bf_football50",
  yu07w_orbit_100: "bf_football100",
  yu07w_zephyr_250: "bf_football250",
  yu07w_lagoon_500: "bf_football500",
  yu07w_dune_25: "bf_baseball25",
  yu07w_lynx_50: "bf_baseball50",
  yu07w_kite_100: "bf_baseball100",
  yu07w_willow_250: "bf_baseball250",
  yu07w_quartz_500: "bf_baseball500",
};

/** A builder machine's short type, as the vault spells it, to the app's category. */
const BUILDER_TYPES: Readonly<Record<string, string>> = { poke: "pokemon", op: "onepiece" };

/** The type and price an own machine's builder code states (`bf_poke25`: pokemon, $25). */
export function ownMachine(code: string): { category: string; price: number } | undefined {
  const base = OWN_MACHINES[code];
  const parts = base && /^bf_([a-z]+)(\d+)$/.exec(base);
  if (!parts?.[1] || !parts[2]) return undefined;
  return { category: BUILDER_TYPES[parts[1]] ?? parts[1], price: Number(parts[2]) };
}

/**
 * The vault machine whose name and category an own machine wears: the one of its type and price (`pokemon_25`), or the
 * vault partners' (`eibasketball_25`) where only that one has a name. Any other code is itself.
 */
export function vaultCodeOf(code: string): string {
  const own = ownMachine(code);
  if (!own) return code;
  const named = `${own.category}_${own.price}`;
  return PACK_NAMES[named] || !PACK_NAMES[`ei${named}`] ? named : `ei${named}`;
}
