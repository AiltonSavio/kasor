import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { withData } from "./helpers/dataRoot";

vi.mock("../src/components/WalletContext", () => ({ useWallet: () => ({ wallet: undefined }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }));

import { BetPanel } from "../src/components/BetPanel";
import { BetReceipt } from "../src/components/BetReceipt";
import { receiptTail } from "../src/components/Receipt";
import { SaleConfirm } from "../src/components/SaleConfirm";
import { SoldView } from "../src/components/SoldView";
import { TradeTicket } from "../src/components/TradeTicket";
import { YoursList } from "../src/components/YoursList";
import { SPEC_LIMITS } from "../src/lib/borrow";
import type { CustodyQuote } from "../src/lib/cc";
import type { Reveal } from "../src/lib/flow";
import { looseBets, OVER_BET_SHOWN_SECONDS, showsLooseBet } from "../src/lib/looseBets";
import { formatExact, formatOwed, formatUsdc } from "../src/lib/money";
import type { BetRead } from "../src/lib/predict/betRead";
import { devChoices } from "../src/lib/predict/devData";
import { betOutcome, outcomeTone } from "../src/lib/predict/outcome";
import type { SimBet } from "../src/lib/predict/sim";
import type { BetState } from "../src/lib/predict/state";
import { betIsOver } from "../src/lib/predict/state";
import { betSummary, encodeBet, listBets, type PlacedBet, type StoredBet } from "../src/lib/predict/store";
import { betStatusWord, claimLabel, describeBet } from "../src/lib/predict/words";
import { betPath, parseRoute } from "../src/lib/routes";
import { offerExpired, saleConfirmWords, saleOffer, singleFlight } from "../src/lib/sale";
import { saleProceeds, saleSplitText } from "../src/lib/saleSplit";
import { buildSections, type LooseBetRow } from "../src/lib/yoursSections";
import { betRow } from "./fixtures/yours-rows";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

const OWNER = "5vMFaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaSVb";
const SLOWBRO = "EKzJeP6TwG7KLxkGzHUnXSxhoAKRHJk5kBtsi6efFou1";
const SHANKS = "2RkzmETLna6D1ENMJHpGJ1LLPsFtvBN6xeJts1BLVbK8";
const T0 = 1_795_800_000n;

const sim = (over: Partial<SimBet> = {}): SimBet => ({
  simulated: true,
  marketId: "M",
  isYes: true,
  placedAt: T0,
  fillsAt: T0 + 20n,
  closeTime: T0 + 300n,
  priceUsd: 460_000n,
  contractsMicro: 10_830_000n,
  costMicro: 4_980_000n,
  feeMicro: 130_000n,
  claimedAt: null,
  ...over,
});
const standIn = (card: string, loanNumber: bigint, label: string, title: string, over = {}): PlacedBet => ({
  kind: "stand-in",
  card,
  loanNumber,
  owner: OWNER,
  title,
  label,
  amount: 5_000_000n,
  bet: sim(over),
  resolvedAt: null,
  result: null,
});
const down = standIn(SHANKS, 3n, "Down", "Bitcoin Up or Down - November 26, 7:40PM-7:45PM ET");
const aggies = standIn(SLOWBRO, 9n, "UC Davis Aggies", "Jacksonville State Gamecocks vs. UC Davis Aggies");
const read = (state: BetState, pnlUsd: bigint | null = null): BetRead => ({
  state,
  canClaim: state.kind === "won" && state.claim === "claim-needed",
  announcedContractsMicro: 10_830_000n,
  figures: {
    entryPriceUsd: 460_000n,
    markPriceUsd: 500_000n,
    valueUsd: null,
    pnlUsd,
    paysIfRightUsd: 10_830_000n,
  },
});
const storageOf = (bets: StoredBet[], extra: Record<string, string> = {}) => {
  const entries = [
    ...bets.map((b) => [`kasor:prediction:${b.card}:${b.loanNumber}`, encodeBet(b)] as const),
    ...Object.entries(extra),
  ];
  return {
    length: entries.length,
    key: (i: number) => entries[i]?.[0] ?? null,
    getItem: (k: string) => entries.find(([key]) => key === k)?.[1] ?? null,
  };
};

describe("2. giving up a Card asks first, with the sale's own figures", () => {
  const loan = { principal: 13_680_000n, fee: 136_800n };
  const quote = { price: "73000000", expiresAt: 1_795_800_600 } as CustodyQuote;
  const offer = saleOffer(loan, quote);

  it("works out the sale from Collector Crypt's Quote: $73, 13.8168 USDC to the Loan, 59.1832 USDC to the Player", () => {
    expect(offer.split).toEqual({ price: 73_000_000n, repaid: 13_816_800n, received: 59_183_200n });
    expect(offer.quote).toBe(quote);
  });

  it("shows sale price, Loan repayment and net proceeds in cents that add up, and the last button names the amount", () => {
    const w = saleConfirmWords(offer.split);
    expect(w.rows).toEqual([
      { label: "Sale price", value: "$73" },
      { label: "Loan repayment", value: "−$13.82" },
    ]);
    expect(w.received).toBe("$59.18");
    expect(w.yes).toBe("Sell and receive $59.18");
    expect(7300 - 1382).toBe(5918);
    expect(w.exact).toBe("Exactly 13.8168 USDC repays the Loan and 59.1832 USDC reaches your wallet.");
  });

  it("the figure shown never promises more than the transfer, and the debt is never understated", () => {
    expect(formatUsdc(59_183_200n)).toBe("$59.18");
    expect(formatOwed(13_816_800n)).toBe("$13.82");
    expect(formatOwed(13_810_000n)).toBe("$13.81");
    expect(formatExact(59_183_200n)).toBe("59.1832 USDC");
    expect(formatExact(73_000_000n)).toBe("73 USDC");
  });

  it("any sale's three lines add up to the cent, whatever fraction of a cent the fee has", () => {
    for (const owed of [13_816_800n, 5_050_000n, 10_100_001n, 21_249_999n, 80_000_000n]) {
      const t = saleSplitText(saleProceeds(73_000_000n, owed));
      const c = (s: string) => Math.round(Number(s.replace(/[$,]/g, "")) * 100);
      expect(c(t.price) - c(t.repaid)).toBe(c(t.received));
    }
  });

  it("a sale that only covers the Loan says nothing is left, and the button names no amount", () => {
    const w = saleConfirmWords(saleProceeds(10_000_000n, 13_816_800n));
    expect(w.received).toBe("$0");
    expect(w.yes).toBe("Sell the Card");
    expect(w.note).toContain("nothing is left for you");
  });

  it("the dialog shows the three figures and both ways out before anything is sent", () => {
    const html = renderToStaticMarkup(
      withData(
        <SaleConfirm
          ask={{ phase: "ready", offer }}
          selling={false}
          onConfirm={() => {}}
          onBack={() => {}}
        />,
      ),
    );
    const words = text(html);
    expect(words).toMatch(/Sale price \$73 Loan repayment −\$13\.82 You receive \$59\.18/);
    expect(html).toContain('dateTime="2026-11-27T17:30:00.000Z"');
    expect(words).toContain("Offer expires");
    expect(words).toContain("It cannot be undone.");
    const buttons = [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => text(m[1] ?? ""));
    expect(buttons).toContain("Sell and receive $59.18");
    expect(buttons).toContain("Back");
  });

  it("while the price is being asked for the last button cannot be pressed, and once sent it takes no second press", () => {
    const quoting = renderToStaticMarkup(
      withData(
        <SaleConfirm ask={{ phase: "quoting" }} selling={false} onConfirm={() => {}} onBack={() => {}} />,
      ),
    );
    expect(quoting).toMatch(/<button type="button" class="btn primary" disabled="">Sell the Card<\/button>/);
    const selling = renderToStaticMarkup(
      withData(
        <SaleConfirm ask={{ phase: "ready", offer }} selling onConfirm={() => {}} onBack={() => {}} />,
      ),
    );
    expect(selling).toMatch(
      /<button type="button" class="btn primary" disabled="" aria-busy="true"><span class="btn-busy"><svg class="btn-ring"[^>]*>.*<\/svg>Selling your Card<\/span>/,
    );
    expect(selling).toMatch(/<button type="button" class="btn secondary" disabled="">Back<\/button>/);
  });

  it("a double tap sends one sale; after it has ended the next press runs again", async () => {
    let finish: (() => void) | undefined;
    const settle = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const once = singleFlight((run: () => Promise<void>) => run());
    const first = once(settle);
    const second = once(settle);
    expect(second).toBe(first);
    expect(settle).toHaveBeenCalledTimes(1);
    finish?.();
    await first;
    await once(async () => {
      settle();
    });
    expect(settle).toHaveBeenCalledTimes(2);
  });

  it("a failed sale frees the button for another try", async () => {
    const once = singleFlight((run: () => Promise<void>) => run());
    await expect(
      once(async () => {
        throw new Error("rejected");
      }),
    ).rejects.toThrow("rejected");
    const again = vi.fn(async () => {});
    await once(again);
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("a Quote about to run out is not signed with", () => {
    expect(offerExpired(offer, 1_795_800_000)).toBe(false);
    expect(offerExpired(offer, 1_795_800_600 - 44)).toBe(true);
    expect(offerExpired(offer, 1_795_800_700)).toBe(true);
  });

  it("the receipt after the sale reconciles too, and gives the exact transfer to check on the explorer", () => {
    const words = text(
      renderToStaticMarkup(
        withData(<SoldView card="c" name="Slowbro" price={73_000_000n} received={59_183_200n} />),
      ),
    );
    expect(words).toMatch(/Sold for \$73 .*Loan repaid −\$13\.82 Paid to you \$59\.18/);
    expect(words).toContain("Paid to your wallet · 59.1832 USDC");
    expect(words).not.toContain("$13.81");
  });
});

describe("3. the chosen outcome reads the same in the list and on the bet", () => {
  it("is the Player's own words, never the side of the contract", () => {
    expect(betOutcome(down)).toEqual({ label: "Down", tone: "loss" });
    expect(betOutcome(aggies)).toEqual({ label: "UC Davis Aggies", tone: "neutral" });
    expect(outcomeTone("Up")).toBe("profit");
    expect(outcomeTone("Yes 56,000")).toBe("profit");
    expect(outcomeTone("No 56,000")).toBe("loss");
    expect(outcomeTone("North Texas")).toBe("neutral");
  });

  it("the list shows Down and UC Davis Aggies, not Yes", () => {
    const rows = [down, aggies].map((bet) => ({
      ...betRow,
      card: bet.card,
      question: bet.title,
      outcome: betOutcome(bet),
    }));
    const html = renderToStaticMarkup(withData(<YoursList rows={rows} now={T0} />));
    expect(html).toContain('<span class="pill-tag tone-loss">Down</span>');
    expect(html).toContain('<span class="pill-tag tone-neutral">UC Davis Aggies</span>');
    expect(html).not.toMatch(/pill-tag[^>]*>(Yes|No)</);
  });

  it("the bet's own panel shows the same words with the same tone", () => {
    for (const bet of [down, aggies]) {
      const html = renderToStaticMarkup(
        withData(
          <BetPanel
            bet={bet}
            read={read({ kind: "open", contractsMicro: 1n }, -350_000n)}
            now={T0}
            loanOpen
          />,
        ),
      );
      const { label, tone } = betOutcome(bet);
      expect(html).toContain(`<span class="pill-tag tone-${tone}">${label}</span>`);
    }
  });
});

describe("3. a bet stays findable after its Loan is repaid or its Card is sold", () => {
  it("every bet the browser remembers for the wallet is listed, newest first, across a reload", () => {
    const later = { ...aggies, bet: sim({ placedAt: T0 + 900n }) };
    const store = storageOf(
      [
        down,
        later,
        { ...down, loanNumber: 4n, owner: "Someone else" },
        { kind: "failed", card: SHANKS, loanNumber: 5n, owner: OWNER, message: "x" },
      ],
      { "kasor:prediction:OldCard": '{"kind":"stand-in"}', "kasor:sold:x": "[]" },
    );
    expect(listBets(OWNER, store).map((b) => `${b.label}:${b.loanNumber}`)).toEqual([
      "UC Davis Aggies:9",
      "Down:3",
    ]);
  });

  it("a bet whose Loan is still open is on its Card's row; one whose Loan has closed gets a row of its own", () => {
    expect(looseBets([down, aggies], [{ card: SLOWBRO, loanNumber: 9n }])).toEqual([down]);
    expect(looseBets([aggies], [{ card: SLOWBRO, loanNumber: 10n }])).toEqual([aggies]);
    expect(looseBets([down, aggies], [])).toEqual([down, aggies]);
  });

  it("it is listed until it is over, with Claim still to do counting as not over, and for three days after", () => {
    const closes = betSummary(down).closeTime;
    const late = closes + 365n * 86_400n;
    expect(showsLooseBet(down, undefined, late)).toBe(true);
    expect(showsLooseBet(down, { kind: "open", contractsMicro: 1n }, late)).toBe(true);
    expect(showsLooseBet(down, { kind: "awaiting-result", contractsMicro: 1n }, late)).toBe(true);
    expect(showsLooseBet(down, { kind: "won", payoutMicro: 1n, claim: "claim-needed" }, late)).toBe(true);
    expect(showsLooseBet(down, { kind: "won", payoutMicro: 1n, claim: "claimed" }, closes + 60n)).toBe(true);
    expect(showsLooseBet(down, { kind: "lost" }, closes + OVER_BET_SHOWN_SECONDS)).toBe(false);
    expect(betIsOver({ kind: "won", payoutMicro: 1n, claim: "waiting" })).toBe(false);
  });

  it("its row opens the bet's own screen and says where it stands; Positions counts it while it runs", () => {
    const row: LooseBetRow = {
      kind: "loose-bet",
      reading: false,
      card: SLOWBRO,
      loanNumber: 9n,
      name: "Slowbro",
      value: 0n,
      question: aggies.title,
      outcome: betOutcome(aggies),
      pnl: -350_000n,
      status: betStatusWord({ kind: "open", contractsMicro: 1n }),
      over: false,
    };
    const html = renderToStaticMarkup(withData(<YoursList rows={[row]} now={T0} />));
    expect(html).toContain(`href="/bets/${SLOWBRO}/9"`);
    expect(html).toContain("Bets from closed Loans");
    expect(text(html)).toContain("Jacksonville State Gamecocks vs. UC Davis Aggies · Open");
    expect(buildSections([row]).totals).toEqual({ cards: 0n, owed: 0n, positions: -350_000n });
    expect(buildSections([{ ...row, over: true }]).totals.positions).toBe(0n);
  });

  it("the route of a bet is its Card and its Loan number", () => {
    expect(betPath(aggies)).toBe(`/bets/${SLOWBRO}/9`);
    expect(parseRoute(`/bets/${SLOWBRO}/9`)).toEqual({ name: "bet", card: SLOWBRO, loanNumber: 9n });
    expect(parseRoute(`/bets/${SLOWBRO}/x`)).toEqual({ name: "unknown" });
  });

  it("a receipt that says the bet is still open leads to it", () => {
    const html = renderToStaticMarkup(
      withData(<BetReceipt bet={aggies} read={read({ kind: "open", contractsMicro: 1n })} />),
    );
    expect(text(html)).toContain("Result Still open");
    expect(text(html)).toContain("UC Davis Aggies Jacksonville State Gamecocks vs. UC Davis Aggies");
    expect(html).toContain(`<a class="rcpt-link" href="/bets/${SLOWBRO}/9">Follow your bet`);
  });

  it("the words in each state of the row", () => {
    expect(betStatusWord({ kind: "unfilled" })).toBe("Filling");
    expect(betStatusWord({ kind: "awaiting-result", contractsMicro: 1n })).toBe("Awaiting result");
    expect(betStatusWord({ kind: "won", payoutMicro: 1n, claim: "claim-needed" })).toBe("Won · claim");
    expect(betStatusWord({ kind: "lost" })).toBe("Lost");
  });
});

describe("4. a simulated win is never said to be paid", () => {
  const won = (claim: "claim-needed" | "claimed") =>
    ({ kind: "won", payoutMicro: 10_830_000n, claim }) as const;

  it("the claim button of a simulated bet says so; a real one names the money", () => {
    expect(claimLabel("$10.83", true)).toBe("Claim $10.83 (practice)");
    expect(claimLabel("$10.83", false)).toBe("Claim $10.83");
  });

  it("after Claim a simulated bet says nothing was paid; a real bet says its winnings are paid", () => {
    expect(describeBet(won("claimed"), 5_720_000n, { simulated: true }).line).toBe(
      "This was a practice bet. Nothing was paid to your wallet.",
    );
    expect(describeBet(won("claim-needed"), 5_720_000n, { simulated: true }).line).toBe(
      "This was a practice bet. Claiming records it; nothing is paid to your wallet.",
    );
    expect(describeBet(won("claimed"), 5_720_000n).line).toBe("Your winnings are paid to your wallet.");
    expect(describeBet({ kind: "lost" }, -5_110_000n, { simulated: true }).line).toContain(
      "nothing was taken from your wallet",
    );
  });

  it("once the Loan is closed nothing tells the Player to repay", () => {
    expect(describeBet(won("claim-needed"), 1n, { loanOpen: false }).line).toBe("Claim your winnings.");
    expect(describeBet(won("claim-needed"), 1n).line).toBe("Claim your winnings, then repay.");
    expect(describeBet({ kind: "lost" }, -1n, { loanOpen: false }).line).not.toMatch(/repay/);
  });

  it("the bet's panel and its receipt both carry the Simulated tag; a real bet's do not", () => {
    const panel = renderToStaticMarkup(
      withData(<BetPanel bet={down} read={read(won("claimed"), 5_720_000n)} now={T0} loanOpen={false} />),
    );
    expect(panel).toContain('<span class="sim-tag">PRACTICE</span>');
    expect(text(panel)).toContain("This was a practice bet. Nothing was paid to your wallet.");
    const receipt = renderToStaticMarkup(withData(<BetReceipt bet={down} read={read(won("claimed"))} />));
    expect(receipt).toContain('<span class="sim-tag">PRACTICE</span>');
    expect(text(receipt)).toContain("Result Won $10.83 (practice)");
    expect(text(receipt)).toContain("Practice bet: not paid to your wallet.");
    const real: PlacedBet = {
      kind: "order",
      card: SHANKS,
      loanNumber: 3n,
      owner: OWNER,
      marketId: "M",
      title: down.title,
      label: "Down",
      isYes: true,
      amount: 5_000_000n,
      closeTime: T0 + 300n,
      placedAt: T0,
      orderPubkey: null,
      positionPubkey: null,
      contractsMicro: 10_830_000n,
      feeUsd: 130_000n,
      signature: "",
    };
    const realReceipt = renderToStaticMarkup(withData(<BetReceipt bet={real} read={read(won("claimed"))} />));
    expect(realReceipt).not.toContain("sim-tag");
    expect(text(realReceipt)).toContain("Result Won · $10.83 Paid to your wallet");
  });

  it("on one receipt the Card's proceeds are tagged as paid and the bet as simulated, each with its own amount", () => {
    const html = renderToStaticMarkup(
      withData(
        <SoldView
          card="c"
          name="Rob Lucci"
          price={16_000_000n}
          received={5_900_000n}
          tail={receiptTail({ bet: down, read: read(won("claimed")), devnet: true })}
        />,
      ),
    );
    const words = text(html);
    expect(words).toContain("Paid to you $5.90 Paid to your wallet · 5.9 USDC");
    expect(words).toContain("Your bet PRACTICE");
    expect(words).toContain("Result Won $10.83 (practice)");
    expect(words).toContain("Practice bet: not paid to your wallet.");
    expect(html.indexOf("5.9 USDC")).toBeLessThan(html.indexOf("sim-tag"));
  });

  it("the ticket says the bet is simulated before the Player commits, with the least it pays", () => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const reveal: Reveal = {
      packType: "onepiece_50",
      buyback: 51_000_000n,
      buybackEndsAt: new Date(Date.now() + 3 * 86_400_000),
      card: { address: SHANKS, name: "Shanks", imageUrl: "/x.webp", insuredValue: 60, rarity: "Common" },
    };
    const choices = devChoices(now);
    const first = choices.find((c) => c.eventId === "g1")?.options[0];
    const words = text(
      renderToStaticMarkup(
        withData(
          <TradeTicket
            reveal={reveal}
            limits={SPEC_LIMITS}
            busy={false}
            error={undefined}
            onBorrow={() => {}}
            onBack={() => {}}
            preview={{
              tab: "predictions",
              now,
              feed: "ready",
              choices,
              eventId: "g1",
              outcomeKey: `${first?.marketId}:yes`,
            }}
          />,
        ),
      ),
    );
    expect(words).toMatch(/Pays \$[\d.]+ on /);
    expect(words).toMatch(/you get at least \$[\d.]+/);
    expect(words).toMatch(
      /Practice trade on devnet: no order is placed\. The \$[\d.]+ you borrow stays in your wallet and a win is not paid out\./,
    );
  });
});
