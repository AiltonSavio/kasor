import type { RipCard } from "@/components/rip3d/Rip3D";
import { fetchCardData } from "./cardDataClient";
import { tierOf } from "./rarity";

export type Fact = { label: string; value: string };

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
export async function fetchRipFacts(card: string, ms = 2500, doFetch: typeof fetch = fetch): Promise<Fact[]> {
  const waited = new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms));
  // the request is the Card's screen's too, so it is left running when the rip stops waiting for it
  const body = await Promise.race([fetchCardData(card, doFetch), waited]);
  return Array.isArray(body?.facts) ? body.facts : [];
}
