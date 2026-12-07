import { describe, expect, it } from "vitest";
import type { CardInfo } from "../src/lib/cardInfo";
import type { LoanExit } from "../src/lib/exit";
import { derive, fold, initial, type Observation, type Offer } from "../src/lib/loanModel";
import type { OpenLoan } from "../src/lib/loans";
import type { Position } from "../src/lib/pm/position";
import type { SimulatedTrade } from "../src/lib/trade";

const T = 1_800_000_000_000;
const SEC = BigInt(T / 1000);
const CARD = "So11111111111111111111111111111111111111112";
const ANA = "AnaWa11et1111111111111111111111111111111111";
const BOT = "BotWa11et1111111111111111111111111111111111";
const CC = "CCBuyback111111111111111111111111111111111";

const loan = (over: Partial<OpenLoan> = {}): OpenLoan => ({
  address: "Loan1111111111111111111111111111111111111111" as never,
  state: "drawn",
  standard: "core",
  card: CARD as never,
  player: ANA as never,
  loanNumber: 7n,
  principal: 30_000_000n,
  fee: 300_000n,
  floor: 38_000_000n,
  windowEnd: SEC + 86_400n,
  deadline: SEC + 7_200n,
  depositedAt: SEC - 600n,
  drawnAt: SEC - 500n,
  recoveryAt: SEC + 82_800n,
  ...over,
});
const info = (owner = ANA): CardInfo => ({
  standard: "core",
  borrowable: true,
  address: CARD,
  name: "Otter",
  imageUrl: "https://img/otter.png",
  owner,
});
const ref = { card: CARD, loanNumber: 7n };
const trade: SimulatedTrade = {
  simulated: true,
  card: CARD,
  loanNumber: 7n,
  market: "SOL",
  side: "long",
  leverage: 5,
  collateral: 30_000_000n,
  status: "open",
  requestedAt: T - 400_000,
  entryPrice: 140_000_000n,
  filledAt: T - 400_000,
};
const settled = (caller: string): LoanExit => ({
  kind: "settled",
  loanNumber: 7n,
  card: CARD,
  caller,
  player: ANA,
  price: 51_000_000n,
  toPlayer: 20_700_000n,
  toClaim: caller !== ANA,
  signature: "sale-sig",
});

const at = (ms: number) => T + ms;
const open = (viewer: string | undefined, extra: Observation[] = [], over: Partial<OpenLoan> = {}) =>
  fold(initial({ card: CARD, viewer, network: "devnet", now: T }), [
    { of: "loan", at: at(0), value: loan(over) },
    { of: "info", at: at(0), value: info() },
    ...extra,
  ]);
const offers = (list: Offer[]) => Object.fromEntries(list.map((o) => [o.exit, o]));

describe("the open Loan", () => {
  it("1. Ana, practice perps trade, two hours to the Deadline: figures, Repay and Give up open", () => {
    const screen = derive(
      open(ANA, [
        { of: "stored", at: at(1), for: "loan:7", ref, venue: { key: "practice", stored: trade } },
        { of: "venue", at: at(2), look: "price", value: 147_000_000n },
      ]),
    );
    expect(screen.kind).toBe("open");
    if (screen.kind !== "open") return;
    expect(screen.viewer).toBe("player");
    expect(screen.owed).toBe(30_300_000n);
    expect(screen.overdue).toBe(false);
    expect(screen.venue.key).toBe("practice");
    if (screen.venue.key !== "practice") return;
    expect(screen.venue.price).toBe(147_000_000n);
    expect(screen.venue.mark?.pnl).toBe(7_500_000n);
    expect(screen.venue.mark?.liquidationPrice).toBe(112_000_000n);
    expect(offers(screen.exits)).toEqual({
      repay: { exit: "repay", open: true, amount: 30_300_000n },
      giveup: { exit: "giveup", open: true, amount: 30_300_000n },
    });
  });

  it("2. Ben, prediction-market bet that won: Repay with the winnings open", () => {
    const position: Position = {
      owner: ANA,
      market: "Market111111111111111111111111111111111111",
      side: "yes",
      title: "Will it rain?",
      signature: "swap-sig",
    } as Position;
    const screen = derive(
      open(ANA, [
        { of: "stored", at: at(1), for: "loan:7", ref, venue: { key: "pm", stored: position } },
        {
          of: "venue",
          at: at(2),
          look: "read",
          value: { title: "Will it rain?", amount: 48_390_000, winner: 1, end: 0, worth: 48_390_000 },
        },
      ]),
    );
    expect(screen.kind).toBe("open");
    if (screen.kind !== "open") return;
    expect(offers(screen.exits)["repay-with-winnings"]).toEqual({
      exit: "repay-with-winnings",
      open: true,
      amount: 48_390_000n,
    });
    expect(offers(screen.exits).repay?.open).toBe(true);
  });

  it("2b. Ben, predict bet that won: Claim open beside Repay", () => {
    const bet = { kind: "stand-in" } as never;
    const read = {
      state: { kind: "won" },
      canClaim: true,
      announcedContractsMicro: null,
      figures: {
        entryPriceUsd: null,
        markPriceUsd: null,
        valueUsd: null,
        pnlUsd: null,
        paysIfRightUsd: 64_520_000n,
      },
    };
    const screen = derive(
      open(ANA, [
        { of: "stored", at: at(1), for: "loan:7", ref, venue: { key: "predict", stored: bet } },
        { of: "venue", at: at(2), look: "read", value: { stored: bet, read } },
      ]),
    );
    expect(screen.kind === "open" && offers(screen.exits)).toMatchObject({
      repay: { open: true },
      "claim-winnings": { open: true, amount: 64_520_000n },
    });
  });

  it("6. a viewer who is not the Player sees every Exit listed and none open", () => {
    const screen = derive(
      open("Stranger11111111111111111111111111111111111", [
        { of: "stored", at: at(1), for: "loan:7", ref, venue: { key: "practice", stored: trade } },
      ]),
    );
    expect(screen.kind === "open" && screen.viewer).toBe("other");
    if (screen.kind !== "open") return;
    expect(screen.exits.map((o) => [o.exit, o.open, o.why])).toEqual([
      ["repay", false, "not-player"],
      ["giveup", false, "not-player"],
    ]);
    const noWallet = derive(
      open(undefined, [{ of: "stored", at: at(1), for: "loan:7", ref, venue: { key: "none", stored: {} } }]),
    );
    expect(noWallet.kind === "open" && noWallet.exits.map((o) => o.why)).toEqual(["no-wallet", "no-wallet"]);
  });

  it("is overdue once the Deadline has passed", () => {
    const screen = derive(
      open(ANA, [{ of: "stored", at: at(1), for: "loan:7", ref, venue: { key: "none", stored: {} } }], {
        deadline: SEC - 1n,
      }),
    );
    expect(screen.kind === "open" && screen.overdue).toBe(true);
  });
});

describe("a Draw this screen just saw land", () => {
  const opened = () => initial({ card: CARD, viewer: ANA, network: "devnet", now: T, catchUp: true });

  it("3. Ana just borrowed and the node still shows the Loan as deposited: loading, never Card deposited", () => {
    const lagging = fold(opened(), [
      { of: "info", at: at(0), value: info() },
      { of: "loan", at: at(0), value: loan({ state: "deposited" }) },
    ]);
    expect(derive(lagging).kind).toBe("loading");
    const caughtUp = fold(lagging, [
      { of: "loan", at: at(1500), value: loan() },
      { of: "stored", at: at(1501), for: "loan:7", ref, venue: { key: "none", stored: {} } },
    ]);
    expect(derive(caughtUp).kind).toBe("open");
  });

  it("waits for eight reads that lag; the ninth read is believed", () => {
    const reads = (n: number): Observation[] =>
      Array.from({ length: n }, (_, i) => ({
        of: "loan",
        at: at(i * 1500),
        value: loan({ state: "deposited" }),
      }));
    const base = fold(opened(), [{ of: "info", at: at(0), value: info() }]);
    expect(derive(fold(base, reads(8))).kind).toBe("loading");
    expect(derive(fold(base, reads(9))).kind).toBe("deposited");
  });
});

describe("a deposited Card with nothing drawn", () => {
  it("says whether the viewer is its Player, so only the Player reads it as their own", () => {
    const deposited = { state: "deposited" as const };
    expect(derive(open(ANA, [], deposited))).toMatchObject({ kind: "deposited", isPlayer: true });
    expect(derive(open(BOT, [], deposited))).toMatchObject({ kind: "deposited", isPlayer: false });
    expect(derive(open(undefined, [], deposited))).toMatchObject({ kind: "deposited", isPlayer: false });
  });
});

describe("the closed Loan", () => {
  const closed = (owner: string, exit: LoanExit | undefined, claim: bigint, extra: Observation[] = []) =>
    fold(initial({ card: CARD, viewer: ANA, network: "devnet", now: T }), [
      { of: "loan", at: at(0), value: null },
      { of: "info", at: at(0), value: info(owner) },
      { of: "claim", at: at(0), value: claim },
      { of: "stored", at: at(1), for: "closed", ref, venue: { key: "practice", stored: trade } },
      { of: "lastExit", at: at(2), value: exit },
      ...extra,
    ]);

  it("4. the Settle Bot sold Carla's Card while her screen was open: sold, Collect open", () => {
    const watched = fold(open(ANA, [{ of: "claim", at: at(0), value: 0n }]), [
      { of: "stored", at: at(1), for: "loan:7", ref, venue: { key: "practice", stored: trade } },
      { of: "loan", at: at(10_000), value: null },
      { of: "info", at: at(10_001), value: info(CC) },
      { of: "stored", at: at(10_002), for: "closed", ref, venue: { key: "practice", stored: trade } },
      { of: "claim", at: at(10_003), value: 20_700_000n },
      { of: "lastExit", at: at(10_003), value: settled(BOT) },
    ]);
    const screen = derive(watched);
    expect(screen.kind).toBe("closed");
    if (screen.kind !== "closed") return;
    expect(screen.how).toMatchObject({ kind: "sold", by: "bot" });
    expect(screen.exits).toEqual([{ exit: "collect", open: true, amount: 20_700_000n }]);
  });

  it("4b. before the last Exit is read, the sale reads as sold but unread", () => {
    const screen = derive(
      fold(initial({ card: CARD, viewer: ANA, network: "devnet", now: T }), [
        { of: "loan", at: at(0), value: null },
        { of: "info", at: at(0), value: info(CC) },
        { of: "stored", at: at(1), for: "closed", ref, venue: { key: "practice", stored: trade } },
      ]),
    );
    expect(screen.kind === "closed" && screen.how).toEqual({ kind: "sold-unread" });
  });

  it("5. Dan's Loan was forfeited after the Grace Period", () => {
    const forfeited: LoanExit = {
      kind: "forfeited",
      loanNumber: 7n,
      card: CARD,
      player: ANA,
      principal: 30_000_000n,
      fee: 300_000n,
      receiptSwept: 0n,
    };
    const screen = derive(closed("Treasury1111111111111111111111111111111111", forfeited, 0n));
    expect(screen.kind === "closed" && screen.how.kind).toBe("forfeited");
    expect(screen.kind === "closed" && screen.exits).toEqual([]);
  });

  it.each([
    ["repaid", { kind: "reclaimed", loanNumber: 7n, card: CARD, player: ANA, paid: 30_300_000n }, ANA],
    ["returned-free", { kind: "reclaimed", loanNumber: 7n, card: CARD, player: ANA, paid: 0n }, ANA],
    ["back", undefined, ANA],
    ["sold", settled(ANA), CC],
  ] as const)("reads %s", (kind, exit, owner) => {
    const screen = derive(closed(owner, exit as LoanExit | undefined, 0n));
    expect(screen.kind === "closed" && screen.how.kind).toBe(kind);
  });
});
