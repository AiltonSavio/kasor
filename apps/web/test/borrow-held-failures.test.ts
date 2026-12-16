import {
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  SolanaError,
} from "@solana/kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { borrowWords, HELD_FACTS, isWaiting } from "../src/components/borrowWords";
import { PLAIN } from "../src/lib/attestMessages";
import { type BorrowState, openBorrowSession } from "../src/lib/borrowSession/session";
import { requestAttestedDraw } from "../src/lib/draw";
import { GENERIC_FAILURE } from "../src/lib/rpcRetry";
import type { TicketChoice } from "../src/lib/ticketChoice";
import { ANA, borrow, CARD, fakePorts, fakeWallet, TRADE, until } from "./helpers/borrow-ports";

const refusedInSimulation = (logs: string[]) =>
  new SolanaError(SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE, {
    accounts: null,
    logs,
    returnData: null,
    unitsConsumed: 0n,
  } as never);
const view = (s: BorrowState) => {
  if (!isWaiting(s)) throw new Error(`Not a state the wait draws: ${s.at}`);
  return borrowWords(s, { walletName: "Demo wallet", now: Date.now() });
};
const labels = (s: BorrowState) => view(s).buttons.map((b) => b.label);

async function stoppedAfterDeposit(
  arrange: (f: ReturnType<typeof fakePorts>) => void,
  choice: TicketChoice = TRADE,
) {
  const f = fakePorts();
  arrange(f);
  const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
  await until(session, (s) => s.at === "idle");
  session.act(borrow(choice));
  const state = await until(session, (s) => s.at === "stopped");
  expect(f.log).toContain("deposit");
  return { state, f, session };
}

afterEach(() => vi.unstubAllGlobals());

describe("a Borrow that fails once the Card is held", () => {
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

  it("a send the network refused for another reason says the borrow was refused, and Continue stays", async () => {
    const { state } = await stoppedAfterDeposit((f) => {
      f.ports.chain.send = async () => {
        throw refusedInSimulation(["Program log: Error Code: QuoteExpired."]);
      };
    });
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
      "We could not get the vault's price for your Card.",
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

  it("a malformed split address fails the seat rider's check after Deposit", async () => {
    const { state, f } = await stoppedAfterDeposit(() => {}, {
      kind: "seat",
      principal: 10_040_000n,
      minDeadline: 0n,
      seat: { split: "invalid", answer: 0 },
      label: "Charizard",
    });
    expect(f.log).toContain("attest with seat");
    expect(state).toMatchObject({
      message: "We could not check the loan before you sign it.",
      held: true,
      borrowed: false,
      again: true,
    });
    expect(view(state).hint).toContain(HELD_FACTS);
    expect(labels(state)).toEqual(["Continue", "Back"]);
  });

  it("the trade's own check fails on Continue, with the Card already held", async () => {
    const f = fakePorts({ loan: { state: "deposited", player: ANA, loanNumber: 7n } as never });
    f.adapters.perps = {
      ...f.adapters.perps,
      check: async () => {
        throw foreign();
      },
    };
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(TRADE));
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
