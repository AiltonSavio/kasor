// @vitest-environment happy-dom
import { SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, SolanaError } from "@solana/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openBorrowSession } from "../src/lib/borrowSession/session";
import { ConfirmationUnknown, transactionSignature } from "../src/lib/chain";
import { pm } from "../src/lib/followUps/pm";
import type { FollowUp } from "../src/lib/followUps/port";
import { keepAttempt, remembered } from "../src/lib/pm/position";
import { ON_CHAIN_FAILURE } from "../src/lib/rpcRetry";
import type { ChoiceOf } from "../src/lib/ticketChoice";
import { ANA, borrow, CARD, fakePorts, fakeWallet, until } from "./helpers/borrow-ports";

const pick = {
  market: "4x4LvrBgN4PWoXWqnmgtMZFSAb8SivsmnoN4S4godmFy",
  side: "yes" as const,
  minimum: 9_248_186,
};

const BET: ChoiceOf<"pm"> = {
  kind: "pm",
  principal: 20_000_000n,
  minDeadline: 0n,
  pm: { ...pick, end: 0, title: "Rain?" },
};

const REF = { card: CARD as never, loanNumber: 7n };
const PENDING = (signature: string) => ({ signature, lastValidBlockHeight: "100" });
/** The signature the fake wallet's Draw carries: the one the pending bet is kept under. */
const DRAW_SIGNATURE = transactionSignature(
  (() => {
    const bytes = new Uint8Array(66);
    bytes[0] = 1;
    bytes.fill(2, 1, 65);
    return bytes;
  })(),
);

/** The real pm rider (what it asks the Attestor for, what it keeps), without the reads that need the network. */
const bet = (): FollowUp<"pm"> => ({
  ...pm,
  check: undefined,
  rider: { ...pm.rider, expect: async () => ({ shown: {} }) } as NonNullable<FollowUp<"pm">["rider"]>,
});

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

async function pressBorrow(f: ReturnType<typeof fakePorts>) {
  const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
  await until(session, (s) => s.at === "idle");
  session.act(borrow(BET));
  return session;
}

describe("a borrow for a bet", () => {
  it("is one approval: pending under its signature before it is sent, placed once confirmed", async () => {
    const f = fakePorts();
    f.ports.followUps.pm = bet();
    const asked: unknown[] = [];
    const attest = f.ports.attestor.attest;
    f.ports.attestor.attest = (ask) => {
      asked.push((ask as { swap?: unknown }).swap);
      return attest(ask);
    };
    let duringSend: unknown;
    const send = f.ports.chain.send;
    f.ports.chain.send = (...args) => {
      duringSend = remembered(REF)?.pending;
      return send(...args);
    };
    const session = await pressBorrow(f);
    await until(session, (s) => s.at === "done");
    expect(asked).toEqual([{ market: pick.market, side: "yes", minOutput: "9248186" }]);
    expect(f.log.filter((l) => l === "sign draw")).toHaveLength(1);
    expect(duringSend).toEqual(PENDING(DRAW_SIGNATURE));
    expect(f.log.at(-1)).toBe("borrow receipt");
    const placed = remembered(REF);
    expect(placed).toMatchObject({ signature: DRAW_SIGNATURE, market: pick.market, owner: ANA });
    expect(placed).not.toHaveProperty("pending");
  });

  it.each(["swap-unavailable", "swap-too-large", "swap-market-closed", "paused"])(
    "borrows nothing after %s: the Attestor is asked once and nothing is signed",
    async (reason) => {
      const f = fakePorts();
      f.ports.followUps.pm = bet();
      f.refuse(reason);
      const session = await pressBorrow(f);
      expect(await until(session, (s) => s.at === "stopped")).toMatchObject({ borrowed: false });
      expect(f.log.filter((l) => l.startsWith("attest"))).toEqual(["attest with bet"]);
      expect(f.log).not.toContain("sign draw");
      expect(remembered(REF)).toBeNull();
    },
  );

  it("refuses to sign a Draw without the bet (a server that dropped it)", async () => {
    const f = fakePorts();
    f.ports.followUps.pm = { ...pm, check: undefined };
    f.attestWith({
      ok: true,
      transaction: "CQkJ",
      blockhash: "x",
      lastValidBlockHeight: "100",
      draw: {} as never,
    });
    const checked = vi.fn(async () => ({ ok: true as const }));
    f.ports.drawCheck.check = checked;
    const session = await pressBorrow(f);
    const stopped = await until(session, (s) => s.at === "stopped");
    expect(stopped.at === "stopped" && stopped.message).toMatch(/bet/);
    expect(checked).not.toHaveBeenCalled();
    expect(f.log).not.toContain("sign draw");
  });

  it("refuses to sign a bundle the browser's own check rejects", async () => {
    const f = fakePorts();
    f.ports.followUps.pm = bet();
    f.ports.drawCheck.check = async () =>
      ({ ok: false, message: "The loan the server prepared places a different bet." }) as never;
    const session = await pressBorrow(f);
    const stopped = await until(session, (s) => s.at === "stopped");
    expect(stopped.at === "stopped" && stopped.message).toMatch(/different bet/);
    expect(f.log).not.toContain("sign draw");
  });

  it("sends nothing when this browser cannot save the pending bet", async () => {
    const f = fakePorts();
    f.ports.followUps.pm = bet();
    const full = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    const session = await pressBorrow(f);
    const stopped = await until(session, (s) => s.at === "stopped");
    full.mockRestore();
    expect(stopped.at === "stopped" && stopped.message).toMatch(/could not save/);
    expect(f.log.some((l) => l.startsWith("send draw"))).toBe(false);
  });

  it("sends nothing while another tab's borrow and bet for this Card is unresolved: only one can land", async () => {
    const f = fakePorts();
    f.ports.followUps.pm = bet();
    keepAttempt(REF, { market: pick.market, side: "yes", title: "Rain?", owner: ANA }, PENDING("OtherTab"));
    const session = await pressBorrow(f);
    const stopped = await until(session, (s) => s.at === "stopped");
    expect(stopped.at === "stopped" && stopped.message).toMatch(/another tab|being confirmed/i);
    expect(f.log.some((l) => l.startsWith("send draw"))).toBe(false);
    expect(remembered(REF)?.pending?.signature).toBe("OtherTab");
  });

  it("keeps the bundle pending when its confirmation never came, or our proxy answered 502", async () => {
    for (const failure of [
      new ConfirmationUnknown("sig-BUNDLE"),
      new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
        headers: new Headers(),
        message: "Bad Gateway",
        statusCode: 502,
      }),
    ]) {
      localStorage.clear();
      const f = fakePorts();
      f.ports.followUps.pm = bet();
      f.ports.chain.send = async () => {
        throw failure;
      };
      const session = await pressBorrow(f);
      await until(session, (s) => s.at === "unconfirmed");
      expect(remembered(REF)?.pending).toEqual(PENDING(DRAW_SIGNATURE));
    }
  });

  it("forgets the bet when the chain refused the bundle: no Loan, no bet", async () => {
    const f = fakePorts();
    f.ports.followUps.pm = bet();
    f.ports.chain.send = async () => {
      throw new Error(ON_CHAIN_FAILURE);
    };
    const session = await pressBorrow(f);
    await until(session, (s) => s.at === "stopped");
    expect(remembered(REF)).toBeNull();
    expect(f.log).not.toContain("borrow receipt");
  });
});
