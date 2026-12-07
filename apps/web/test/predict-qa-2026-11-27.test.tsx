import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BetPanel } from "../src/components/BetPanel";
import { TradeTicket } from "../src/components/TradeTicket";
import { SPEC_LIMITS } from "../src/lib/borrow";
import type { Reveal } from "../src/lib/flow";
import type { BetRead } from "../src/lib/predict/betRead";
import { devChoices } from "../src/lib/predict/devData";
import { isCryptoPriceEvent, selectChoices } from "../src/lib/predict/markets";
import { paysLine } from "../src/lib/predict/question";
import type { BetState } from "../src/lib/predict/state";
import type { StoredBet } from "../src/lib/predict/store";
import { formatContracts } from "../src/lib/predict/view";
import { withData } from "./helpers/dataRoot";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/<!-- -->/g, "")
    .replace(/\s+/g, " ");

const reveal: Reveal = {
  packType: "onepiece_50",
  buyback: 51_000_000n,
  buybackEndsAt: new Date(Date.now() + 3 * 86_400_000),
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Otter",
    imageUrl: "/x.webp",
    insuredValue: 60,
    rarity: "Common",
  },
};
const now = BigInt(Math.floor(Date.now() / 1000));
const ticket = (quote?: "none") =>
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
          choices: devChoices(now),
          eventId: "g1",
          outcomeKey: "g1-a:yes",
          ...(quote ? { mainnet: true, quote } : {}),
        }}
      />,
    ),
  );

describe("#3 a receipt without a quote does not state a payout as fact", () => {
  it("says it is an estimate before fees, on the line itself", () => {
    expect(paysLine("Harbor Gulls", "$35.40", true)).toBe("Pays about $35.40 on Harbor Gulls, before fees");
    expect(paysLine("Harbor Gulls", "$35.40")).toBe("Pays $35.40 on Harbor Gulls");
  });
  it("the no-quote ticket shows the estimate wording", () => {
    const words = text(ticket("none"));
    expect(words).toMatch(/Pays about \$[\d.,]+ on Harbor Gulls, before fees/);
    expect(words).not.toMatch(/Pays \$[\d.,]+ on Harbor Gulls/);
  });
});

const bet = {
  kind: "order",
  card: "C",
  loanNumber: 148n,
  owner: "O",
  title: "Ethereum Up or Down",
  label: "Up",
  amount: 5_000_000n,
  signature: "",
  contractsMicro: 14_320_000n,
  closeTime: 100n,
} as unknown as StoredBet;
const read = (state: BetState): BetRead => ({
  state,
  canClaim: false,
  announcedContractsMicro: 14_320_000n,
  figures: {
    entryPriceUsd: 340_000n,
    markPriceUsd: 1_000_000n,
    valueUsd: null,
    pnlUsd: -5_000_000n,
    paysIfRightUsd: 14_320_000n,
  },
});
const panel = (state: BetState, loanOpen: boolean) =>
  text(
    renderToStaticMarkup(withData(<BetPanel bet={bet} read={read(state)} now={50n} loanOpen={loanOpen} />)),
  );

describe("#4 a resolved bet shows its result only", () => {
  it.each([
    { kind: "lost" } as BetState,
    { kind: "won", payoutMicro: 14_320_000n, claim: "claimed" } as BetState,
    { kind: "cancelled" } as BetState,
  ])("%o has no live price and no conditional payout, on the Card or its own screen", (state) => {
    for (const loanOpen of [true, false]) {
      const words = panel(state, loanOpen);
      expect(words).not.toContain("Price now");
      expect(words).not.toContain("Pays if right");
    }
  });
  it("a bet still open keeps both", () => {
    const words = panel({ kind: "open", contractsMicro: 14_320_000n }, true);
    expect(words).toContain("Price now");
    expect(words).toContain("Pays if right");
  });
});

describe("#6 the contracts held are shown", () => {
  it("formats to at most two decimals", () => {
    expect(formatContracts(14_320_000n)).toBe("14.32");
    expect(formatContracts(14_300_000n)).toBe("14.3");
    expect(formatContracts(64_000_000n)).toBe("64");
  });
  it("on an open bet and on a resolved one", () => {
    expect(panel({ kind: "open", contractsMicro: 14_320_000n }, true)).toContain("Contracts 14.32");
    expect(panel({ kind: "lost" }, false)).toContain("Contracts 14.32");
  });
});

describe("#5 crypto means asset prices", () => {
  const feed = JSON.parse(
    readFileSync(new URL("./fixtures/predict-feed-2026-11-28-vps.json", import.meta.url), "utf8"),
  ) as { events: { eventId: string; metadata: { title: string }; category: string }[] };
  const NOW = 1_796_097_540n;
  const choices = selectChoices(feed.events, { now: NOW, deadline: NOW + 68n * 3600n });
  it("leaves out the public-sale commitments in the archived feed", () => {
    expect(feed.events.some((e) => e.eventId === "POLY-1272833")).toBe(true);
    expect(choices.map((c) => c.eventId)).not.toContain("POLY-1272833");
  });
  it("an untagged title counts only when it names a known asset", () => {
    for (const title of ["Total commitments above $5M", "FDV above $1B one day after launch"])
      expect(isCryptoPriceEvent({ category: "crypto", tags: ["crypto"], metadata: { title } }), title).toBe(
        false,
      );
    expect(
      isCryptoPriceEvent({
        category: "crypto",
        tags: ["crypto"],
        metadata: { title: "Bitcoin above ___ on Friday?" },
      }),
    ).toBe(true);
  });
  it("of every crypto event in the archive, keeps price questions and drops the rest", () => {
    const isPrice = (id: string) => {
      const e = feed.events.find((x) => x.eventId === id);
      if (!e) throw new Error(`${id} is not in the archived feed`);
      return isCryptoPriceEvent(e);
    };
    for (const id of [
      "POLY-1437759",
      "POLY-1292829",
      "POLY-1466746",
      "POLY-1464418",
      "POLY-1466224",
      "POLY-1448501",
    ])
      expect(isPrice(id), id).toBe(true);
    for (const id of [
      "POLY-1272833",
      "POLY-91926",
      "POLY-73902",
      "POLY-264031",
      "POLY-161660",
      "POLY-131229",
      "POLY-34768",
    ])
      expect(isPrice(id), id).toBe(false);
  });
});
