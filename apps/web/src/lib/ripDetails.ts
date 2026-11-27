import type { RipCard } from "@/components/rip3d/Rip3D";
import { tierOf } from "./rarity";

type Fact = { label: string; value: string };

/**
 * The three details the rip shows, in order, only for what is known: Year and Grade from the Card's own record (read while the
 * pack is being torn, so they may not come), Rarity from the pull. Nothing is invented; a missing one is simply not shown.
 */
export function ripDetails(facts: readonly Fact[], rarity: string | undefined): RipCard["details"] {
  const find = (label: string) => facts.find((f) => f.label === label)?.value;
  const year = find("Year");
  const grade = find("Grade");
  return [
    ...(year ? [{ label: "Year" as const, value: year }] : []),
    ...(grade ? [{ label: "Condition" as const, value: grade }] : []),
    ...(rarity ? [rarityDetail(rarity)] : []),
  ];
}

/** The Rarity line, with its tier when the word names one: the tier colours it and, for Rare and up, adds its effect. */
function rarityDetail(rarity: string): RipCard["details"][number] {
  const tier = tierOf(rarity);
  return tier ? { label: "Rarity", value: rarity, tier } : { label: "Rarity", value: rarity };
}

/** The Card's facts from our own record route, or none after `ms` (the rip does not wait longer than this). */
export async function fetchRipFacts(card: string, ms = 2500): Promise<Fact[]> {
  try {
    const res = await fetch(`/api/cards/${encodeURIComponent(card)}/data`, {
      signal: AbortSignal.timeout(ms),
    });
    if (!res.ok) return [];
    const body = (await res.json()) as { facts?: Fact[] };
    return Array.isArray(body.facts) ? body.facts : [];
  } catch {
    return [];
  }
}
