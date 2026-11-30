import { describe, expect, it } from "vitest";
import type { StoredBet } from "@/lib/predict/store";
import type { BetRead } from "@/lib/predictRun";
import {
  closedFacts,
  drawShareCard,
  SHARE_COLOURS,
  SHARE_HEIGHT,
  SHARE_WIDTH,
  shareFigures,
  shareLines,
  venueOf,
} from "@/lib/shareCard";

const USDC = 1_000_000n;

describe("the words on a Rip + Trade card", () => {
  it("says the Player kept the slab and the profit after the borrow fee", () => {
    // Ana borrowed $20, her SOL Long 3x made $2.00, the 1% fee was $0.20: she kept the Card and $1.80.
    const lines = shareLines({
      cardName: "Charizard ex 199/165 PSA 10",
      borrowed: 20n * USDC,
      fee: 200_000n,
      outcome: { kind: "kept" },
      venue: { kind: "trade", title: "SOL Long 3x", result: 2n * USDC, practice: false },
      devnet: false,
    });
    expect(lines.headline).toBe("Kept the slab + $1.80 profit");
    expect(lines.tone).toBe("profit");
    expect(lines.rows).toEqual([
      { label: "Pulled", value: "Charizard ex 199/165 PSA 10" },
      { label: "Borrowed", value: "$20.00" },
      { label: "SOL Long 3x", value: "+$2.00", tone: "profit" },
    ]);
    expect(lines.tags).toEqual([]);
  });

  it("claims no profit when the trade did not cover the fee", () => {
    const lines = shareLines({
      cardName: "Pikachu",
      borrowed: 20n * USDC,
      fee: 200_000n,
      outcome: { kind: "kept" },
      venue: { kind: "trade", title: "SOL Short 2x", result: -4_870_000n, practice: false },
      devnet: false,
    });
    expect(lines.headline).toBe("Kept the slab");
    expect(lines.tone).toBeUndefined();
    expect(lines.rows[2]).toEqual({ label: "SOL Short 2x", value: "−$4.87", tone: "loss" });
  });

  it("says what a sold slab fetched, and the profit when there was one", () => {
    const lines = shareLines({
      cardName: "Luffy",
      borrowed: 30n * USDC,
      fee: 300_000n,
      outcome: { kind: "sold", price: 40n * USDC },
      venue: { kind: "trade", title: "SOL Long 10x", result: 5n * USDC, practice: false },
      devnet: false,
    });
    expect(lines.headline).toBe("Sold the slab for $40.00 + $4.70 profit");
    const flat = shareLines({
      cardName: "Luffy",
      borrowed: 30n * USDC,
      outcome: { kind: "sold", price: 40n * USDC },
      devnet: false,
    });
    expect(flat.headline).toBe("Sold the slab for $40.00");
    expect(flat.rows.map((r) => r.label)).toEqual(["Pulled", "Borrowed"]);
  });

  it("marks a practice trade and devnet, so the card never passes for real money", () => {
    const lines = shareLines({
      cardName: "Pikachu",
      borrowed: 20n * USDC,
      fee: 200_000n,
      outcome: { kind: "kept" },
      venue: { kind: "trade", title: "SOL Long 3x", result: 2n * USDC, practice: true },
      devnet: true,
    });
    expect(lines.headline).toBe("Kept the slab + $1.80 practice profit");
    expect(lines.tags).toEqual(["Practice trade", "Devnet"]);
  });

  it("writes a bet as its pick and question, with what it won or lost", () => {
    const won = shareLines({
      cardName: "Pikachu",
      borrowed: 10n * USDC,
      fee: 0n,
      outcome: { kind: "kept" },
      venue: { kind: "bet", title: "YES · Will SOL close above $200?", result: 6n * USDC, practice: false },
      devnet: false,
    });
    expect(won.headline).toBe("Kept the slab + $6.00 profit");
    expect(won.rows[2]).toEqual({
      label: "YES · Will SOL close above $200?",
      value: "+$6.00",
      tone: "profit",
    });
    const open = shareLines({
      cardName: "Pikachu",
      borrowed: 10n * USDC,
      outcome: { kind: "kept" },
      venue: { kind: "bet", title: "NO · Rain?", result: undefined, practice: true },
      devnet: true,
    });
    expect(open.headline).toBe("Kept the slab");
    expect(open.rows[2]).toEqual({ label: "NO · Rain?", value: "Open" });
    expect(open.tags).toEqual(["Practice bet", "Devnet"]);
  });

  it("claims no profit when the borrow fee is not known, so the profit is never overstated", () => {
    // a sold bet's Loan: this browser does not remember the principal, so the fee cannot be taken off
    const lines = shareLines({
      cardName: "Pikachu",
      borrowed: undefined,
      outcome: { kind: "sold", price: 40n * USDC },
      venue: { kind: "bet", title: "YES · Rain?", result: 6n * USDC, practice: false },
      devnet: false,
    });
    expect(lines.headline).toBe("Sold the slab for $40.00");
    expect(lines.rows[1]).toEqual({ label: "YES · Rain?", value: "+$6.00", tone: "profit" });
  });

  it("leaves out what this browser does not know", () => {
    const lines = shareLines({
      cardName: "Pikachu",
      borrowed: undefined,
      outcome: { kind: "kept" },
      devnet: false,
    });
    expect(lines.headline).toBe("Kept the slab");
    expect(lines.rows).toEqual([{ label: "Pulled", value: "Pikachu" }]);
  });
});

/** A 2D context that records what is drawn; text is as wide as 0.55 em per character. */
function recordingContext() {
  const texts: {
    text: string;
    x: number;
    y: number;
    width: number;
    align: string;
    fill: string;
    font: string;
  }[] = [];
  const images: { x: number; y: number; w: number; h: number }[] = [];
  const ctx = {
    font: "10px sans-serif",
    fillStyle: "#000" as string | CanvasGradient,
    strokeStyle: "#000" as string | CanvasGradient,
    textAlign: "left" as CanvasTextAlign,
    textBaseline: "alphabetic" as CanvasTextBaseline,
    lineWidth: 1,
    measureText(text: string) {
      const px = Number(/(\d+(?:\.\d+)?)px/.exec(ctx.font)?.[1] ?? 10);
      return { width: text.length * px * 0.55 } as TextMetrics;
    },
    arc() {},
    fillText(text: string, x: number, y: number) {
      const width = ctx.measureText(text).width;
      texts.push({ text, x, y, width, align: ctx.textAlign, fill: String(ctx.fillStyle), font: ctx.font });
    },
    drawImage(_img: unknown, x: number, y: number, w: number, h: number) {
      images.push({ x, y, w, h });
    },
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    roundRect() {},
    fill() {},
    stroke() {},
    moveTo() {},
    lineTo() {},
    save() {},
    restore() {},
    clip() {},
    createLinearGradient: () => ({ addColorStop() {} }) as unknown as CanvasGradient,
  };
  /** Where a text's left and right edges are, whatever its alignment. */
  const box = (t: (typeof texts)[number]) =>
    t.align === "right"
      ? [t.x - t.width, t.x]
      : t.align === "center"
        ? [t.x - t.width / 2, t.x + t.width / 2]
        : [t.x, t.x + t.width];
  return { ctx, texts, images, box };
}

describe("drawing a Rip + Trade card (round 2, option C: wide for X)", () => {
  const trade = {
    simulated: true as const,
    card: "Card1111",
    loanNumber: 1n,
    market: "SOL" as const,
    side: "long" as const,
    leverage: 3,
    collateral: 20n * USDC,
    status: "closed" as const,
    requestedAt: 0,
    entryPrice: 71_370_000n,
    exitPrice: 73_750_000n,
  };
  const facts = (over: Partial<Parameters<typeof shareLines>[0]> = {}) => ({
    cardName: "2026 #NA Don!! Card PSA 9",
    borrowed: 20n * USDC,
    fee: 200_000n,
    outcome: { kind: "kept" as const },
    venue: venueOf({ trade, devnet: true }),
    devnet: true,
    ...over,
  });
  const card = (choice: "pnl" | "roi" | "both" = "both", over = {}) => {
    const f = facts(over);
    return { lines: shareLines(f), figures: f.venue ? shareFigures(f.venue, choice) : undefined };
  };
  const date = new Date(2026, 10, 30, 19, 2);

  it("is 16:9, the size X shows whole in the timeline", () => {
    expect(SHARE_WIDTH / SHARE_HEIGHT).toBeCloseTo(16 / 9, 2);
  });

  it("leads with the PNL in large green type, the ROI under it, then the prices, the Card and the tags", () => {
    const { ctx, texts, box } = recordingContext();
    drawShareCard(ctx, card(), { date });
    const drawn = texts.map((t) => t.text);
    for (const word of [
      "SOL Perpetual",
      "Long",
      "3x",
      "+2.00",
      "USDC",
      "+10.00%",
      "Entry Price",
      "71.37",
      "Exit Price",
      "73.75",
      "Pulled 2026 #NA Don!! Card PSA 9",
      "Borrowed $20.00 · Kept the slab",
      "Practice trade",
      "Devnet",
      "Kasor",
      "2026-11-30 19:02",
    ])
      expect(drawn, word).toContain(word);
    const size = (t: (typeof texts)[number]) => Number(/(\d+)px/.exec(t.font)?.[1]);
    const hero = texts.find((t) => t.text === "+2.00");
    expect(hero?.fill).toBe(SHARE_COLOURS.profit);
    for (const t of texts)
      if (t !== hero) expect(size(t), t.text).toBeLessThan(size(hero as (typeof texts)[number]));
    expect(texts.find((t) => t.text === "+10.00%")?.fill).toBe(SHARE_COLOURS.profit);
    expect(texts.find((t) => t.text === "Long")?.fill).toBe(SHARE_COLOURS.profit);
    for (const t of texts) {
      const [left, right] = box(t);
      expect(left, t.text).toBeGreaterThanOrEqual(0);
      expect(right, t.text).toBeLessThanOrEqual(SHARE_WIDTH);
      expect(t.y, t.text).toBeLessThanOrEqual(SHARE_HEIGHT);
    }
  });

  it("keeps the words clear of the Card's picture at the right", () => {
    const { ctx, texts, images, box } = recordingContext();
    drawShareCard(ctx, card(), { date, art: { width: 600, height: 1000 } as CanvasImageSource });
    const art = images.find((i) => i.h / i.w > 1.5);
    expect(art).toBeDefined();
    expect(art?.h && art.w ? art.h / art.w : 0).toBeCloseTo(1000 / 600, 2);
    expect((art?.x ?? 0) + (art?.w ?? 0)).toBeLessThanOrEqual(SHARE_WIDTH);
    const footerTop = Math.max(...texts.filter((t) => t.text === "Kasor").map((t) => t.y)) - 60;
    for (const t of texts.filter((t) => t.y < footerTop))
      expect(box(t)[1], t.text).toBeLessThanOrEqual(art?.x ?? 0);
  });

  it("draws a loss in red with a true minus sign", () => {
    const { ctx, texts } = recordingContext();
    drawShareCard(
      ctx,
      card("both", { venue: venueOf({ trade: { ...trade, side: "short" as const }, devnet: true }) }),
      {
        date,
      },
    );
    expect(texts.find((t) => t.text === "−2.00")?.fill).toBe(SHARE_COLOURS.loss);
    expect(texts.find((t) => t.text === "Short")?.fill).toBe(SHARE_COLOURS.loss);
  });

  it("leads with the ROI alone when the Player picks it, and with the PNL alone likewise", () => {
    const roi = recordingContext();
    drawShareCard(roi.ctx, card("roi"), { date });
    expect(roi.texts.map((t) => t.text)).toContain("+10.00%");
    expect(roi.texts.map((t) => t.text)).not.toContain("USDC");
    const pnl = recordingContext();
    drawShareCard(pnl.ctx, card("pnl"), { date });
    expect(pnl.texts.map((t) => t.text)).toContain("+2.00");
    expect(pnl.texts.map((t) => t.text)).not.toContain("+10.00%");
  });

  it("leads with what became of the slab when there is no result to show", () => {
    const { ctx, texts } = recordingContext();
    drawShareCard(ctx, card("both", { venue: undefined }), { date });
    const drawn = texts.map((t) => t.text);
    expect(drawn).toContain("Kept the slab");
    expect(drawn).toContain("Borrowed $20.00");
    expect(drawn).not.toContain("USDC");
  });

  it("cuts a long title or Card name with an ellipsis rather than running into the picture", () => {
    const { ctx, texts, box } = recordingContext();
    const long = card("both", {
      cardName: "Monkey D. Luffy Gear 5 Alternate Art Super Rare Special Parallel Manga Signed Edition 2026",
    });
    drawShareCard(ctx, long, { date, art: { width: 600, height: 1000 } as CanvasImageSource });
    const pulled = texts.find((t) => t.text.startsWith("Pulled"));
    expect(pulled?.text.endsWith("…")).toBe(true);
    expect(box(pulled as (typeof texts)[number])[1]).toBeLessThan(SHARE_WIDTH * 0.66);
  });
});

describe("the trade or bet a receipt remembers, as the card's row", () => {
  const trade = {
    simulated: true as const,
    card: "Card1111",
    loanNumber: 1n,
    market: "SOL" as const,
    side: "long" as const,
    leverage: 3,
    collateral: 20n * USDC,
    status: "closed" as const,
    requestedAt: 0,
    entryPrice: 100n * USDC,
    exitPrice: 110n * USDC,
  };

  it("a closed trade: its title, its result and always practice", () => {
    // $20 at 3x is a $60 position; SOL went from $100 to $110, 10%: +$6.00.
    expect(venueOf({ trade, devnet: false })).toMatchObject({
      kind: "trade",
      title: "SOL Long 3x",
      result: 6n * USDC,
      practice: true,
    });
    expect(venueOf({ trade: { ...trade, exitPrice: undefined }, devnet: false })?.result).toBeUndefined();
  });

  it("a bet: its pick and question, what it won above the stake or the stake it lost", () => {
    const bet = {
      kind: "stand-in" as const,
      card: "Card1111",
      loanNumber: 1n,
      owner: "Owner",
      title: "Will SOL close above $200?",
      label: "YES",
      amount: 10n * USDC,
      bet: { isYes: true, closeTime: 0n },
    } as unknown as StoredBet;
    const won = { state: { kind: "won", payoutMicro: 16n * USDC, claim: "claimed" } } as unknown as BetRead;
    const lost = { state: { kind: "lost" } } as unknown as BetRead;
    expect(venueOf({ bet, read: won, devnet: true })).toMatchObject({
      kind: "bet",
      title: "YES · Will SOL close above $200?",
      result: 6n * USDC,
      practice: true,
    });
    expect(venueOf({ bet, read: lost, devnet: false })).toMatchObject({
      result: -10n * USDC,
      practice: false,
    });
    expect(venueOf({ bet, devnet: false })?.result).toBeUndefined();
    expect(venueOf({ bet: { kind: "failed" } as StoredBet, devnet: false })).toBeUndefined();
  });
});

describe("a closed Loan's facts for its card", () => {
  it("takes the borrow fee from what was repaid above the principal", () => {
    // Ben borrowed $20 and repaid $20.20: the fee was $0.20.
    expect(
      closedFacts({
        cardName: "Pikachu",
        principal: 20n * USDC,
        end: { kind: "repaid", repaid: 20_200_000n },
        devnet: false,
      }),
    ).toEqual({
      cardName: "Pikachu",
      borrowed: 20n * USDC,
      fee: 200_000n,
      outcome: { kind: "kept" },
      devnet: false,
    });
  });

  it("takes the fee from a sale: the price less what the Player received and the principal", () => {
    // The Card sold for $40, the Loan took $20.20 of it, Ben received $19.80.
    expect(
      closedFacts({
        cardName: "Pikachu",
        principal: 20n * USDC,
        end: { kind: "sold", price: 40n * USDC, received: 19_800_000n },
        devnet: true,
      }),
    ).toMatchObject({ borrowed: 20n * USDC, fee: 200_000n, outcome: { kind: "sold", price: 40n * USDC } });
  });

  it("knows no fee without the principal", () => {
    const facts = closedFacts({
      cardName: "Pikachu",
      end: { kind: "repaid", repaid: 20_200_000n },
      devnet: false,
    });
    expect(facts.fee).toBeUndefined();
    expect(facts.borrowed).toBeUndefined();
  });
});

describe("the PNL figures on the card", () => {
  const trade = {
    simulated: true as const,
    card: "Card1111",
    loanNumber: 1n,
    market: "SOL" as const,
    side: "long" as const,
    leverage: 3,
    collateral: 20n * USDC,
    status: "closed" as const,
    requestedAt: 0,
    entryPrice: 71_370_000n,
    exitPrice: 73_750_000n,
  };

  it("leads a trade with its PNL in USDC and its return on the amount borrowed", () => {
    // $20 at 3x is $60 of SOL; 71.37 to 73.75 is +3.33%, so +$2.00, which is +10.00% of the $20.
    const venue = venueOf({ trade, devnet: true });
    expect(venue && shareFigures(venue, "both")).toEqual({
      title: "SOL Perpetual",
      side: { label: "Long", tone: "profit" },
      leverage: "3x",
      hero: "+2.00 USDC",
      sub: "+10.00%",
      tone: "profit",
      columns: [
        { label: "Entry Price", value: "71.37" },
        { label: "Exit Price", value: "73.75" },
      ],
    });
  });

  it("shows only the PNL, or only the return, as the Player picks", () => {
    const venue = venueOf({ trade: { ...trade, side: "short" as const }, devnet: true });
    expect(venue && shareFigures(venue, "pnl")).toMatchObject({
      hero: "−2.00 USDC",
      sub: undefined,
      tone: "loss",
    });
    expect(venue && shareFigures(venue, "roi")).toMatchObject({ hero: "−10.00%", sub: undefined });
    expect(venue && shareFigures(venue, "both")?.side).toEqual({ label: "Short", tone: "loss" });
  });

  it("leads a bet with what it won above its stake, against the stake", () => {
    const bet = {
      kind: "stand-in" as const,
      card: "Card1111",
      loanNumber: 1n,
      owner: "Owner",
      title: "Will SOL close above $200?",
      label: "YES",
      amount: 10n * USDC,
      bet: { isYes: true, closeTime: 0n },
    } as unknown as StoredBet;
    const won = { state: { kind: "won", payoutMicro: 16n * USDC, claim: "claimed" } } as unknown as BetRead;
    const venue = venueOf({ bet, read: won, devnet: false });
    expect(venue && shareFigures(venue, "both")).toEqual({
      title: "Will SOL close above $200?",
      side: { label: "YES", tone: "profit" },
      hero: "+6.00 USDC",
      sub: "+60.00%",
      tone: "profit",
      columns: [
        { label: "Stake", value: "10.00" },
        { label: "Payout", value: "16.00" },
      ],
    });
  });

  it("has no figures while the result is unknown", () => {
    const venue = venueOf({ trade: { ...trade, exitPrice: undefined }, devnet: false });
    expect(venue && shareFigures(venue, "both")).toBeUndefined();
  });
});
