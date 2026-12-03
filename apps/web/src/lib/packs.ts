import { CcError } from "./cc";
import { NETWORK, type Network } from "./config";
import { maxDraw } from "./money";
import { MIXED_NAMES, PACK_NAMES } from "./packNames";
import { pouchFor } from "./pouches";

const CENT = 10_000n;

export type TierKey = "common" | "uncommon" | "rare" | "epic";
export const TIER_KEYS: TierKey[] = ["common", "uncommon", "rare", "epic"];

export type Tier = { key: TierKey; odds: number; from: number; to: number; stock: number };

export type Category = { id: string; label: string; order: number; chip: string; cc?: readonly string[] };

export const CATEGORIES: readonly Category[] = [
  { id: "pokemon", label: "Pokémon", order: 10, chip: "pokemon", cc: ["Pokemon"] },
  { id: "onepiece", label: "One Piece", order: 20, chip: "onepiece", cc: ["One Piece"] },
  { id: "riftbound", label: "Riftbound", order: 30, chip: "riftbound", cc: ["Riftbound"] },
  { id: "lorcana", label: "Lorcana", order: 40, chip: "lorcana", cc: ["Lorcana"] },
  { id: "dragonball", label: "Dragon Ball", order: 50, chip: "dragonball", cc: ["Dragon Ball"] },
  { id: "baseball", label: "Baseball", order: 60, chip: "baseball", cc: ["Baseball"] },
  { id: "football", label: "Football", order: 70, chip: "football", cc: ["Football"] },
  { id: "basketball", label: "Basketball", order: 80, chip: "basketball", cc: ["Basketball", "Baseketball"] },
  { id: "soccer", label: "Soccer", order: 90, chip: "soccer", cc: ["Soccer"] },
  { id: "sports", label: "Sports", order: 100, chip: "sports" },
  { id: "anime", label: "Anime", order: 110, chip: "anime" },
  { id: "comic", label: "Comic", order: 120, chip: "comic" },
];
const UNKNOWN_ORDER = 1000;

export const MIXED: Category = { id: "mixed", label: "Mixed", order: 900, chip: "mixed" };

export const FRANCHISE_SHARE_MIN = 0.9;

export const DEVNET_POKEMON_25 = ["pokemon_25", "eipokemon_25"] as const;
export const DEVNET_POKEMON_25_SHARE_MIN = 0.5;

const isDevnetPokemon25 = (code: string, network: Network) =>
  network === "devnet" && (DEVNET_POKEMON_25 as readonly string[]).includes(code);

export function franchiseShareMin(code: string, network: Network): number {
  return isDevnetPokemon25(code, network) ? DEVNET_POKEMON_25_SHARE_MIN : FRANCHISE_SHARE_MIN;
}

export type FranchiseTier = { tier: TierKey; match: number; n: number };

export function franchiseShare(
  tiers: readonly FranchiseTier[],
  odds: Partial<Record<TierKey, number>>,
): number | undefined {
  let weighted = 0;
  let weight = 0;
  for (const t of tiers) {
    const o = odds[t.tier] ?? 0;
    if (t.n > 0 && o > 0) {
      weighted += o * (t.match / t.n);
      weight += o;
    }
  }
  return weight > 0 ? weighted / weight : undefined;
}

export function withContents(
  packs: readonly Pack[],
  shareOf: (code: string) => number | undefined,
  network: Network = NETWORK,
): Pack[] {
  return packs.map((p) => {
    const share = shareOf(p.code);
    return share !== undefined &&
      share < franchiseShareMin(p.code, network) - 1e-9 &&
      p.category.id !== MIXED.id
      ? { ...p, category: MIXED, name: packName({ ...p, category: MIXED }) }
      : p;
  });
}

export function categoryOf(code: string, apiName?: string): Category {
  const base = /^([a-z]+?)(?:_[a-z0-9]+)*?_\d+$/.exec(code)?.[1] ?? code;
  for (const key of [base, base.replace(/^ei/, ""), base.replace(/^e/, "")]) {
    const known = CATEGORIES.find((c) => c.id === key);
    if (known) return known;
  }
  const label =
    (apiName ?? code)
      .replace(/\s*(gacha\s*)?pack\s*$/i, "")
      .replace(/\s*\$?\d+\s*$/, "")
      .trim() || code;
  const id = base.replace(/^ei/, "");
  return { id, label, order: UNKNOWN_ORDER, chip: id };
}

export type Pack = {
  code: string;
  name: string;
  category: Category;
  price: number;
  buybackPct: number;
  isPublic: boolean;
  tiers: Tier[];
  coreShare?: number;
  coreShareFrom?: "pulls" | "odds";
  unsupportedObserved?: true;
  compressedOnly?: true;
  includesUnconfirmed?: true;
};

export function packName(pack: Pick<Pack, "code" | "category" | "price">): string {
  const name = pack.category.id === MIXED.id ? MIXED_NAMES[pack.price] : PACK_NAMES[pack.code];
  return name ?? `${pack.category.label} Pack`;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export function parseMachines(body: unknown): Pack[] {
  const list = (body as { machines?: unknown })?.machines;
  if (!Array.isArray(list)) throw new CcError("Unexpected machines response", 502);
  return list.flatMap((item): Pack[] => {
    const m = item as Record<string, unknown>;
    const code = typeof m.code === "string" ? m.code : undefined;
    const price = num(m.price);
    const odds = (m.odds ?? {}) as Record<string, unknown>;
    const ranges = (m.tierRanges ?? {}) as Record<string, { start?: unknown; end?: unknown } | undefined>;
    const stock = (m.stock ?? {}) as Record<string, unknown>;
    if (!code || price === undefined) return [];
    const tiers: Tier[] = [];
    for (const key of TIER_KEYS) {
      const o = num(odds[key]);
      const from = num(ranges[key]?.start);
      const to = num(ranges[key]?.end);
      if (o === undefined || from === undefined || to === undefined) return [];
      tiers.push({ key, odds: o, from, to, stock: num(stock[key]) ?? 0 });
    }
    const category = categoryOf(code, typeof m.name === "string" ? m.name : undefined);
    return [
      {
        code,
        name: packName({ code, category, price }),
        category,
        price,
        buybackPct: num(m.instantBuyback) ?? 0,
        isPublic: m.public === true,
        tiers,
      },
    ];
  });
}

const notOffered = (code: string, apiName: string | undefined) =>
  /^(test|static|sweet)/i.test(code) || /cnft/i.test(code) || /test/i.test(apiName ?? "");

export function packPolicy(network: Network): { probe: boolean; partnerMachines: boolean } {
  return network === "mainnet"
    ? { probe: false, partnerMachines: false }
    : { probe: true, partnerMachines: true };
}

export function candidates(
  packs: Pack[],
  names: Record<string, string> = {},
  partnerMachines = true,
): Pack[] {
  return packs
    .filter(
      (p) =>
        (partnerMachines || p.isPublic) &&
        p.price > 0 &&
        !notOffered(p.code, names[p.code]) &&
        p.tiers.every((t) => t.odds <= 0 || t.stock > 0),
    )
    .sort(
      (a, b) =>
        a.category.order - b.category.order ||
        a.category.label.localeCompare(b.category.label) ||
        a.price - b.price ||
        Number(b.isPublic) - Number(a.isPublic) ||
        b.buybackPct - a.buybackPct ||
        a.code.localeCompare(b.code),
    );
}

export function listableMachines(
  body: unknown,
  network: Network,
  shareOf: (code: string) => number | undefined,
): Pack[] {
  const names = Object.fromEntries(
    ((body as { machines?: { code?: string; name?: string }[] }).machines ?? []).flatMap((m) =>
      m.code && m.name ? [[m.code, m.name] as const] : [],
    ),
  );
  return candidates(
    withContents(parseMachines(body), shareOf, network),
    names,
    packPolicy(network).partnerMachines,
  );
}

export function offeredPacks(list: Pack[], rippable: ReadonlySet<string>): Pack[] {
  return list.filter((p) => rippable.has(p.code));
}

export function packBorrowUpTo(pack: Pack, limits: { maxDrawBps: number; maxLoan: bigint }): bigint {
  const buyback =
    (BigInt(Math.round(commonRange(pack).to * 1_000_000)) * BigInt(Math.round(pack.buybackPct * 100))) /
    10_000n;
  return (maxDraw(buyback, limits.maxDrawBps, limits.maxLoan) / CENT) * CENT;
}

export const commonRange = (p: Pack) => {
  const t = p.tiers.find((x) => x.key === "common");
  return t ? { from: t.from, to: t.to } : { from: 0, to: 0 };
};

export const epicOdds = (p: Pack) => p.tiers.find((x) => x.key === "epic")?.odds ?? 0;

export function formatOdds(odds: number): string {
  const pct = odds * 100;
  return `${Number.isInteger(pct) ? pct : Number(pct.toFixed(1))}%`;
}

const usd = (n: number) => `$${Number.isInteger(n) ? n.toLocaleString("en-US") : n.toFixed(2)}`;
export const formatRange = (from: number, to: number) => `${usd(from)} to ${usd(to)}`;

export const formatPrice = (n: number) => usd(n);

export const accentFor = (price: number): string => pouchFor(price).accent;
