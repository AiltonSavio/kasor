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
  /** The card's title: "SOL Perpetual", or a bet's question. */
  heading?: string;
  /** "Long" or "Short", a bet's pick, coloured by direction. */
  side?: { label: string; tone: "profit" | "loss" };
  leverage?: number;
  /** What the result is a return on: a trade's collateral, a bet's stake. */
  base?: bigint;
  /** Two figures under the PNL: where a trade opened and closed, a bet's stake and payout. */
  columns?: { label: string; value: string }[];
};

/** Which figure leads the card: the PNL in USDC, the return on what was put in, or both. */
export type ShareChoice = "pnl" | "roi" | "both";

export type ShareFigures = {
  title: string;
  side?: { label: string; tone: "profit" | "loss" };
  leverage?: string;
  /** The large figure. */
  hero: string;
  /** The figure under it, when both are shown. */
  sub?: string;
  tone: "profit" | "loss" | undefined;
  columns: { label: string; value: string }[];
};

/** USD micro-units or USDC base units as a plain figure: 58868480000 reads "58,868.48". */
function plain(micro: bigint): string {
  return formatCents(micro < 0n ? -micro : micro).slice(1);
}

/** A signed figure with a true minus sign, or none when it rounds to nothing. */
function signed(text: string, negative: boolean, zero: boolean): string {
  return zero ? text : `${negative ? "−" : "+"}${text}`;
}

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
  if (trade)
    return {
      kind: "trade",
      title: tradeTitle(trade),
      result: tradeResult(trade),
      practice: true,
      heading: `${trade.market} Perpetual`,
      side: trade.side === "long" ? { label: "Long", tone: "profit" } : { label: "Short", tone: "loss" },
      leverage: trade.leverage,
      base: trade.collateral,
      columns: [
        { label: "Entry Price", value: trade.entryPrice === undefined ? "—" : plain(trade.entryPrice) },
        { label: "Exit Price", value: trade.exitPrice === undefined ? "—" : plain(trade.exitPrice) },
      ],
    };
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
  const outcome = betOutcome(bet);
  return {
    kind: "bet",
    title: `${outcome.label} · ${title}`,
    result,
    practice: input.devnet && bet.kind === "stand-in",
    heading: title,
    side: { label: outcome.label, tone: outcome.tone === "loss" ? "loss" : "profit" },
    base: amount,
    columns: [
      { label: "Stake", value: plain(amount) },
      { label: "Payout", value: result === undefined ? "—" : plain(amount + result) },
    ],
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

/** The card's size: 16:9, which X shows whole in the timeline. */
export const SHARE_WIDTH = 1200;
export const SHARE_HEIGHT = 675;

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
  | "arc"
  | "fill"
  | "stroke"
  | "moveTo"
  | "lineTo"
  | "createLinearGradient"
> & { drawImage(image: CanvasImageSource, x: number, y: number, w: number, h: number): void };

export type ShareFonts = { sans: string; serif: string };
const FALLBACK_FONTS: ShareFonts = { sans: "system-ui, sans-serif", serif: "Georgia, serif" };

/** What one card shows: its words, and the lead figures when the result is known. */
export type ShareCardContent = { lines: ShareLines; figures: ShareFigures | undefined };

// Round 2, option C (design/ticket-43-share-card/options/C.png): the figures at the left, the Card's picture at the right,
// a footer band under a brass line.
const LEFT = 52;
const RIGHT = SHARE_WIDTH - 52;
const ART = { x: 790, y: 30, w: RIGHT - 790, h: 548 };
const TEXT_MAX = ART.x - 32 - LEFT;
const FOOT_LINE = 592;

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

/** "2026-11-30 19:02" in the viewer's own time. */
function stamp(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** A faint engraved rosette behind the figures, as a banknote's guilloche: fine looped lines in brass. */
function rosette(ctx: ShareContext, cx: number, cy: number, r: number) {
  ctx.strokeStyle = "rgba(201, 165, 92, 0.06)";
  ctx.lineWidth = 1;
  for (let k = 0; k < 16; k++) {
    const phase = (k * Math.PI) / 32;
    ctx.beginPath();
    for (let i = 0; i <= 720; i++) {
      const t = (i / 720) * Math.PI * 2;
      const rr = r * (0.55 + 0.45 * Math.cos(8 * t + phase));
      const x = cx + rr * Math.cos(t);
      const y = cy + rr * Math.sin(t);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

/** A dark red pill with its words: the tags that say what was not real money. */
function pill(ctx: ShareContext, text: string, x: number, top: number, font: string): number {
  ctx.font = font;
  const w = ctx.measureText(text).width + 32;
  ctx.beginPath();
  ctx.roundRect(x, top, w, 44, 22);
  ctx.fillStyle = SHARE_COLOURS.oxblood;
  ctx.fill();
  ctx.fillStyle = SHARE_COLOURS.oxbloodInk;
  ctx.textAlign = "center";
  ctx.fillText(text, x + w / 2, top + 30);
  ctx.textAlign = "left";
  return w;
}

/**
 * Draws a Rip + Trade card, Binance-style and wide for X: the market, side and leverage; the PNL large in green or red with the
 * ROI under it (or one of them, as picked); the entry and exit prices; the pulled Card and the Loan; the practice and devnet
 * tags; the Card's picture at the right; the Kasor seal, name and date in the footer.
 */
export function drawShareCard(
  ctx: ShareContext,
  content: ShareCardContent,
  options: { date: Date; art?: CanvasImageSource; seal?: CanvasImageSource; fonts?: ShareFonts },
): void {
  const { lines, figures } = content;
  const fonts = options.fonts ?? FALLBACK_FONTS;
  const sans = (weight: number) => (px: number) => `${weight} ${px}px ${fonts.sans}`;
  const serif = (px: number) => `400 ${px}px ${fonts.serif}`;

  const ground = ctx.createLinearGradient(0, 0, SHARE_WIDTH, SHARE_HEIGHT);
  ground.addColorStop(0, "#0d1218");
  ground.addColorStop(1, SHARE_COLOURS.ground);
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, SHARE_WIDTH, SHARE_HEIGHT);
  rosette(ctx, 640, 120, 190);
  ctx.beginPath();
  ctx.roundRect(2, 2, SHARE_WIDTH - 4, SHARE_HEIGHT - 4, 26);
  ctx.strokeStyle = SHARE_COLOURS.brass;
  ctx.lineWidth = 3;
  ctx.stroke();

  // The Card's picture, whole, at the right.
  const art = options.art as { width?: number; height?: number } | undefined;
  if (options.art && art?.width && art.height) {
    const scale = Math.min(ART.w / art.width, ART.h / art.height);
    const w = art.width * scale;
    const h = art.height * scale;
    ctx.drawImage(options.art, ART.x + (ART.w - w) / 2, ART.y + (ART.h - h) / 2, w, h);
  }

  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  let y: number;
  if (figures) {
    ctx.fillStyle = SHARE_COLOURS.ivory;
    ctx.fillText(fitText(ctx, figures.title, TEXT_MAX, sans(700), 44, 28), LEFT, 76);
    // the side and the leverage: "Long | 3x"
    let x = LEFT;
    ctx.font = sans(600)(32);
    if (figures.side) {
      ctx.fillStyle = toneColour(figures.side.tone);
      ctx.fillText(figures.side.label, x, 122);
      x += ctx.measureText(figures.side.label).width + 16;
    }
    if (figures.leverage) {
      ctx.fillStyle = SHARE_COLOURS.steel;
      if (figures.side) {
        ctx.fillText("|", x, 122);
        x += ctx.measureText("|").width + 16;
      }
      ctx.fillStyle = SHARE_COLOURS.ivory;
      ctx.fillText(figures.leverage, x, 122);
    }
    // the lead figure, its unit beside it
    const unit = figures.hero.endsWith(" USDC") ? "USDC" : undefined;
    const number = unit ? figures.hero.slice(0, -" USDC".length) : figures.hero;
    ctx.font = sans(800)(124);
    const unitRoom = unit ? 170 : 0;
    const hero = fitText(ctx, number, TEXT_MAX - unitRoom, sans(800), 124, 72);
    ctx.fillStyle = toneColour(figures.tone);
    ctx.fillText(hero, LEFT, 236);
    if (unit) {
      const after = LEFT + ctx.measureText(hero).width + 18;
      ctx.font = sans(700)(52);
      ctx.fillStyle = SHARE_COLOURS.ivory;
      ctx.fillText(unit, after, 236);
    }
    if (figures.sub) {
      ctx.font = sans(700)(52);
      ctx.fillStyle = toneColour(figures.tone);
      ctx.fillText(figures.sub, LEFT, 300);
    }
    // two figures in columns: where the trade opened and closed, or a bet's stake and payout
    figures.columns.slice(0, 2).forEach((col, i) => {
      const cx = LEFT + i * 360;
      ctx.font = sans(500)(28);
      ctx.fillStyle = SHARE_COLOURS.steel;
      ctx.fillText(ellipsize(ctx, col.label, 330), cx, 358);
      ctx.font = sans(700)(40);
      ctx.fillStyle = SHARE_COLOURS.ivory;
      ctx.fillText(ellipsize(ctx, col.value, 330), cx, 404);
    });
    y = 458;
  } else {
    // no result to show: what became of the slab leads
    ctx.fillStyle = SHARE_COLOURS.ivory;
    ctx.fillText(fitText(ctx, lines.lead, TEXT_MAX, serif, 96, 56), LEFT, 236);
    y = 330;
  }

  // the pulled Card and the Loan
  const pulled = lines.rows.find((r) => r.label === "Pulled")?.value;
  const borrowed = lines.rows.find((r) => r.label === "Borrowed")?.value;
  ctx.font = sans(500)(30);
  ctx.fillStyle = SHARE_COLOURS.ivory;
  if (pulled) {
    ctx.fillText(ellipsize(ctx, `Pulled ${pulled}`, TEXT_MAX), LEFT, y);
    y += 42;
  }
  const loan = figures
    ? [borrowed && `Borrowed ${borrowed}`, lines.lead]
    : [borrowed && `Borrowed ${borrowed}`];
  const loanLine = loan.filter(Boolean).join(" · ");
  if (loanLine) {
    ctx.fillText(ellipsize(ctx, loanLine, TEXT_MAX), LEFT, y);
    y += 22;
  }
  let px = LEFT;
  for (const tag of lines.tags) px += pill(ctx, tag, px, y, sans(600)(24)) + 12;

  // the footer band: a brass line, the seal and the name, the date
  ctx.beginPath();
  ctx.moveTo(LEFT, FOOT_LINE);
  ctx.lineTo(RIGHT, FOOT_LINE);
  ctx.strokeStyle = SHARE_COLOURS.brass;
  ctx.lineWidth = 2;
  ctx.stroke();
  if (options.seal) ctx.drawImage(options.seal, LEFT, FOOT_LINE + 20, 44, 44);
  ctx.font = serif(46);
  ctx.fillStyle = SHARE_COLOURS.ivory;
  ctx.fillText(PRODUCT_NAME, LEFT + (options.seal ? 58 : 0), FOOT_LINE + 58);
  ctx.font = sans(500)(28);
  ctx.textAlign = "right";
  ctx.fillText(stamp(options.date), RIGHT, FOOT_LINE + 56);
  ctx.textAlign = "left";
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

/**
 * The card's lead figures, Binance-style: the PNL in USDC and the return on what was put in (a trade's collateral, a bet's
 * stake), one or both as the Player picks, with the title, the side and two figures under them. None while the result is
 * unknown.
 */
export function shareFigures(venue: ShareVenue, choice: ShareChoice): ShareFigures | undefined {
  if (venue.result === undefined || !venue.heading) return undefined;
  const result = venue.result;
  const tone = resultTone(result);
  const pnlText = formatCents(result < 0n ? -result : result).slice(1);
  const pnl = `${signed(pnlText, result < 0n, tone === undefined)} USDC`;
  let roi: string | undefined;
  if (venue.base !== undefined && venue.base > 0n) {
    const bps = (result * 10_000n) / venue.base;
    const abs = bps < 0n ? -bps : bps;
    roi = `${signed(`${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`, bps < 0n, bps === 0n)}%`;
  }
  const hero = choice === "roi" && roi ? roi : pnl;
  return {
    title: venue.heading,
    ...(venue.side ? { side: venue.side } : {}),
    ...(venue.leverage ? { leverage: `${venue.leverage}x` } : {}),
    hero,
    sub: choice === "both" ? roi : undefined,
    tone,
    columns: venue.columns ?? [],
  };
}
