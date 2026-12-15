import type { RipCard } from "@/components/rip3d/Rip3D";
import { fetchCardData } from "./cardDataClient";
import type { CardRarity } from "./rarity";

export type Fact = { label: string; value: string };

export function ripDetails(facts: readonly Fact[], rarity: CardRarity | undefined): RipCard["details"] {
  const find = (label: string) => facts.find((f) => f.label === label)?.value;
  const year = find("Year");
  const grade = find("Grade");
  return [
    ...(year ? [{ label: "Year" as const, value: year }] : []),
    ...(grade ? [{ label: "Condition" as const, value: grade }] : []),
    ...(rarity ? [rarityDetail(rarity)] : []),
  ];
}

function rarityDetail({ label, tier }: CardRarity): RipCard["details"][number] {
  return tier ? { label: "Rarity", value: label, tier } : { label: "Rarity", value: label };
}

export async function fetchRipFacts(card: string, ms = 2500, doFetch: typeof fetch = fetch): Promise<Fact[]> {
  const waited = new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms));
  const body = await Promise.race([fetchCardData(card, doFetch).catch(() => undefined), waited]);
  return Array.isArray(body?.facts) ? body.facts : [];
}
