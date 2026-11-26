import { CcError } from "./cc";

export type TierKey = "common" | "uncommon" | "rare" | "epic";
export const TIER_KEYS: TierKey[] = ["common", "uncommon", "rare", "epic"];

export type Tier = { key: TierKey; odds: number; from: number; to: number; stock: number };

/** A pack machine as the pack screen needs it. Prices and values are whole US dollars. */
export type Pack = {
  code: string;
  /** Plain text: the category and "Pack", for example "One Piece Pack". */
  name: string;
  price: number;
  /** Share of a Card's insured value that Collector Crypt buys back for, in percent. */
  buybackPct: number;
  /** Collector Crypt's own public machine, as opposed to a partner machine. */
  isPublic: boolean;
  tiers: Tier[];
  /** The share of this machine's pulls that are Core (0 to 1), when it is known: below 1, some pulls can be sold back but not borrowed against. */
  coreShare?: number;
};

/** The dearest pack offered: above it the largest single Loan makes "borrow up to 75%" untrue. */
export const PACK_PRICE_CEILING = 250;

const CATEGORY_NAMES: Record<string, string> = {
  onepiece: "One Piece",
  pokemon: "Pokémon",
  baseball: "Baseball",
  basketball: "Basketball",
  football: "Football",
  riftbound: "Riftbound",
  sports: "Sports",
  comic: "Comic",
};

/** Partner machines are named like "EI Baseball $25" or "eionepiece_25"; the code is the reliable part. */
export function packName(code: string, apiName: string | undefined): string {
  const match = /^(?:ei)?([a-z]+?)(?:_\w+)?_(\d+)$/.exec(code);
  const category = match ? CATEGORY_NAMES[match[1] ?? ""] : undefined;
  if (category) return `${category} Pack`;
  const cleaned = (apiName ?? code)
    .replace(/\s*(gacha\s*)?pack\s*$/i, "")
    .replace(/\s*\$?\d+\s*$/, "")
    .trim();
  return `${cleaned || code} Pack`;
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
        price,
        buybackPct: num(m.instantBuyback) ?? 0,
        isPublic: m.public === true,
        tiers,
      },
    ];
  });
}

/**
 * Which category is offered first when several can be ripped at one price: Pokémon, then One Piece, then the rest by
 * name. A stated preference, so the row is not decided by the alphabet.
 */
const CATEGORY_PREFERENCE = ["Pokémon Pack", "One Piece Pack"];
export const categoryRank = (name: string): number => {
  const i = CATEGORY_PREFERENCE.indexOf(name);
  return i === -1 ? CATEGORY_PREFERENCE.length : i;
};

/** Test machines and machines Collector Crypt marks off are never offered. */
const looksLikeTest = (code: string, apiName: string | undefined) =>
  /^(test|static)/i.test(code) || /test/i.test(apiName ?? "");

export type Network = "devnet" | "mainnet";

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
 * Which machines are worth probing, grouped by price, cheapest first. A machine qualifies when it costs at most the
 * ceiling and every tier it can draw from has stock. Within a price, Collector Crypt's own public machine comes
 * first, then the better buyback, then the category name, so the choice is the same on every load.
 *
 * `stock` alone does not say a machine can be ripped (devnet's pokemon_250 lists 424 common cards and answers
 * "Machine is empty"), so these are candidates; `choosePacks` keeps the ones a probe confirmed.
 */
export function candidateGroups(
  packs: Pack[],
  ceiling = PACK_PRICE_CEILING,
  names: Record<string, string> = {},
  partnerMachines = true,
): Pack[][] {
  const eligible = packs.filter(
    (p) =>
      (partnerMachines || p.isPublic) &&
      p.price > 0 &&
      p.price <= ceiling &&
      !looksLikeTest(p.code, names[p.code]) &&
      p.tiers.every((t) => t.odds <= 0 || t.stock > 0),
  );
  const byPrice = new Map<number, Pack[]>();
  for (const p of eligible) byPrice.set(p.price, [...(byPrice.get(p.price) ?? []), p]);
  return [...byPrice.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, group]) =>
      group.sort(
        (a, b) =>
          Number(b.isPublic) - Number(a.isPublic) ||
          b.buybackPct - a.buybackPct ||
          categoryRank(a.name) - categoryRank(b.name) ||
          a.name.localeCompare(b.name) ||
          a.code.localeCompare(b.code),
      ),
    );
}

/** One pack per price: the first candidate of each price that a probe found rippable. Unknown means not offered. */
export function choosePacks(groups: Pack[][], rippable: ReadonlySet<string>): Pack[] {
  return groups.flatMap((group) => {
    const pick = group.find((p) => rippable.has(p.code));
    return pick ? [pick] : [];
  });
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
