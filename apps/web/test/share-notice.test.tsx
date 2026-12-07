import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClosedLoan } from "../src/components/ClosedLoan";
import { Collect } from "../src/components/Collect";
import { ShareNotice } from "../src/components/ShareNotice";
import { SoldView } from "../src/components/SoldView";
import { showsNoCards } from "../src/lib/giveUp";
import { withData } from "./helpers/dataRoot";
import { closedScreen } from "./helpers/loan-screens";

const SIG = "5UJFX1VSSLjxeSSTcEZdnuRgDY8S9BJa6eLRbFZ6oaZ8mMvMbTPA7G6m7M3f1s8S66D4he39WQa8SSGsvibdcV72";

describe("the notice on the main page", () => {
  it("says what is waiting and opens Your Cards, with nothing to press to collect", () => {
    const html = renderToStaticMarkup(withData(<ShareNotice amount={3_730_000n} />));
    expect(html).toContain("$3.73");
    expect(html).toContain("is waiting for you");
    expect(html).toContain('href="/cards"');
    expect(html).toContain("Your Cards");
    expect(html).not.toContain("<button");
    expect(html).not.toMatch(/Collect|winnings|losses|profit/i);
  });

  it("is absent when nothing waits", () => {
    expect(renderToStaticMarkup(withData(<ShareNotice amount={0n} />))).toBe("");
  });

  it("is the only thing the main page shows about a share: App never collects", () => {
    const app = readFileSync(new URL("../src/components/App.tsx", import.meta.url), "utf8");
    expect(app).not.toMatch(/collectClaim|<Collect\b/);
  });
});

describe("Your Cards and the Card's screen still offer Collect for everything the main page's banner covered", () => {
  const band = (amount: bigint) =>
    renderToStaticMarkup(withData(<Collect amount={amount} busy={false} onCollect={() => {}} />));
  const closed = (exit: unknown, claimable: bigint) =>
    renderToStaticMarkup(
      withData(
        <ClosedLoan
          card="c"
          screen={closedScreen({ exit: exit as never, mine: false, name: "Card", claim: claimable })}
          busy={false}
          onCollect={() => {}}
        />,
      ),
    );

  it("a share waiting from any Card, or from several: Your Cards has the Collect band with the whole amount", () => {
    const html = band(3_730_000n);
    expect(html).toContain("Your share is ready");
    expect(html).toContain("$3.73");
    expect(html).toContain(">Collect<");
  });

  it("a share waiting and no Cards at all: Your Cards is not the empty invitation, so the band is reachable", () => {
    expect(showsNoCards({ cards: 0, sold: 0, claimable: 3_730_000n })).toBe(false);
    expect(showsNoCards({ cards: 0, sold: 0, claimable: 0n })).toBe(true);
  });

  it("a Card sold by a stranger's Settle: its closed screen offers Collect with the amount", () => {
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
    expect(closed(sold, 10_000_000n)).toContain("Collect $10");
  });

  it("a Card that became ours with a receipt waiting: its closed screen offers Collect", () => {
    const ours = {
      kind: "forfeited",
      loanNumber: 1n,
      player: "P",
      principal: 1n,
      fee: 1n,
      receiptSwept: 2_000_000n,
      signature: SIG,
    };
    expect(closed(ours, 2_000_000n)).toContain("Collect $2");
  });

  it("nothing waiting: no Collect anywhere", () => {
    expect(band(0n)).toBe("");
    expect(
      closed({ kind: "reclaimed", loanNumber: 1n, player: "P", paid: 1n, signature: SIG }, 0n),
    ).not.toContain("Collect $");
  });
});

describe("explorer links sit beside what they prove", () => {
  it("the sale link is its own row under the payout", () => {
    const html = renderToStaticMarkup(
      withData(
        <SoldView
          card="c"
          name="Card"
          received={5_000_000n}
          receipt={{ signature: SIG, network: "devnet" }}
        />,
      ),
    );
    expect(html).toMatch(
      /<dt class="rcpt-label">Paid to you<\/dt>.*<a class="rcpt-link" href="[^"]+\/tx\/[^"]+"/,
    );
  });
});
