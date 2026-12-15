import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClosedLoan } from "../src/components/ClosedLoan";
import { Collect } from "../src/components/Collect";
import { ExplorerLink } from "../src/components/ExplorerLink";
import { OpenLoan } from "../src/components/LoanLayout";
import { OwnedScreen } from "../src/components/OwnedScreen";
import { SoldView } from "../src/components/SoldView";
import { explorerTxUrl } from "../src/lib/explorer";
import { loadLoanReceipt, loadReceipt, saveLoanReceipt, saveReceipt } from "../src/lib/receipts";
import { IDLE_ACTIONS } from "./fixtures/loan-worlds";
import { withData } from "./helpers/dataRoot";
import { closedScreen, openScreen } from "./helpers/loan-screens";

const COLLECT_SIG =
  "3v4E8L51TvbzmQsbCQRGL8Q8UXr9Jf4ceK2jvi9uuq3RJCbCXMuK6xGEhKpTr21xtdFAF7u1Tb29aA63SqnM2fp8";
const SIG = "5UJFX1VSSLjxeSSTcEZdnuRgDY8S9BJa6eLRbFZ6oaZ8mMvMbTPA7G6m7M3f1s8S66D4he39WQa8SSGsvibdcV72";

function memory() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
  };
}

describe("the explorer address of a transaction", () => {
  it("names the devnet cluster on devnet", () => {
    expect(explorerTxUrl(SIG, "devnet")).toBe(`https://explorer.solana.com/tx/${SIG}?cluster=devnet`);
  });
  it("names nothing on mainnet", () => {
    expect(explorerTxUrl(SIG, "mainnet")).toBe(`https://explorer.solana.com/tx/${SIG}`);
  });
  it("refuses anything that is not a signature, so a link never carries stray text into the address", () => {
    expect(explorerTxUrl("../etc?x=1", "devnet")).toBeUndefined();
    expect(explorerTxUrl("", "mainnet")).toBeUndefined();
    expect(explorerTxUrl("abc", "mainnet")).toBeUndefined();
  });
});

describe("the link on a result screen", () => {
  const html = (props: Parameters<typeof ExplorerLink>[0]) =>
    renderToStaticMarkup(withData(<ExplorerLink {...props} />));
  it("is a quiet link in a new tab, named by what it opens", () => {
    const out = html({ signature: SIG, network: "devnet", what: "purchase" });
    expect(out).toContain(`href="https://explorer.solana.com/tx/${SIG}?cluster=devnet"`);
    expect(out).toContain('target="_blank"');
    expect(out).toContain("noopener");
    expect(out).toContain("View the purchase on the explorer");
    expect(out).toContain("<svg");
  });
  it("carries the right network in its address", () => {
    expect(html({ signature: SIG, network: "mainnet", what: "sale" })).toContain(
      `href="https://explorer.solana.com/tx/${SIG}"`,
    );
    expect(html({ signature: SIG, network: "devnet", what: "sale" })).toContain("?cluster=devnet");
  });
  it("is an icon with the words only for assistive technology and the tooltip, never a text link", () => {
    const out = html({ signature: SIG, network: "devnet", what: "borrow" });
    expect(out).toContain('class="explorer-icon"');
    expect(out).toContain('title="View the borrow on the explorer"');
    expect(out).toContain('<span class="visually-hidden">View the borrow on the explorer</span>');
    expect(out).not.toContain(">View on explorer<");
  });
  it("shows nothing when there is no signature", () => {
    expect(html({ signature: undefined, network: "devnet", what: "sale" })).toBe("");
    expect(html({ signature: "not a signature", network: "devnet", what: "sale" })).toBe("");
  });
});

describe("the signatures the app keeps for its screens", () => {
  it("keeps a signature per Card and kind, with the network it was sent on", () => {
    const store = memory();
    saveReceipt("CARD1", "purchase", SIG, "devnet", store);
    expect(loadReceipt("CARD1", "purchase", store)).toEqual({ signature: SIG, network: "devnet" });
    expect(loadReceipt("CARD1", "sale", store)).toBeUndefined();
    expect(loadReceipt("CARD2", "purchase", store)).toBeUndefined();
  });
  it("can continue from a confirmed Borrow when the browser denies access to localStorage itself", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    const ref = { card: "C", loanNumber: 1n };
    try {
      expect(() => saveLoanReceipt(ref, "borrow", SIG)).not.toThrow();
      expect(loadLoanReceipt(ref, "borrow")).toBeUndefined();
      expect(() => saveReceipt("C", "collect", SIG)).not.toThrow();
      expect(loadReceipt("C", "collect")).toBeUndefined();
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
  it("keeps nothing for a value that is not a signature, and survives unreadable storage", () => {
    const store = memory();
    saveReceipt("CARD1", "sale", "nope", "devnet", store);
    expect(loadReceipt("CARD1", "sale", store)).toBeUndefined();
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => saveReceipt("C", "sale", SIG, "devnet", broken)).not.toThrow();
    expect(loadReceipt("C", "sale", broken)).toBeUndefined();
  });
});

describe("each screen shows the link with the right signature and network", () => {
  const loan = {
    address: "L",
    state: "drawn",
    card: "CARD",
    player: "PLAYER",
    loanNumber: 1n,
    principal: 10_000_000n,
    fee: 100_000n,
    floor: 25_000_000n,
    windowEnd: 1_800_000_000n,
    deadline: 1_790_000_000n,
    depositedAt: 1_789_000_000n,
    drawnAt: 1_789_000_100n,
    recoveryAt: 1_799_000_000n,
  } as never;
  const standIn = {
    kind: "stand-in",
    card: "CARD",
    owner: "PLAYER",
    title: "A vs B",
    label: "A",
    amount: 10_000_000n,
    bet: {
      simulated: true,
      marketId: "m",
      isYes: true,
      placedAt: 1n,
      fillsAt: 2n,
      closeTime: 3n,
      priceUsd: 500_000n,
      contractsMicro: 1n,
      costMicro: 1n,
      feeMicro: 1n,
      claimedAt: null,
    },
    resolvedAt: null,
    result: null,
  } as never;
  const BET_SIG = SIG.replace("5UJF", "6VKG");
  const order = {
    kind: "order",
    card: "CARD",
    owner: "PLAYER",
    marketId: "m",
    title: "A vs B",
    label: "A",
    isYes: true,
    amount: 10_000_000n,
    closeTime: 3n,
    placedAt: 1n,
    orderPubkey: null,
    positionPubkey: null,
    contractsMicro: null,
    feeUsd: null,
    signature: BET_SIG,
  } as never;
  const read = {
    state: { kind: "open", contractsMicro: 1n },
    canClaim: false,
    announcedContractsMicro: null,
    figures: { entryPriceUsd: null, markPriceUsd: null, valueUsd: null, pnlUsd: null, paysIfRightUsd: null },
  } as never;
  const noop = () => {};

  it("the sale receipt", () => {
    const out = renderToStaticMarkup(
      withData(
        <SoldView
          card="c"
          name="Card"
          received={5_000_000n}
          receipt={{ signature: SIG, network: "devnet" }}
        />,
      ),
    );
    expect(out).toContain(`https://explorer.solana.com/tx/${SIG}?cluster=devnet`);
    expect(out).toContain("View the sale on the explorer");
    expect(
      renderToStaticMarkup(withData(<SoldView card="c" name="Card" received={5_000_000n} />)),
    ).not.toContain("explorer");
  });
  it("the Card after a rip shows the purchase", () => {
    const reveal = {
      card: { address: "CARD", name: "Card", imageUrl: undefined, insuredValue: 1, rarity: undefined },
      buyback: 1n,
      buybackEndsAt: undefined,
      packType: "",
    };
    const props = { reveal, canAct: true, lending: { borrow: true, ripAgain: true }, onSell: noop };
    const out = renderToStaticMarkup(
      withData(<OwnedScreen {...props} receipt={{ signature: SIG, network: "mainnet" }} />),
    );
    expect(out).toContain(`href="https://explorer.solana.com/tx/${SIG}"`);
    expect(out).toContain("View the purchase on the explorer");
    expect(renderToStaticMarkup(withData(<OwnedScreen {...props} />))).not.toContain("explorer.solana.com");
  });
  const now = 1_789_000_200n;
  it("the live Card of a perp shows the borrow, and none without it", () => {
    const props = { screen: openScreen({ loan, now }), actions: IDLE_ACTIONS };
    const out = renderToStaticMarkup(
      withData(<OpenLoan {...props} receipt={{ signature: SIG, network: "devnet" }} />),
    );
    expect(out).toContain(`https://explorer.solana.com/tx/${SIG}?cluster=devnet`);
    expect(out).toContain("View the borrow on the explorer");
    expect(out).not.toContain("Your borrowed money is in your wallet.");
    expect(renderToStaticMarkup(withData(<OpenLoan {...props} />))).not.toContain("explorer.solana.com");
  });
  const betProps = (bet: object) => ({
    screen: openScreen({
      loan,
      now,
      venue: { key: "predict", stored: bet },
      looks: [{ look: "read", value: { stored: bet, read } }],
    }),
    actions: IDLE_ACTIONS,
  });
  it("a sandbox stand-in bet has no transaction of its own: only the borrow shows, and nothing without it", () => {
    const out = renderToStaticMarkup(
      withData(<OpenLoan {...betProps(standIn)} receipt={{ signature: SIG, network: "devnet" }} />),
    );
    expect(out).toContain(`https://explorer.solana.com/tx/${SIG}?cluster=devnet`);
    expect(out.match(/explorer\.solana\.com/g)).toHaveLength(1);
    expect(renderToStaticMarkup(withData(<OpenLoan {...betProps(standIn)} />))).not.toContain(
      "explorer.solana.com",
    );
  });
  it("a bet placed through the API shows two links, each named by what it is", () => {
    const out = renderToStaticMarkup(
      withData(<OpenLoan {...betProps(order)} receipt={{ signature: SIG, network: "devnet" }} />),
    );
    expect(out).toContain("View the borrow on the explorer");
    expect(out).toContain("View the bet on the explorer");
    expect(out).toContain(`tx/${BET_SIG}`);
    expect(out.match(/explorer\.solana\.com/g)).toHaveLength(2);
  });
});

describe("the closed screens and Collect", () => {
  const closed = (
    exit: unknown,
    extra: { mine?: boolean; collected?: { amount: bigint; signature: string } } = {},
  ) =>
    renderToStaticMarkup(
      withData(
        <ClosedLoan
          card="c"
          screen={closedScreen({ exit: exit as never, mine: extra.mine ?? false, name: "Card", ...extra })}
          busy={false}
          onCollect={() => {}}
        />,
      ),
    );
  const sold = {
    kind: "settled",
    loanNumber: 1n,
    card: "C",
    player: "P",
    caller: "BOT",
    price: 25_000_000n,
    toPlayer: 10_000_000n,
    toClaim: true,
    signature: SIG,
  };
  const repaid = { kind: "reclaimed", loanNumber: 1n, player: "P", paid: 10_000_000n, signature: SIG };
  const ours = {
    kind: "forfeited",
    loanNumber: 1n,
    player: "P",
    principal: 1n,
    fee: 1n,
    receiptSwept: 0n,
    signature: SIG,
  };

  it("sold, repaid, ours and taken back each link to the transaction that closed the Loan", () => {
    expect(closed(sold)).toContain("View the sale on the explorer");
    expect(closed(repaid, { mine: true })).toContain("View the repayment on the explorer");
    expect(closed({ ...repaid, paid: 0n }, { mine: true })).toContain(
      `https://explorer.solana.com/tx/${SIG}?cluster=devnet`,
    );
    expect(closed(ours)).toContain("View the closing of the Loan on the explorer");
    for (const exit of [sold, repaid, ours])
      expect(closed(exit).match(/explorer\.solana\.com/g)).toHaveLength(1);
  });
  it("shows none when the exit carries no signature or nothing could be read", () => {
    expect(closed({ ...sold, signature: undefined })).not.toContain("explorer.solana.com");
    expect(closed(undefined)).not.toContain("explorer.solana.com");
  });
  it("after Collect the screen has two links, each named by what it is (QA P4)", () => {
    const out = closed(sold, { collected: { amount: 10_000_000n, signature: COLLECT_SIG } });
    expect(out).toContain("View the sale on the explorer");
    expect(out).toContain("View the collection on the explorer");
    expect(out).toContain(`tx/${COLLECT_SIG}`);
    expect(out).toContain("View sale");
    expect(out).toContain("View payout");
    expect(out.match(/explorer\.solana\.com/g)).toHaveLength(2);
  });
  it("Your Cards says 'Collected $5' with the link beside it once nothing is left, and shows no link alone", () => {
    const band = (props: Record<string, unknown>) =>
      renderToStaticMarkup(withData(<Collect amount={0n} busy={false} onCollect={() => {}} {...props} />));
    const out = band({ collected: { amount: 5_000_000n, signature: COLLECT_SIG } });
    expect(out).toContain("Collected $5");
    expect(out).toContain(`https://explorer.solana.com/tx/${COLLECT_SIG}?cluster=devnet`);
    expect(band({})).toBe("");
    expect(
      band({ amount: 5_000_000n, collected: { amount: 5_000_000n, signature: COLLECT_SIG } }),
    ).not.toContain("explorer.solana.com");
  });
});
