import {
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  SolanaError,
} from "@solana/kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { borrowWords, HELD_FACTS, isWaiting } from "../src/components/borrowWords";
import { PLAIN } from "../src/lib/attestMessages";
import { type BorrowState, openBorrowSession } from "../src/lib/borrowSession/session";
import { requestAttestedDraw } from "../src/lib/draw";
import { BET_MOVED, pm } from "../src/lib/followUps/pm";
import type { FollowUp } from "../src/lib/followUps/port";
import { PayoutChanged } from "../src/lib/pm/payoutChanged";
import { GENERIC_FAILURE } from "../src/lib/rpcRetry";
import type { ChoiceOf } from "../src/lib/ticketChoice";
import { ANA, borrow, CARD, fakePorts, fakeWallet, TRADE, until } from "./helpers/borrow-ports";

const BET: ChoiceOf<"pm"> = {
  kind: "pm",
  principal: 5_000_000n,
  minDeadline: 0n,
  pm: {
    market: "So11111111111111111111111111111111111111112",
    side: "yes",
    minimum: 1,
    end: 0,
    title: "Rain?",
  },
};

/** The bet's own adapter, with the parts that read the chain replaced. */
const betInTheDraw = (over: Partial<FollowUp<"pm">> = {}): FollowUp<"pm"> => ({
  rider: {
    ask: () => ({ swap: { market: BET.pm.market, side: "yes", minOutput: "1" } }),
    expect: async () => ({ shown: {} }),
    ...(pm.rider?.refused ? { refused: pm.rider.refused } : {}),
  },
  ...over,
});

/** What Solana's RPC answered Ben's send with on 2026-12-04: the swap's simulation refused the changed payout. */
const refusedInSimulation = (logs: string[]) =>
  new SolanaError(SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE, {
    accounts: null,
    logs,
    returnData: null,
    unitsConsumed: 0n,
  } as never);
const SLIPPAGE = [
  "Program log: AnchorError thrown in programs/pm_amm/src/instructions/swap.rs:171. Error Code: SlippageExceeded. Error Number: 6007. Error Message: Slippage tolerance exceeded.",
  "Program GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y failed: custom program error: 0x1777",
];

const view = (s: BorrowState) => {
  if (!isWaiting(s)) throw new Error(`Not a state the wait draws: ${s.at}`);
  return borrowWords(s, { walletName: "Demo wallet", now: Date.now() });
};
const labels = (s: BorrowState) => view(s).buttons.map((b) => b.label);

async function stoppedAfterDeposit(arrange: (f: ReturnType<typeof fakePorts>) => void, choice = BET) {
  const f = fakePorts();
  f.ports.followUps.pm = betInTheDraw();
  arrange(f);
  const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
  await until(session, (s) => s.at === "idle");
  session.act(borrow(choice));
  const state = await until(session, (s) => s.at === "stopped");
  expect(f.log).toContain("deposit");
  return { state, f, session };
}

afterEach(() => vi.unstubAllGlobals());

describe("a Card-funded bet that fails once the Card is held (the hosted run of 2026-12-04)", () => {
  it("Ana: the Attestor answers 503 with a page that is not its own answer, and she reads that her loan was not prepared", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>error code: 1102</html>", { status: 503 })),
    );
    const answer = await requestAttestedDraw({
      card: CARD as never,
      player: ANA as never,
      principal: 5_000_000n,
      quote: {} as never,
      shown: { termsVersion: 1, maxFee: 0n, minDeadline: 0n },
    });
    expect(answer).toMatchObject({ ok: false, kind: "unavailable", reason: "attestor-unreachable" });
    if (answer.ok) throw new Error("unreachable");

    const { state } = await stoppedAfterDeposit((f) => f.attestWith(answer));
    expect(state).toMatchObject({ step: "borrow", borrowed: false, held: true, again: true });
    expect(view(state).hint).toBe(
      `${PLAIN["attestor-unreachable"]} ${HELD_FACTS} Press Continue to try again, or Back to see your Card, where you can take it back.`,
    );
    expect(labels(state)).toEqual(["Continue", "Back"]);
  });

  it("Ben: the swap's simulation refuses a payout that moved, and he reads that the market moved, with no Continue that would be refused again", async () => {
    const { state, f } = await stoppedAfterDeposit((f) => {
      f.ports.chain.send = async () => {
        throw refusedInSimulation(SLIPPAGE);
      };
    });
    expect(state).toMatchObject({ why: "bet-moved", message: BET_MOVED, held: true, again: false });
    expect(view(state).hint).toBe(
      `${BET_MOVED} ${HELD_FACTS} Press Back to see your Card, where you can choose again or take it back.`,
    );
    expect(labels(state)).toEqual(["Back"]);
    expect(f.log).not.toContain("borrow receipt");
  });

  it("Ben presses Continue with the Card held and the payout has moved: the same words, not the bare refusal", async () => {
    const f = fakePorts({ loan: { state: "deposited", player: ANA, loanNumber: 7n } as never });
    f.ports.followUps.pm = betInTheDraw({
      check: async () => ({ ok: false, message: new PayoutChanged().message, chooseAgain: true }),
    });
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(BET));
    const state = await until(session, (s) => s.at === "stopped");
    expect(state).toMatchObject({ why: "bet-moved", held: true, again: false });
    expect(view(state).hint).toBe(
      `The payout changed. Choose the market again. ${HELD_FACTS} Press Back to see your Card, where you can choose again or take it back.`,
    );
  });

  it("the bet's own check names a moved payout as one to choose again", async () => {
    vi.doMock("../src/lib/pm/market", () => ({ DEV_LOAN: "USDC", MAIN_USDC: "USDC" }));
    vi.doMock("../src/lib/pm/bets", () => ({ buyOrder: () => ({}) }));
    vi.doMock("../src/lib/pm/position", () => ({
      prepare: async () => {
        throw new PayoutChanged();
      },
    }));
    const checked = await pm.check?.({
      choice: BET,
      player: ANA,
      network: "devnet",
      config: { usdcMint: "USDC" } as never,
      confirm: async () => true,
    });
    expect(checked).toEqual({
      ok: false,
      message: "The payout changed. Choose the market again.",
      chooseAgain: true,
    });
    vi.doUnmock("../src/lib/pm/market");
    vi.doUnmock("../src/lib/pm/bets");
    vi.doUnmock("../src/lib/pm/position");
  });

  it("a send the network refused for another reason says the borrow was refused, and Continue stays", async () => {
    const { state } = await stoppedAfterDeposit((f) => {
      f.ports.chain.send = async () => {
        throw refusedInSimulation(["Program log: Error Code: QuoteExpired."]);
      };
    }, TRADE as never);
    expect(state).toMatchObject({ why: "refused", held: true, again: true });
    if (state.at !== "stopped") throw new Error("unreachable");
    expect(state.message).toBe("The Solana network refused the borrow before it went through.");
  });
});

describe("no failure after Secure your Card falls to the generic text", () => {
  const foreign = () => new SyntaxError("Unexpected token < in JSON");
  const stages: [string, (f: ReturnType<typeof fakePorts>) => void, string][] = [
    [
      "Collector Crypt's price cannot be read",
      (f) => {
        f.ports.custody.quote = async () => {
          throw foreign();
        };
      },
      "We could not get Collector Crypt's price for your Card.",
    ],
    [
      "the Attestor's answer cannot be read",
      (f) => {
        f.ports.attestor.attest = async () => {
          throw foreign();
        };
      },
      "We could not prepare your loan just now.",
    ],
    [
      "the bet cannot be checked",
      (f) => {
        f.ports.followUps.pm = betInTheDraw({
          rider: {
            ask: () => ({}),
            expect: async () => {
              throw foreign();
            },
          },
        });
      },
      "We could not check the loan before you sign it.",
    ],
    [
      "the loan's check throws",
      (f) => {
        f.ports.drawCheck.check = async () => {
          throw foreign();
        };
      },
      "We could not check the loan before you sign it.",
    ],
    [
      "the wallet fails to sign",
      (f) => {
        f.ports.chain.sign = async () => {
          throw foreign();
        };
      },
      "Your wallet could not sign the borrow.",
    ],
  ];
  it.each(stages)("%s", async (_name, arrange, words) => {
    const { state } = await stoppedAfterDeposit(arrange);
    if (state.at !== "stopped") throw new Error("unreachable");
    expect(state.message).toBe(words);
    expect(state.message).not.toBe(GENERIC_FAILURE);
    expect(state).toMatchObject({ held: true, borrowed: false, again: true });
    expect(view(state).hint).toContain(HELD_FACTS);
  });

  it("the bet's own check fails on Continue, with the Card already held", async () => {
    const f = fakePorts({ loan: { state: "deposited", player: ANA, loanNumber: 7n } as never });
    f.ports.followUps.pm = betInTheDraw({
      check: async () => {
        throw foreign();
      },
    });
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(BET));
    const state = await until(session, (s) => s.at === "stopped");
    expect(state).toMatchObject({ message: "We could not check the loan before you sign it.", held: true });
  });

  it("the deposit cannot be read back", async () => {
    const f = fakePorts();
    const read = f.ports.card.loan;
    let reads = 0;
    f.ports.card.loan = async (card) => {
      if (f.log.includes("deposit") && reads++ === 0) throw foreign();
      return read(card);
    };
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(TRADE));
    const state = await until(session, (s) => s.at === "stopped");
    expect(state).toMatchObject({
      message: "We could not read your Card's deposit from the Solana network.",
      held: true,
      again: true,
    });
  });
});

describe("the held words", () => {
  it("never say nothing is owed once money was borrowed against the Card", async () => {
    const { state } = await stoppedAfterDeposit((f) => f.refuse("loan-already-drawn"));
    expect(state).toMatchObject({ held: false, again: false });
    expect(view(state).hint).toBe(PLAIN["loan-already-drawn"]);
  });

  it("say what Continue does once: after a refusal that names it, only Back is added", async () => {
    const { state } = await stoppedAfterDeposit((f) => f.refuse("quote-does-not-match"));
    expect(view(state).hint).toBe(
      `${PLAIN["quote-does-not-match"]} ${HELD_FACTS} Press Back to see your Card, where you can take it back.`,
    );
    expect(labels(state)).toEqual(["Continue", "Back"]);
  });

  it("are left out before the Deposit, when the Card never left the wallet", async () => {
    const f = fakePorts();
    f.ports.attestor.preflight = async () => ({ refused: true, reason: "pool-full", message: "RAW" });
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(TRADE));
    const state = await until(session, (s) => s.at === "stopped");
    expect(state).toMatchObject({ held: false });
    expect(view(state).hint).not.toContain(HELD_FACTS);
  });
});
