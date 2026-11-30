// Ticket 55: a closed Loan's receipt is one panel of labelled rows with the amounts on the right, not a paragraph (L1 · Statement).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClosedLoan } from "../src/components/ClosedLoan";
import { receiptTail } from "../src/components/Receipt";
import { SoldView } from "../src/components/SoldView";
import type { StoredBet } from "../src/lib/predict/store";
import { ofLoan, shortName } from "../src/lib/receiptText";
import { closeTrade, openSimulatedTrade } from "../src/lib/trade";

const SIG = "5UJFX1VSSLjxeSSTcEZdnuRgDY8S9BJa6eLRbFZ6oaZ8mMvMbTPA7G6m7M3f1s8S66D4he39WQa8SSGsvibdcV72";
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const closed = (exit = 73_400_000n) =>
  closeTrade(
    openSimulatedTrade({
      card: "c",
      loanNumber: 1n,
      market: "SOL",
      side: "long",
      leverage: 3,
      collateral: 30_000_000n,
      entryPrice: 72_000_000n,
      now: 0,
    }),
    exit,
    1,
  );

const bet = {
  kind: "stand-in",
  card: "c",
  loanNumber: 1n,
  owner: "P",
  title: "BTC above $100k on Friday?",
  label: "Yes",
  isYes: true,
  amount: 30_000_000n,
  closeTime: 0n,
  placedAt: 0n,
  bet: { isYes: true, closeTime: 0n, placedAt: 0n },
} as unknown as StoredBet;

const reclaimed = {
  kind: "reclaimed",
  loanNumber: 1n,
  card: "c",
  player: "P",
  paid: 30_300_000n,
  signature: SIG,
} as const;
const settled = {
  kind: "settled",
  loanNumber: 1n,
  card: "c",
  caller: "P",
  player: "P",
  price: 51_000_000n,
  toPlayer: 20_700_000n,
  toClaim: false,
  signature: SIG,
} as const;

const returned = (steps: ReturnType<typeof receiptTail>) =>
  text(
    renderToStaticMarkup(
      <ClosedLoan
        card="c"
        name="Glimmer Otter"
        mine
        hadTrade
        exit={reclaimed as never}
        exitRead
        steps={steps}
        claimable={0n}
        busy={false}
        onCollect={() => {}}
      />,
    ),
  );

describe("Card returned", () => {
  it("states what was repaid, then the trade as rows with a signed result", () => {
    const words = returned(receiptTail({ trade: closed(), devnet: true }));
    expect(words).toContain("Card returned");
    expect(words).toContain("You repaid $30.30");
    expect(words).toContain("View transaction");
    expect(words).toContain("Your trade PRACTICE");
    expect(words).toContain("SOL Long 3x");
    expect(words).toContain("Opened at $72");
    expect(words).toContain("Closed at $73.40");
    expect(words).toContain("Result +$1.75");
  });

  it("shows a loss with a minus sign", () => {
    expect(returned(receiptTail({ trade: closed(68_100_000n), devnet: true }))).toContain("Result −$4.87");
  });

  // A perp trade is practice on every network in this version, so a mainnet "+$1.16" must never read as money.
  it("marks a trade as practice and says it is not paid or taken, on every network", () => {
    for (const devnet of [true, false]) {
      const words = returned(receiptTail({ trade: closed(), devnet }));
      expect(words).toContain("Your trade PRACTICE");
      expect(words).toContain("Practice result: not paid or taken from your wallet.");
    }
  });

  it("a bet is practice on devnet only: a real bet has no tag and no line", () => {
    const real = returned(
      receiptTail({ bet: { ...(bet as object), kind: "order" } as unknown as StoredBet, devnet: false }),
    );
    expect(real).toContain("Your bet");
    expect(real).not.toContain("PRACTICE");
    expect(real).not.toContain("Practice bet");
  });

  it("a result that rounds to zero has no sign and no colour", () => {
    const html = renderToStaticMarkup(
      <ClosedLoan
        card="c"
        name="x"
        mine
        hadTrade
        exit={reclaimed as never}
        exitRead
        steps={receiptTail({ trade: closed(72_000_100n), devnet: true })}
        claimable={0n}
        busy={false}
        onCollect={() => {}}
      />,
    );
    expect(text(html)).toContain("Result $0.00");
    expect(html).not.toContain("rcpt-value profit");
    expect(html).not.toContain("rcpt-value loss");
  });

  it("a lost practice bet says nothing was taken", () => {
    const words = returned(
      receiptTail({
        bet,
        devnet: true,
        read: {
          state: { kind: "lost" },
          canClaim: false,
          announcedContractsMicro: null,
          figures: {
            entryPriceUsd: null,
            markPriceUsd: null,
            valueUsd: null,
            pnlUsd: null,
            paysIfRightUsd: null,
          },
        },
      }),
    );
    expect(words).toContain("Practice bet: nothing was taken from your wallet.");
  });

  it("a Loan that owed nothing says so instead of repaying $0", () => {
    const words = text(
      renderToStaticMarkup(
        <ClosedLoan
          card="c"
          name="x"
          mine
          hadTrade
          exit={{ ...reclaimed, paid: 0n } as never}
          exitRead
          claimable={0n}
          busy={false}
          onCollect={() => {}}
        />,
      ),
    );
    expect(words).toContain("Nothing was owed");
    expect(words).not.toContain("You repaid");
  });

  it("a closed bet is rows: the bet, Stake, Entry price, Result and the way to follow it", () => {
    const words = returned(
      receiptTail({
        bet,
        devnet: true,
        read: {
          state: { kind: "won", payoutMicro: 48_390_000n, claim: "claimed" },
          canClaim: false,
          announcedContractsMicro: null,
          figures: {
            entryPriceUsd: 620_000n,
            markPriceUsd: null,
            valueUsd: null,
            pnlUsd: null,
            paysIfRightUsd: null,
          },
        },
      }),
    );
    expect(words).toContain("Your bet PRACTICE");
    expect(words).toContain("Yes BTC above $100k on Friday?");
    expect(words).toContain("Stake $30");
    expect(words).toContain("Entry price 62¢");
    expect(words).toContain("Result Won $48.39 (practice)");
    expect(words).toContain("Follow your bet");
    expect(words).toContain("Practice bet: not paid to your wallet.");
  });

  it("links the transaction as its own row", () => {
    const html = renderToStaticMarkup(
      <ClosedLoan
        card="c"
        name="x"
        mine
        hadTrade
        exit={reclaimed as never}
        exitRead
        claimable={0n}
        busy={false}
        onCollect={() => {}}
      />,
    );
    expect(html).toContain(`/tx/${SIG}`);
    expect(text(html)).toContain("View transaction");
  });
});

describe("the borrow fee of a Loan read from the chain", () => {
  const screen = (principal?: bigint) =>
    text(
      renderToStaticMarkup(
        <ClosedLoan
          card="c"
          name="x"
          mine
          hadTrade
          exit={reclaimed as never}
          exitRead
          principal={principal}
          claimable={0n}
          busy={false}
          onCollect={() => {}}
        />,
      ),
    );
  it("is what was repaid above what was drawn", () => {
    expect(screen(30_000_000n)).toContain("You repaid $30.30 Borrow fee $0.30");
  });
  it("is not guessed when the draw is not remembered", () => {
    expect(screen()).not.toContain("Borrow fee");
  });
});

describe("a trade or bet from another Loan is never shown on this receipt", () => {
  it("is kept only when it belongs to the Loan the exit closed", () => {
    const loan3 = { loanNumber: 3n };
    expect(ofLoan(loan3, { loanNumber: 4n })).toBeUndefined();
    expect(ofLoan(loan3, { loanNumber: 3n })).toBe(loan3);
    expect(ofLoan(loan3, undefined)).toBe(loan3);
  });
});

describe("who sold the Card", () => {
  const sold = (exit: object) =>
    text(
      renderToStaticMarkup(
        <ClosedLoan
          card="c"
          name="x"
          mine={false}
          hadTrade
          exit={exit as never}
          exitRead
          claimable={0n}
          busy={false}
          onCollect={() => {}}
        />,
      ),
    );
  it("says the Player gave it up, or that it sold at the Deadline", () => {
    expect(sold(settled)).toContain("You gave up the Card");
    expect(sold({ ...settled, caller: "BOT" })).toContain("Sold at the Deadline");
  });
  it("a Bot sale paid into Collect offers Collect and says it is waiting", () => {
    const words = text(
      renderToStaticMarkup(
        <ClosedLoan
          card="c"
          name="x"
          mine={false}
          hadTrade
          exit={{ ...settled, caller: "BOT", toClaim: true } as never}
          exitRead
          claimable={20_700_000n}
          claimLeft={20_700_000n}
          busy={false}
          onCollect={() => {}}
        />,
      ),
    );
    expect(words).toContain("Waiting in Collect $20.70");
    expect(words).toContain("Collect $20.70");
    expect(words).not.toContain("Paid to your wallet");
  });
});

describe("after Collect (QA P4)", () => {
  const words = () =>
    renderToStaticMarkup(
      <ClosedLoan
        card="c"
        name="x"
        mine={false}
        hadTrade
        exit={{ ...settled, caller: "BOT", toClaim: true, signature: SIG.replace("5UJ", "4UJ") } as never}
        exitRead
        claimable={0n}
        claimLeft={0n}
        collected={15_900_000n}
        collectSignature={SIG}
        busy={false}
        onCollect={() => {}}
      />,
    );
  it("says the collection once: the row, then View sale and View payout", () => {
    const html = words();
    const plain = text(html);
    expect(plain).toContain("Collected $20.70");
    expect(plain).not.toContain("It is in your wallet");
    expect(plain).not.toContain("View collection");
    expect(plain).not.toContain("Paid to your wallet");
    expect(plain.toLowerCase()).not.toContain("15.9 usdc");
    expect(plain).toContain("View sale");
    expect(plain).toContain("View payout");
    expect(html).toContain(SIG);
    expect(html).toContain(SIG.replace("5UJ", "4UJ"));
  });
});

describe("after Collect, the receipt names its own transaction (review of P4)", () => {
  // Ana repays Card A while $14 from Card B's sale waits in Collect: she collects it on Card A's screen.
  const COLLECT = SIG.replace("5UJ", "4UJ");
  const collectedOn = (exit: object, mine: boolean) =>
    renderToStaticMarkup(
      <ClosedLoan
        card="c"
        name="x"
        mine={mine}
        hadTrade
        exit={exit as never}
        exitRead
        claimable={0n}
        claimLeft={0n}
        collected={14_000_000n}
        collectSignature={COLLECT}
        busy={false}
        onCollect={() => {}}
      />,
    );
  it("a repayment keeps its own label, shows the amount collected, and links the payout", () => {
    const plain = text(collectedOn(reclaimed, true));
    expect(plain).not.toContain("View sale");
    expect(plain).toContain("View transaction");
    expect(plain).toContain("Collected $14");
    expect(plain).toContain("View payout");
  });
  it("the Card becoming ours keeps its own label and shows the amount collected", () => {
    const plain = text(
      collectedOn(
        { ...reclaimed, kind: "forfeited", principal: 10_000_000n, fee: 300_000n, receiptSwept: 0n },
        false,
      ),
    );
    expect(plain).not.toContain("View sale");
    expect(plain).toContain("Collected $14");
    expect(plain).toContain("View payout");
  });
  it("a sale whose Collect also took other Cards' shares says the total", () => {
    const html = renderToStaticMarkup(
      <ClosedLoan
        card="c"
        name="x"
        mine={false}
        hadTrade
        exit={{ ...settled, caller: "BOT", toClaim: true } as never}
        exitRead
        claimable={0n}
        claimLeft={0n}
        collected={34_700_000n}
        collectSignature={COLLECT}
        busy={false}
        onCollect={() => {}}
      />,
    );
    const plain = text(html);
    expect(plain).toContain("Collected $20.70");
    expect(plain).toContain("Collected in all $34.70");
  });
  it("a sale is still View sale, with View payout", () => {
    const plain = text(collectedOn({ ...settled, caller: "BOT", toClaim: true }, false));
    expect(plain).toContain("View sale");
    expect(plain).toContain("View payout");
  });
});

describe("Card sold", () => {
  it("states the price and the split, then the payout as the bottom line", () => {
    const words = text(
      renderToStaticMarkup(
        <ClosedLoan
          card="c"
          name="Glimmer Otter"
          mine={false}
          hadTrade
          exit={settled as never}
          exitRead
          steps={receiptTail({ trade: closed(68_100_000n), devnet: true })}
          claimable={0n}
          busy={false}
          onCollect={() => {}}
        />,
      ),
    );
    expect(words).toContain("Card sold");
    expect(words).toContain("Sold for $51");
    expect(words).toContain("Loan repaid −$30.30");
    expect(words).toContain("Paid to you $20.70");
    expect(words).toContain("Result −$4.87");
  });

  it("a Sold screen carries the same rows", () => {
    const words = text(
      renderToStaticMarkup(
        <SoldView
          card="c"
          name="Glimmer Otter"
          price={51_000_000n}
          received={20_700_000n}
          tail={receiptTail({ trade: closed(), devnet: true })}
        />,
      ),
    );
    expect(words).toContain("Sold for $51");
    expect(words).toContain("Paid to you $20.70");
    expect(words).toContain("Your trade PRACTICE");
  });
});

describe("the Card's short name", () => {
  it("keeps a short name whole", () => {
    expect(shortName("Glimmer Otter")).toEqual({ short: "Glimmer Otter", cut: false });
  });

  it("shortens a long name at a word, never in the middle of one", () => {
    const { short, cut } = shortName("2016 #RC29 Full Art/Pikachu PSA 10 Special Edition Gold");
    expect(cut).toBe(true);
    expect(short.endsWith("…")).toBe(true);
    const kept = short.slice(0, -1);
    expect("2016 #RC29 Full Art/Pikachu PSA 10 Special Edition Gold".startsWith(kept)).toBe(true);
    expect("2016 #RC29 Full Art/Pikachu PSA 10 Special Edition Gold"[kept.length]).toBe(" ");
  });

  it("gives the full name on tap, in the same case the title uses", () => {
    const html = renderToStaticMarkup(
      <ClosedLoan
        card="c"
        name="2016 #RC29 Full Art/Pikachu PSA 10 Special Edition Gold"
        mine
        hadTrade
        exit={reclaimed as never}
        exitRead
        claimable={0n}
        busy={false}
        onCollect={() => {}}
      />,
    );
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="2016 #RC29 Full Art/Pikachu PSA 10 Special Edition Gold"');
    const caps = renderToStaticMarkup(
      <ClosedLoan
        card="c"
        name="2024 #CPABM BRADEN MONTGOMERY PSA 9 ROOKIE CARD"
        mine
        hadTrade
        exit={reclaimed as never}
        exitRead
        claimable={0n}
        busy={false}
        onCollect={() => {}}
      />,
    );
    expect(caps).toContain('aria-label="2024 #CPABM Braden Montgomery PSA 9 Rookie Card"');
  });
});
