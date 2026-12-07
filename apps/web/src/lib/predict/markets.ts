import { feedText, showsNeverShown } from "../playerWords";
import { inBand } from "./band";
import { type PredictKind, shownForLoan } from "./rule";
import { ROUNDS_ENABLED } from "./switches";

export const MAX_CHOICES = 6;

const MIN_OPTIONS = 2;
const MIN_ORDER = 5_000_000n;
const ROUND_MAX_ORDER = 250_000_000n;

export type PredictOption = {
  marketId: string;
  label: string;
  yesPriceUsd: bigint | null;
  noPriceUsd: bigint | null;
  closeTime: bigint;
};

export type PredictChoice = {
  eventId: string;
  title: string;
  kind: PredictKind;
  closeTime: bigint;
  options: PredictOption[];
  fill: "keeper" | "instant";
  minOrder: bigint;
  maxOrder: bigint | null;
};

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" ? (v as Raw) : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const int = (v: unknown): bigint | undefined => {
  if (typeof v === "number" && Number.isFinite(v)) return BigInt(Math.trunc(v));
  if (typeof v === "string" && /^\d+$/.test(v)) return BigInt(v);
  return undefined;
};
const price = (v: unknown): bigint | null => {
  const n = int(v);
  return n !== undefined && n > 0n ? n : null;
};

function optionOf(market: Raw, kind: PredictKind): PredictOption | undefined {
  const marketId = str(market.marketId);
  const closeTime = int(market.closeTime);
  if (!marketId || closeTime === undefined) return undefined;
  const pricing = obj(market.pricing);
  const yes = price(pricing?.buyYesPriceUsd);
  const no = price(pricing?.buyNoPriceUsd);
  const yesPriceUsd = kind === "round" ? yes : yes !== null && inBand(yes) ? yes : null;
  const noPriceUsd = kind === "round" ? no : no !== null && inBand(no) ? no : null;
  if (kind !== "round" && yesPriceUsd === null && noPriceUsd === null) return undefined;
  return { marketId, label: feedText(str(market.title) ?? marketId), yesPriceUsd, noPriceUsd, closeTime };
}

function soonest(options: PredictOption[]): bigint {
  let first = options[0].closeTime;
  for (const o of options) if (o.closeTime < first) first = o.closeTime;
  return first;
}

export function isShortSeries(event: Raw): boolean {
  const tags = Array.isArray(event.tags) ? event.tags : [];
  if (tags.some((t) => typeof t === "string" && /^\d+[mh]$/i.test(t))) return true;
  const slug = str(obj(event.metadata)?.slug) ?? "";
  return /(^|-)updown(-|$)/.test(slug);
}

const PRICE_TAG = "crypto-prices";
const NOT_A_PRICE_TAGS = ["pre-market", "public-sales", "token-launch", "stablecoins", "protocol-risk"];
const ASSET = "(?:bitcoin|btc|ethereum|eth|solana|sol|xrp|bnb|dogecoin|doge|hyperliquid|hype)";
const PRICE_TITLE = new RegExp(
  `^(?:what price will ${ASSET} hit|${ASSET} (?:above|price on|up or down))\\b`,
  "i",
);

export function isCryptoPriceEvent(event: Raw): boolean {
  const tags = Array.isArray(event.tags) ? event.tags.filter((t): t is string => typeof t === "string") : [];
  if (tags.some((t) => NOT_A_PRICE_TAGS.includes(t))) return false;
  if (tags.includes(PRICE_TAG)) return true;
  return PRICE_TITLE.test((str(obj(event.metadata)?.title) ?? "").trim());
}

function kindOf(
  event: Raw,
  market: Raw,
  now: bigint,
  rounds: boolean,
  shortSeries: boolean,
): PredictKind | undefined {
  if (market.status !== "open") return undefined;
  if (market.provider === "bisonfi") {
    if (!rounds) return undefined;
    const openTime = int(market.openTime);
    return market.tradable === true && openTime !== undefined && openTime <= now ? "round" : undefined;
  }
  if (market.provider !== "polymarket" || (isShortSeries(event) && !shortSeries)) return undefined;
  if (event.category === "sports") return market.sportsMarketType === "moneyline" ? "sports" : undefined;
  if (event.category === "crypto")
    return market.sportsMarketType || !isCryptoPriceEvent(event) ? undefined : "crypto";
  return undefined;
}

export function selectChoices(
  events: unknown[],
  input: { now: bigint; deadline: bigint; rounds?: boolean; gap?: bigint; shortSeries?: boolean },
): PredictChoice[] {
  return choicesFor(events, input);
}

/** Wallet-funded events have no Loan Deadline and only use the Polymarket venue. */
export function walletChoices(events: unknown[], now: bigint): PredictChoice[] {
  return choicesFor(events, { now, rounds: false });
}

function choicesFor(
  events: unknown[],
  input: { now: bigint; deadline?: bigint; rounds?: boolean; gap?: bigint; shortSeries?: boolean },
): PredictChoice[] {
  const choices: PredictChoice[] = [];
  for (const raw of events) {
    const event = obj(raw);
    if (!event) continue;
    const eventId = str(event.eventId);
    if (!eventId) continue;
    const byKind = new Map<PredictKind, PredictOption[]>();
    const markets = Array.isArray(event.markets) ? event.markets : [];
    for (const m of markets) {
      const market = obj(m);
      if (!market) continue;
      const kind = kindOf(
        event,
        market,
        input.now,
        input.rounds ?? ROUNDS_ENABLED,
        input.shortSeries ?? false,
      );
      if (!kind) continue;
      const option = optionOf(market, kind);
      if (!option) continue;
      if (
        option.closeTime <= input.now ||
        (input.deadline !== undefined &&
          !shownForLoan({
            kind,
            closeTime: option.closeTime,
            now: input.now,
            deadline: input.deadline,
            gap: input.gap,
          }))
      )
        continue;
      byKind.set(kind, [...(byKind.get(kind) ?? []), option]);
    }
    for (const [kind, options] of byKind) {
      if (options.length < MIN_OPTIONS) continue;
      const closeTime = soonest(options);
      const title = feedText(str(obj(event.metadata)?.title) ?? eventId);
      if (showsNeverShown(title) || options.some((o) => showsNeverShown(o.label))) continue;
      choices.push({
        eventId,
        title,
        kind,
        closeTime,
        options,
        fill: kind === "round" ? "instant" : "keeper",
        minOrder: MIN_ORDER,
        maxOrder: kind === "round" ? ROUND_MAX_ORDER : null,
      });
    }
  }
  choices.sort((a, b) =>
    a.closeTime < b.closeTime
      ? -1
      : a.closeTime > b.closeTime
        ? 1
        : a.eventId < b.eventId
          ? -1
          : a.eventId > b.eventId
            ? 1
            : 0,
  );
  return choices.slice(0, MAX_CHOICES);
}
