import { PRODUCT_NAME } from "./brand";
import { formatCents } from "./money";
import { betOutcome } from "./predict/outcome";
import { betSummary, type StoredBet } from "./predict/store";
import type { BetRead } from "./predictRun";
import { resultTone, signedResult, tradeResult, tradeTitle } from "./receiptText";
import type { SimulatedTrade } from "./trade";

/** The trade or bet the Loan paid for, as a Rip + Trade card shows it. */
export type ShareVenue = {
  kind: "trade" | "bet";
  /** "SOL Long 3x", or a bet's pick and question: "YES · Will SOL close above $200?". */
  title: string;
  /** USDC base units won (positive) or lost (negative); undefined while it is open or unread. */
  result: bigint | undefined;
  /** A practice trade or bet: no money moved, and the card says so. */
  practice: boolean;
};

/**
 * The trade or bet a receipt remembers, as the card's row. A trade is practice on every network in this version; a bet is
 * practice when it is devnet's stand-in. A bet's result is what it paid above its stake, or the stake it lost.
 */
export function venueOf(input: {
  trade?: SimulatedTrade;
  bet?: StoredBet;
  read?: BetRead;
  devnet: boolean;
}): ShareVenue | undefined {
  const { trade, bet } = input;
  if (trade) return { kind: "trade", title: tradeTitle(trade), result: tradeResult(trade), practice: true };
  if (!bet || bet.kind === "failed") return undefined;
  const { amount, title } = betSummary(bet);
  const state = input.read?.state;
  const result =
    state?.kind === "won"
      ? state.payoutMicro - amount
      : state?.kind === "lost"
        ? -amount
        : state?.kind === "cancelled"
          ? 0n
          : undefined;
  return {
    kind: "bet",
    title: `${betOutcome(bet).label} · ${title}`,
    result,
    practice: input.devnet && bet.kind === "stand-in",
  };
}

/** What a closed Loan's receipt knows, for the card the Player shares. */
export type ShareFacts = {
  /** The Card's name as the app shows it (`useCardNames`). */
  cardName: string;
  /** The Loan's principal; undefined when this browser does not remember it. */
  borrowed: bigint | undefined;
  /** The borrow fee paid on it, taken from the profit; without it no profit is claimed. */
  fee?: bigint;
  outcome: { kind: "kept" } | { kind: "sold"; price: bigint };
  venue?: ShareVenue;
  devnet: boolean;
};

export type ShareRow = { label: string; value: string; tone?: "profit" | "loss" };

/** The card's words: one headline, the rows under it, and the tags that say what was not real money. */
export type ShareLines = {
  /** The whole headline, for the image's alt text and the shared post. */
  headline: string;
  /** The headline in two parts, as drawn: what became of the slab, then the profit in green. */
  lead: string;
  gain?: string;
  tone: "profit" | "loss" | undefined;
  rows: ShareRow[];
  tags: string[];
};

/**
 * The words of a Rip + Trade card. The profit is the trade's or bet's result less the borrow fee, and is claimed only when the
 * fee is known and the profit is at least a cent; a practice result says "practice profit", and the tags name practice and devnet, so the card never passes
 * for real money.
 */
export function shareLines(facts: ShareFacts): ShareLines {
  const { venue } = facts;
  // without the fee the profit could be overstated, so none is claimed
  const profit =
    venue?.result === undefined || facts.fee === undefined ? undefined : venue.result - facts.fee;
  const gained = profit !== undefined && resultTone(profit) === "profit";
  const lead =
    facts.outcome.kind === "kept" ? "Kept the slab" : `Sold the slab for ${formatCents(facts.outcome.price)}`;
  const gain =
    gained && profit !== undefined
      ? `+ ${formatCents(profit)} ${venue?.practice ? "practice profit" : "profit"}`
      : undefined;

  const rows: ShareRow[] = [{ label: "Pulled", value: facts.cardName }];
  if (facts.borrowed !== undefined) rows.push({ label: "Borrowed", value: formatCents(facts.borrowed) });
  if (venue) {
    const tone = venue.result === undefined ? undefined : resultTone(venue.result);
    rows.push({
      label: venue.title,
      value: venue.result === undefined ? "Open" : signedResult(venue.result),
      ...(tone ? { tone } : {}),
    });
  }

  const tags: string[] = [];
  if (venue?.practice) tags.push(venue.kind === "trade" ? "Practice trade" : "Practice bet");
  if (facts.devnet) tags.push("Devnet");
  return {
    headline: gain ? `${lead} ${gain}` : lead,
    lead,
    ...(gain ? { gain } : {}),
    tone: gained ? "profit" : undefined,
    rows,
    tags,
  };
}

/** The card's size: X's large-image ratio (1.91:1), sharp on a phone and a desktop. */
export const SHARE_WIDTH = 1200;
export const SHARE_HEIGHT = 630;

/** The app's colours as in globals.css, fixed here so the card looks the same in every browser and in tests. */
export const SHARE_COLOURS = {
  ground: "#07090c",
  glass: "#11161c",
  steel: "#9db1c6",
  ivory: "#f4efe4",
  brass: "#c9a55c",
  brassPale: "#e6c98a",
  hairline: "rgba(157, 177, 198, 0.18)",
  profit: "#3ddc84",
  loss: "#ff5d5d",
  oxblood: "#3b1a18",
  oxbloodInk: "#f1b8af",
} as const;

/** The part of a 2D canvas context the card is drawn with. */
export type ShareContext = Pick<
  CanvasRenderingContext2D,
  | "font"
  | "fillStyle"
  | "strokeStyle"
  | "textAlign"
  | "textBaseline"
  | "lineWidth"
  | "measureText"
  | "fillText"
  | "fillRect"
  | "beginPath"
  | "roundRect"
  | "fill"
  | "stroke"
  | "moveTo"
  | "lineTo"
  | "save"
  | "restore"
  | "createLinearGradient"
> & { drawImage(image: CanvasImageSource, x: number, y: number, w: number, h: number): void };

export type ShareFonts = { sans: string; serif: string };
const FALLBACK_FONTS: ShareFonts = { sans: "system-ui, sans-serif", serif: "Georgia, serif" };

const MARGIN = 56;
const FRAME = { x: MARGIN, y: MARGIN, w: 360, h: SHARE_HEIGHT - 2 * MARGIN };
const LEFT = FRAME.x + FRAME.w + MARGIN;
const RIGHT = SHARE_WIDTH - MARGIN;
const COLUMN = RIGHT - LEFT;

/** The text, cut at the last character that fits with "…" after it. */
function ellipsize(ctx: ShareContext, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut.trimEnd()}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** Sets the largest font from `start` down to `min` px at which the text fits, and returns the text, cut if it still does not. */
function fitText(
  ctx: ShareContext,
  text: string,
  maxWidth: number,
  font: (px: number) => string,
  start: number,
  min: number,
) {
  let px = start;
  ctx.font = font(px);
  while (px > min && ctx.measureText(text).width > maxWidth) {
    px -= 2;
    ctx.font = font(px);
  }
  return ellipsize(ctx, text, maxWidth);
}

const toneColour = (tone: "profit" | "loss" | undefined) =>
  tone === "profit" ? SHARE_COLOURS.profit : tone === "loss" ? SHARE_COLOURS.loss : SHARE_COLOURS.ivory;

/**
 * Draws a Rip + Trade card: the Card's picture in a brass frame at the left; at the right the brand and the tags, the headline,
 * the rows, and the address of the app.
 */
export function drawShareCard(
  ctx: ShareContext,
  lines: ShareLines,
  options: { site: string; art?: CanvasImageSource; fonts?: ShareFonts },
): void {
  const fonts = options.fonts ?? FALLBACK_FONTS;
  const sans = (weight: number) => (px: number) => `${weight} ${px}px ${fonts.sans}`;
  const serif = (px: number) => `400 ${px}px ${fonts.serif}`;

  const ground = ctx.createLinearGradient(0, 0, SHARE_WIDTH, SHARE_HEIGHT);
  ground.addColorStop(0, "#0d1218");
  ground.addColorStop(1, SHARE_COLOURS.ground);
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, SHARE_WIDTH, SHARE_HEIGHT);

  // The frame, and the picture fitted inside it whole.
  ctx.beginPath();
  ctx.roundRect(FRAME.x, FRAME.y, FRAME.w, FRAME.h, 18);
  ctx.fillStyle = SHARE_COLOURS.glass;
  ctx.fill();
  ctx.strokeStyle = SHARE_COLOURS.brass;
  ctx.lineWidth = 2;
  ctx.stroke();
  const art = options.art as { width?: number; height?: number } | undefined;
  if (options.art && art?.width && art.height) {
    const pad = 18;
    const scale = Math.min((FRAME.w - 2 * pad) / art.width, (FRAME.h - 2 * pad) / art.height);
    const w = art.width * scale;
    const h = art.height * scale;
    ctx.drawImage(options.art, FRAME.x + (FRAME.w - w) / 2, FRAME.y + (FRAME.h - h) / 2, w, h);
  }

  ctx.textBaseline = "alphabetic";
  // The brand at the left of the top line, the tags as pills at its right.
  ctx.textAlign = "left";
  ctx.font = sans(700)(26);
  ctx.fillStyle = SHARE_COLOURS.brass;
  ctx.fillText(PRODUCT_NAME.toUpperCase(), LEFT, 100);
  ctx.font = sans(600)(18);
  let right = RIGHT;
  for (const tag of [...lines.tags].reverse()) {
    const w = ctx.measureText(tag).width + 28;
    ctx.beginPath();
    ctx.roundRect(right - w, 72, w, 38, 19);
    ctx.fillStyle = SHARE_COLOURS.oxblood;
    ctx.fill();
    ctx.fillStyle = SHARE_COLOURS.oxbloodInk;
    ctx.textAlign = "center";
    ctx.fillText(tag, right - w / 2, 97);
    right -= w + 10;
  }

  // The headline: what became of the slab, then the profit in green.
  ctx.textAlign = "left";
  ctx.fillStyle = SHARE_COLOURS.ivory;
  ctx.fillText(fitText(ctx, lines.lead, COLUMN, serif, 72, 44), LEFT, 196);
  if (lines.gain) {
    ctx.fillStyle = SHARE_COLOURS.profit;
    ctx.fillText(fitText(ctx, lines.gain, COLUMN, serif, 60, 40), LEFT, 264);
  }

  // The rows: a label at the left, its value at the right, a hairline above each.
  // without a profit line the rows move up under the headline
  const top = lines.gain ? 356 : 296;
  lines.rows.forEach((row, i) => {
    const y = top + i * 64;
    ctx.beginPath();
    ctx.moveTo(LEFT, y - 40);
    ctx.lineTo(RIGHT, y - 40);
    ctx.strokeStyle = SHARE_COLOURS.hairline;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.font = sans(500)(24);
    const label = ellipsize(ctx, row.label, COLUMN * 0.62);
    const labelWidth = ctx.measureText(label).width;
    ctx.textAlign = "left";
    ctx.fillStyle = SHARE_COLOURS.steel;
    ctx.fillText(label, LEFT, y);
    ctx.font = sans(600)(28);
    ctx.textAlign = "right";
    ctx.fillStyle = toneColour(row.tone);
    ctx.fillText(ellipsize(ctx, row.value, COLUMN - labelWidth - 32), RIGHT, y);
  });

  // The address of the app at the foot.
  ctx.textAlign = "left";
  ctx.font = sans(600)(22);
  ctx.fillStyle = SHARE_COLOURS.brassPale;
  ctx.fillText(ellipsize(ctx, options.site, COLUMN), LEFT, FRAME.y + FRAME.h);
}

/**
 * A closed Loan's facts for its card. The borrow fee is what was repaid above the principal: for a repayment the amount paid,
 * for a sale the price less what the Player received. Without the principal neither the fee nor the amount borrowed is known.
 */
export function closedFacts(input: {
  cardName: string;
  principal?: bigint;
  end: { kind: "repaid"; repaid: bigint } | { kind: "sold"; price: bigint; received: bigint };
  venue?: ShareVenue;
  devnet: boolean;
}): ShareFacts {
  const { principal, end } = input;
  const repaid = end.kind === "repaid" ? end.repaid : end.price - end.received;
  const fee = principal !== undefined && repaid >= principal ? repaid - principal : undefined;
  return {
    cardName: input.cardName,
    borrowed: principal,
    ...(fee !== undefined ? { fee } : {}),
    outcome: end.kind === "repaid" ? { kind: "kept" } : { kind: "sold", price: end.price },
    ...(input.venue ? { venue: input.venue } : {}),
    devnet: input.devnet,
  };
}
