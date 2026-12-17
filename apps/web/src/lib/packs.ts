import { type DrawLimits, largestDraw } from "@kasor/sdk";
import { CcError } from "./cc";
import { NETWORK, type Network } from "./config";
import { ownMachine, vaultCodeOf } from "./ownMachines";
import { MIXED_NAMES, PACK_NAMES } from "./packNames";
import { pouchFor } from "./pouches";

const CENT = 10_000n;

export type TierKey = "common" | "uncommon" | "rare" | "epic";
export const TIER_KEYS: TierKey[] = ["common", "uncommon", "rare", "epic"];

export type Tier = { key: TierKey; odds: number; from: number; to: number; stock: number | undefined };

/** `cc`: the values of Collector Crypt's own "Category" attribute on a card that count as this franchise. */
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

/** A stock reading's counts, tier by tier in `TIER_KEYS` order, as far as a pack's contents need them. */
export type StockCounts = {
  tiers: readonly { n: number; categories?: Readonly<Partial<Record<string, number>>> }[];
};

/** One franchise's share of a pack's pulls. */
export type MixShare = { id: string; label: string; share: number };

const franchiseOf = (value: string): Pick<Category, "id" | "label"> =>
  CATEGORIES.find((c) => c.cc?.includes(value)) ?? { id: value.toLowerCase(), label: value };

/**
 * Each franchise's share of a pack's pulls, largest first: every tier's Cards counted over its whole stock, weighed by
 * the tier's stated odds. A Card with no Category counts in its tier and in no franchise. Undefined when the reading
 * has no counts for a tier the pack can pull from.
 */
export function packMix(pack: Pick<Pack, "tiers">, stock: StockCounts): MixShare[] | undefined {
  const shares = new Map<string, MixShare>();
  let weight = 0;
  for (const tier of pack.tiers) {
    if (tier.odds <= 0) continue;
    const read = stock.tiers[TIER_KEYS.indexOf(tier.key)];
    if (!read?.categories) return undefined;
    if (read.n <= 0) continue;
    weight += tier.odds;
    for (const [value, count = 0] of Object.entries(read.categories)) {
      const { id, label } = franchiseOf(value);
      const entry = shares.get(id) ?? { id, label, share: 0 };
      entry.share += (tier.odds * count) / read.n;
      shares.set(id, entry);
    }
  }
  if (weight === 0) return undefined;
  return [...shares.values()]
    .map((m) => ({ ...m, share: m.share / weight }))
    .sort((a, b) => b.share - a.share || a.label.localeCompare(b.label));
}

/** A franchise under this share of pulls is not named: its "1 pull in N" would be a rounding of nothing. */
const NAMED_SHARE_MIN = 0.005;

/**
 * What else a pack gives besides its franchise, in a Player's words, one sentence per other franchise ("About 1 pull
 * in 16 is a Pokémon Card"). None when the franchise rounds to every pull, or the pack has no reading. The franchise
 * is the one its code names, so a pack renamed Mixed still says what it gives besides it.
 */
export function otherFranchises(pack: Pick<Pack, "code" | "mix">): string[] {
  const franchise = categoryOf(pack.code).id;
  const own = pack.mix?.find((m) => m.id === franchise);
  if (!pack.mix || (own && own.share >= 1 - NAMED_SHARE_MIN)) return [];
  return pack.mix
    .filter((m) => m !== own && m.share >= NAMED_SHARE_MIN)
    .map((m) => {
      const article = /^[AEIOU]/i.test(m.label) && !/^One\b/.test(m.label) ? "an" : "a";
      return `About 1 pull in ${Math.round(1 / m.share)} is ${article} ${m.label} Card`;
    });
}

/**
 * Each pack with the franchises its stock reading gives, and renamed Mixed when its own franchise is under its
 * share. A pack with no reading keeps its name.
 */
export function withContents(
  packs: readonly Pack[],
  stockOf: (code: string) => StockCounts | undefined,
  network: Network = NETWORK,
): Pack[] {
  return packs.map((p) => {
    const stock = stockOf(p.code);
    const mix = stock && packMix(p, stock);
    if (!mix) return p;
    const share = mix.find((m) => m.id === p.category.id)?.share ?? 0;
    return share < franchiseShareMin(p.code, network) - 1e-9 && p.category.id !== MIXED.id
      ? { ...p, mix, category: MIXED, name: packName({ ...p, category: MIXED }) }
      : { ...p, mix };
  });
}

/**
 * The category of a machine: its code without the partner prefix (`ei`, `e`) and without `_<price>` at the end, looked up in the
 * table. Collector Crypt's own `menuCategory` is not used: it files partner One Piece under "iGame" and gives the sports none. A
 * code the table does not know gets a category of its own, named from the machine's name and sorted after the known ones.
 * One of Kasor's own machines is read as the vault machine of its type and price (`vaultCodeOf`).
 */
export function categoryOf(code: string, apiName?: string): Category {
  const named = vaultCodeOf(code);
  const base = /^([a-z]+?)(?:_[a-z0-9]+)*?_\d+$/.exec(named)?.[1] ?? named;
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
  unsupportedDistribution?: true;
  isPublic: boolean;
  tiers: Tier[];
  /** Collector Crypt's stated expected value of one pull, in dollars. */
  ev?: number;
  /** Each franchise's share of the pack's pulls, largest first, from its last stock reading. */
  mix?: MixShare[];
  coreShare?: number;
  coreShareFrom?: "pulls" | "odds";
  unsupportedObserved?: true;
  compressedOnly?: true;
  includesUnconfirmed?: true;
};

/**
 * What a buyer is shown of a Pack before she pays, as one string: its price, each tier's odds and value range, and the
 * buyback share. Two readings with the same string are the same offer. Stock counts are left out: every pull moves them.
 */
export function packOffer(pack: Pick<Pack, "code" | "price" | "buybackPct" | "tiers">): string {
  return [
    pack.code,
    pack.price,
    pack.buybackPct,
    ...pack.tiers.map((tier) => `${tier.key}:${tier.odds}:${tier.from}:${tier.to}`),
  ].join("|");
}

export function packName(pack: Pick<Pack, "code" | "category" | "price">): string {
  const name = pack.category.id === MIXED.id ? MIXED_NAMES[pack.price] : PACK_NAMES[vaultCodeOf(pack.code)];
  return name ?? `${pack.category.label} Pack`;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

type MachineFacts = { odds?: unknown; tierRanges?: unknown; stock?: unknown };

/** A machine's four tiers, or undefined when it states no odds or no range for one of them. */
function tiersOf(m: MachineFacts): Tier[] | undefined {
  const odds = (m.odds ?? {}) as Record<string, unknown>;
  const ranges = (m.tierRanges ?? {}) as Record<string, { start?: unknown; end?: unknown } | undefined>;
  const stock = (m.stock ?? {}) as Record<string, unknown>;
  const tiers: Tier[] = [];
  for (const key of TIER_KEYS) {
    const o = num(odds[key]);
    const from = num(ranges[key]?.start);
    const to = num(ranges[key]?.end);
    if (o === undefined || from === undefined || to === undefined) return undefined;
    tiers.push({ key, odds: o, from, to, stock: num(stock[key]) });
  }
  return tiers;
}

/** Token Pack estimates model a single pull from the named tiers. */
const pullsOtherTiers = (odds: unknown) =>
  Object.entries((odds ?? {}) as Record<string, unknown>).some(
    ([key, weight]) => weight !== 0 && !TIER_KEYS.some((tier) => tier === key),
  );

/** The `machines` array of a vault machine list, either one. */
function machineList(body: unknown): unknown[] {
  const list = (body as { machines?: unknown })?.machines;
  if (!Array.isArray(list)) throw new CcError("Unexpected machines response", 502);
  return list;
}

/** A Pack of more than one Card, or one that can pull from a tier other than the four, which the sale cannot price. */
const unsupportedDistribution = (m: { contains?: unknown; odds?: unknown }) =>
  (m.contains !== undefined && m.contains !== 1) || pullsOtherTiers(m.odds);

export function parseMachines(body: unknown): Pack[] {
  return machineList(body).flatMap((item): Pack[] => {
    const m = item as Record<string, unknown>;
    const code = typeof m.code === "string" ? m.code : undefined;
    const price = num(m.price);
    const tiers = tiersOf(m);
    if (!code || price === undefined || !tiers) return [];
    const category = categoryOf(code, typeof m.name === "string" ? m.name : undefined);
    return [
      {
        code,
        name: packName({ code, category, price }),
        category,
        price,
        ...(unsupportedDistribution(m) ? { unsupportedDistribution: true as const } : {}),
        buybackPct: num(m.instantBuyback) ?? 0,
        isPublic: m.public === true,
        tiers,
        ...(num(m.ev) === undefined ? {} : { ev: num(m.ev) }),
      },
    ];
  });
}

const notOffered = (code: string, apiName: string | undefined) =>
  /^(test|static|sweet)/i.test(code) ||
  /cnft/i.test(code) ||
  /_cents$/i.test(code) ||
  /test/i.test(apiName ?? "");

/**
 * The one place that decides how the pack list is made on each network.
 * - devnet: the vault's machines (`/api/machines`), its partners' (`ei...`) included, since they are the only ones that
 *   rip at some prices there. Most are broken, so each candidate is asked with a throwaway `generatePack` whether it
 *   can be ripped.
 * - mainnet: Kasor's own machines (`OWN_MACHINES`, read from the keyed `/api/v1/machines`), which carry our Pack Fee,
 *   and nothing else. No made-up pack requests go to the live service: a machine is offered by its own state and stock,
 *   and a rip that finds one empty reports it (`markEmpty`) and it drops out.
 */
export function packPolicy(network: Network): { probe: boolean; machines: "vault" | "own" } {
  return network === "mainnet" ? { probe: false, machines: "own" } : { probe: true, machines: "vault" };
}

/**
 * Kasor's own machines from the vault's keyed list (`/api/v1/machines`), as Packs. A machine is left out when it is not
 * in `OWN_MACHINES` (an archived copy, one not added yet), when it is off or would refuse a sale now (`sells`), when
 * the vault states no odds for it (it has no Cards, or cannot reach its value), when its price is not the one its
 * builder machine states, or when the sale cannot serve it: no buyback, or not one Card from the four tiers. Its value,
 * odds and stock are its own, never its builder machine's, and a value the vault does not state is not shown.
 */
export function parseOwnMachines(body: unknown): Pack[] {
  return machineList(body).flatMap((item): Pack[] => {
    const m = item as Record<string, unknown>;
    const code = typeof m.code === "string" ? m.code : undefined;
    const own = code ? ownMachine(code) : undefined;
    const tiers = tiersOf(m);
    const buybackPct = num(m.instantBuyback) ?? 0;
    if (!code || !own || m.enabled !== true || m.sells !== true || !tiers) return [];
    if (num(m.price) !== own.price || buybackPct <= 0 || unsupportedDistribution(m)) return [];
    const category = categoryOf(code);
    const ev = num(m.ev);
    return [
      {
        code,
        name: packName({ code, category, price: own.price }),
        category,
        price: own.price,
        buybackPct,
        isPublic: false,
        tiers,
        ...(ev === undefined ? {} : { ev }),
      },
    ];
  });
}

/** Our machines a Player may be offered: every tier they can pull from holds Cards, by the machine's own stock. */
export function listableOwnMachines(
  body: unknown,
  stockOf: (code: string) => StockCounts | undefined,
): Pack[] {
  return candidates(withContents(parseOwnMachines(body), stockOf, "mainnet"));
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
export function candidates(packs: Pack[], names: Record<string, string> = {}): Pack[] {
  return packs
    .filter(
      (p) =>
        p.price > 0 &&
        !notOffered(p.code, names[p.code]) &&
        p.tiers.every((t) => t.odds <= 0 || (t.stock ?? 0) > 0),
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
  stockOf: (code: string) => StockCounts | undefined,
): Pack[] {
  const names = Object.fromEntries(
    ((body as { machines?: { code?: string; name?: string }[] }).machines ?? []).flatMap((m) =>
      m.code && m.name ? [[m.code, m.name] as const] : [],
    ),
  );
  return candidates(withContents(parseMachines(body), stockOf, network), names);
}

export function offeredPacks(list: Pack[], rippable: ReadonlySet<string>): Pack[] {
  return list.filter((p) => rippable.has(p.code));
}

export function packBorrowUpTo(pack: Pack, limits: Pick<DrawLimits, "maxDrawBps" | "maxLoan">): bigint {
  const buyback =
    (BigInt(Math.round(commonRange(pack).to * 1_000_000)) * BigInt(Math.round(pack.buybackPct * 100))) /
    10_000n;
  return largestDraw({ price: buyback, limits, step: CENT }).max;
}

export const commonRange = (p: Pack) => {
  const t = p.tiers.find((x) => x.key === "common");
  return t ? { from: t.from, to: t.to } : { from: 0, to: 0 };
};

export function formatOdds(odds: number): string {
  const pct = odds * 100;
  return `${Number.isInteger(pct) ? pct : Number(pct.toFixed(1))}%`;
}

const usd = (n: number) => `$${Number.isInteger(n) ? n.toLocaleString("en-US") : n.toFixed(2)}`;
export const formatRange = (from: number, to: number) => `${usd(from)} to ${usd(to)}`;

export const formatPrice = (n: number) => usd(n);

/** What a pull of the Pack is worth on average, as the vault states it: "worth $24.50 on average". */
export const averageWorth = (pack: Pick<Pack, "ev">): string | undefined =>
  pack.ev === undefined ? undefined : `worth ${formatPrice(pack.ev)} on average`;

export const accentFor = (price: number): string => pouchFor(price).accent;
