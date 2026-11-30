import { CcError } from "./cc";
import { NETWORK, type Network } from "./config";
import { maxDraw } from "./money";

const CENT = 10_000n;

export type TierKey = "common" | "uncommon" | "rare" | "epic";
export const TIER_KEYS: TierKey[] = ["common", "uncommon", "rare", "epic"];

export type Tier = { key: TierKey; odds: number; from: number; to: number; stock: number };

/**
 * A pack's category, from the one table below. `chip` groups categories for the pack filter: today one chip per category
 * (Ailton chose one per sport on 2026-11-26), so a different grouping changes this property only.
 */
/** `cc`: the values of Collector Crypt's own "Category" attribute on a card that count as this franchise. */
export type Category = { id: string; label: string; order: number; chip: string; cc?: readonly string[] };

/** The categories, in the order the pack row shows them. Keyed from the machine code, never from Collector Crypt's menu. */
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

/** A pack whose cards are not mostly one franchise: it keeps its price and is named for what it is. */
export const MIXED: Category = { id: "mixed", label: "Mixed", order: 900, chip: "mixed" };

/** A pack is named for its franchise when at least this share of its pulls are that franchise; below it, it is a Mixed Pack. */
export const FRANCHISE_SHARE_MIN = 0.9;

/**
 * Ailton decided (2026-11-30) that CC's two devnet $25 Pokémon packs, which hold 82% and 85% Pokémon Cards, are Pokémon packs
 * under the Pokémon chip. Only those two codes, only on devnet: every other pack, and mainnet, keeps `FRANCHISE_SHARE_MIN`.
 */
export const DEVNET_POKEMON_25 = ["pokemon_25", "eipokemon_25"] as const;
export const DEVNET_POKEMON_25_SHARE_MIN = 0.5;

const isDevnetPokemon25 = (code: string, network: Network) =>
  network === "devnet" && (DEVNET_POKEMON_25 as readonly string[]).includes(code);

/** The share of a pack's pulls that must be its franchise for the pack to keep its franchise name. */
export function franchiseShareMin(code: string, network: Network): number {
  return isDevnetPokemon25(code, network) ? DEVNET_POKEMON_25_SHARE_MIN : FRANCHISE_SHARE_MIN;
}

export type FranchiseTier = { tier: TierKey; match: number; n: number };

/** The share of a pack's pulls that are its franchise: each tier's sample weighted by the tier's odds; undefined with no sample. */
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

/** Packs whose checked-in contents are not mostly their franchise become Mixed Packs; one with no known contents keeps its name. */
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
      ? { ...p, category: MIXED, name: `${MIXED.label} Pack` }
      : p;
  });
}

/**
 * The category of a machine: its code without the partner prefix (`ei`, `e`) and without `_<price>` at the end, looked up in the
 * table. Collector Crypt's own `menuCategory` is not used: it files partner One Piece under "iGame" and gives the sports none. A
 * code the table does not know gets a category of its own, named from the machine's name and sorted after the known ones.
 */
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

/** A pack machine as the pack screen needs it. Prices and values are whole US dollars. */
export type Pack = {
  code: string;
  /** Plain text: the category and "Pack", for example "One Piece Pack". */
  name: string;
  category: Category;
  price: number;
  /** Share of a Card's insured value that Collector Crypt buys back for, in percent. */
  buybackPct: number;
  /** Collector Crypt's own public machine, as opposed to a partner machine. */
  isPublic: boolean;
  tiers: Tier[];
  /** Estimated share of pulls eligible for borrowing, when the samples support a rate. */
  coreShare?: number;
  /** What `coreShare` rests on: "pulls" only when at least `MIN_STATED_PULLS` recent pulls state their standard, else the tier sample. */
  coreShareFrom?: "pulls" | "odds";
  unsupportedObserved?: true;
  /** Every unsupported pull behind the figures is a compressed NFT, which the Player may be told. */
  compressedOnly?: true;
  /** The figures count pNFT pulls whose rule set was not confirmed: the note says "may not", not "cannot". */
  includesUnconfirmed?: true;
};

/** "One Piece Pack", "Baseball Pack": the category's label from the table. */
export function packName(code: string, apiName: string | undefined): string {
  return `${categoryOf(code, apiName).label} Pack`;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** Reads `GET /api/machines`; entries without a code, a price or tiers are skipped. */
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
    return [
      {
        code,
        name: packName(code, typeof m.name === "string" ? m.name : undefined),
        category: categoryOf(code, typeof m.name === "string" ? m.name : undefined),
        price,
        buybackPct: num(m.instantBuyback) ?? 0,
        isPublic: m.public === true,
        tiers,
      },
    ];
  });
}

/** Test machines, and machines of compressed NFTs (which the program cannot hold), are never offered. */
const notOffered = (code: string, apiName: string | undefined) =>
  /^(test|static|sweet)/i.test(code) || /cnft/i.test(code) || /test/i.test(apiName ?? "");

/**
 * The one place that decides how the pack list is made on each network.
 * - devnet: most machines are broken, so each candidate is asked with a throwaway `generatePack` whether it can be
 *   ripped, and Collector Crypt's partner machines (`ei...`) are offered, since they are the only ones that rip at some
 *   prices there.
 * - mainnet: no made-up pack requests go to Collector Crypt's live service. Only its own public machines are offered,
 *   chosen by stock alone; a rip that finds one empty reports it (`markEmpty`) and it drops out.
 */
export function packPolicy(network: Network): { probe: boolean; partnerMachines: boolean } {
  return network === "mainnet"
    ? { probe: false, partnerMachines: false }
    : { probe: true, partnerMachines: true };
}

/**
 * Every machine worth probing, in the order the pack row shows them: by category (the table's order), then price, then
 * Collector Crypt's own public machine before a partner's, the better buyback, and the code, so the order is the same on every
 * load. A machine qualifies when every tier it can draw from has stock. There is no price ceiling: each pack states what can
 * be borrowed against it (`packBorrowUpTo`), the largest single Loan included.
 *
 * `stock` alone does not say a machine can be ripped (devnet's pokemon_250 lists 424 common cards and answers "Machine is
 * empty"), so these are candidates; `offeredPacks` keeps the ones a probe confirmed.
 */
export function candidates(
  packs: Pack[],
  names: Record<string, string> = {},
  partnerMachines = true,
  network: Network = NETWORK,
): Pack[] {
  const sorted = packs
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
  return distinctNames(sorted, names, network);
}

/**
 * Two packs of one category and price (Collector Crypt's own devnet $25 Pokémon pack and its partner's) must not both read
 * "Pokémon Pack · $25". Each of them that has a qualifier in Collector Crypt's own name ("Starter Pokémon Gacha Pack") takes it:
 * "Starter Pokémon Pack". A pack without one keeps the plain name.
 */
export function distinctNames(
  list: Pack[],
  names: Record<string, string> = {},
  network: Network = NETWORK,
): Pack[] {
  const seen = new Map<string, number>();
  const keyOf = (p: Pack) => `${p.price}|${p.name}`;
  for (const p of list) seen.set(keyOf(p), (seen.get(keyOf(p)) ?? 0) + 1);
  return list.map((p) => {
    if (!isDevnetPokemon25(p.code, network) || (seen.get(keyOf(p)) ?? 0) < 2) return p;
    const qualifier = qualifierOf(p, names[p.code]);
    return qualifier ? { ...p, name: `${qualifier} ${p.name}` } : p;
  });
}

/** The words before the franchise in Collector Crypt's name for a machine: "Starter" in "Starter Pokémon Gacha Pack". */
function qualifierOf(pack: Pack, apiName: string | undefined): string | undefined {
  if (!apiName) return undefined;
  const franchise = pack.category.label.split(" ")[0] ?? "";
  const at = apiName
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .indexOf(franchise.toLowerCase().normalize("NFD").replace(/\p{M}/gu, ""));
  const before = at > 0 ? apiName.slice(0, at).trim() : "";
  return /^[A-Za-z]+$/.test(before) && before.toLowerCase() !== "ei" ? before : undefined;
}

/** The candidates a probe confirmed rippable, in the same order. Unknown means not offered. */
export function offeredPacks(list: Pack[], rippable: ReadonlySet<string>): Pack[] {
  return list.filter((p) => rippable.has(p.code));
}

/**
 * What can be borrowed against a pack's common pull, at most: the Config's share (`maxDrawBps`) of the top of the common range at
 * the pack's buyback share, never more than the largest single Loan, rounded down to whole cents. In USDC base units.
 */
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

/** "1%" from 0.01, "0.5%" from 0.005. */
export function formatOdds(odds: number): string {
  const pct = odds * 100;
  return `${Number.isInteger(pct) ? pct : Number(pct.toFixed(1))}%`;
}

const usd = (n: number) => `$${Number.isInteger(n) ? n.toLocaleString("en-US") : n.toFixed(2)}`;
export const formatRange = (from: number, to: number) => `${usd(from)} to ${usd(to)}`;

/** A pack's price as the Player reads it: "$25", "$2,500". */
export const formatPrice = (n: number) => usd(n);

/** The light behind a pack and its coloured edge: one accent per price point, the ink of its engraved art. */
const ACCENTS: Record<number, string> = {
  25: "#5fae84",
  50: "#d9a441",
  100: "#5b8fe0",
  250: "#9a72d8",
  1000: "#e8c26a",
};

function hslToHex(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12;
  const f = (n: number) =>
    l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const hex = (x: number) =>
    Math.round(x * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}

/** The accent as a hex colour; a price with no named accent gets a stable hue of its own. */
export function accentFor(price: number): string {
  return ACCENTS[price] ?? hslToHex((price * 47) % 360, 0.8, 0.62);
}
