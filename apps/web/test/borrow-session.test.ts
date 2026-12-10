import { describe, expect, it } from "vitest";
import { SEAT_NOT_TAKEN } from "../src/lib/borrowSession/run";
import { openBorrowSession, SEAT_STEP_MS } from "../src/lib/borrowSession/session";
import { TransactionExpired } from "../src/lib/chain";
import { NOTHING_PAID } from "../src/lib/flow";
import { pack } from "../src/lib/followUps/pack";
import type { FollowUp } from "../src/lib/followUps/port";
import { NETWORK_BUSY } from "../src/lib/rpcRetry";
import type { ChoiceOf } from "../src/lib/ticketChoice";
import { ANA, BEN, borrow, CARD, fakePorts, fakeWallet, flush, TRADE, until } from "./helpers/borrow-ports";

const SIMULATED = { market: "SOL" } as never;

/** A perps trade that fails on its first try and opens on the next. */
function tradeFailingOnce(log: string[]): FollowUp<"perps"> {
  let tries = 0;
  return {
    after: async ({ ref, carry, progress }) => {
      progress({ step: "place", approving: false });
      tries++;
      log.push(`trade try ${tries} on Loan ${ref.loanNumber}${carry ? " (again)" : ""}`);
      return tries === 1
        ? { ok: false, message: "Phoenix refused the order.", again: true }
        : { ok: true, placed: { trade: SIMULATED } };
    },
  };
}

describe("story 1: Ana's trade fails after the Draw landed", () => {
  it("offers the trade again, and again runs the trade only, after one check that the Loan is still drawn under the same Loan number", async () => {
    const f = fakePorts();
    f.adapters.perps = tradeFailingOnce(f.log);
    const ana = fakeWallet();
    const session = openBorrowSession(CARD, f.ports, ana.wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(TRADE));
    const stopped = await until(session, (s) => s.at === "stopped");
    expect(stopped).toMatchObject({
      at: "stopped",
      step: "place",
      borrowed: true,
      again: true,
      message: "Phoenix refused the order.",
    });
    expect(f.log).toEqual([
      "read loan",
      "deposit",
      "read loan",
      "attest",
      "sign draw",
      "send draw: lands",
      "borrow receipt",
      "trade try 1 on Loan 7",
    ]);
    f.log.length = 0;
    session.act("again");
    expect(await until(session, (s) => s.at === "done")).toMatchObject({
      at: "done",
      result: { trade: SIMULATED },
    });
    expect(f.log).toEqual(["read loan", "trade try 2 on Loan 7 (again)"]);
  });

  it("lands on the Card instead when the Loan is no longer drawn under that Loan number", async () => {
    const f = fakePorts();
    f.adapters.perps = tradeFailingOnce(f.log);
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(TRADE));
    await until(session, (s) => s.at === "stopped");
    f.repaid();
    f.log.length = 0;
    session.act("again");
    expect(await until(session, (s) => s.at === "gone")).toMatchObject({ to: { to: "card", reload: true } });
    expect(f.log).toEqual(["read loan"]);
  });
});

const BET: ChoiceOf<"pm"> = {
  kind: "pm",
  principal: 20_000_000n,
  minDeadline: 0n,
  pm: {
    market: "Market11111111111111111111111111111111111111",
    side: "yes",
    minimum: 1,
    end: 0,
    title: "Rain?",
  },
};

/** A prediction-market bet riding in the Draw, with its pending-bet record logged. */
function betInTheDraw(log: string[]): FollowUp<"pm"> {
  return {
    rider: {
      ask: () => ({ swap: { market: BET.pm.market, side: "yes", minOutput: "1" } }),
      expect: async () => ({ shown: {} }),
      record: {
        keep: async () => {
          log.push("keep pending bet");
          return { ok: true };
        },
        resolve: async ({ landed }) => {
          log.push(`resolve pending bet: ${landed ? "placed" : "forgotten"}`);
        },
      },
    },
  };
}

describe("story 2: Ben's bet rides in the Draw and its answer is lost", () => {
  it("keeps the pending bet before the send, waits as unconfirmed, and finishes when the chain shows it landed", async () => {
    const f = fakePorts();
    f.adapters.pm = betInTheDraw(f.log);
    f.sendWill("lost");
    const session = openBorrowSession(CARD, f.ports, fakeWallet(BEN).wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(BET));
    expect(await until(session, (s) => s.at === "unconfirmed")).toMatchObject({ about: { choice: BET } });
    expect(f.log.slice(-4)).toEqual(["sign draw", "keep pending bet", "send draw: lost", "resolve draw"]);
    await f.resolveWith({ landed: true });
    expect(await until(session, (s) => s.at === "done")).toMatchObject({ result: {} });
    expect(f.log.slice(-2)).toEqual(["borrow receipt", "resolve pending bet: placed"]);
  });

  it("stops with Continue when the chain shows it did not land, and the pending bet is forgotten", async () => {
    const f = fakePorts();
    f.adapters.pm = betInTheDraw(f.log);
    f.sendWill("lost");
    const session = openBorrowSession(CARD, f.ports, fakeWallet(BEN).wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(BET));
    await until(session, (s) => s.at === "unconfirmed");
    await f.resolveWith({ landed: false, error: new TransactionExpired() });
    expect(await until(session, (s) => s.at === "stopped")).toMatchObject({
      step: "borrow",
      borrowed: false,
      again: true,
    });
    expect(f.log.at(-1)).toBe("resolve pending bet: forgotten");
  });

  it("Back while it is unconfirmed lands on the Card, which checks with Solana; the pending bet stays kept", async () => {
    const f = fakePorts();
    f.adapters.pm = betInTheDraw(f.log);
    f.sendWill("lost");
    const session = openBorrowSession(CARD, f.ports, fakeWallet(BEN).wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(BET));
    await until(session, (s) => s.at === "unconfirmed");
    session.act("leave");
    expect(session.state).toMatchObject({ at: "gone", to: { to: "card", recheck: true } });
    await flush();
    expect(f.log.at(-1)).toBe("resolve draw");
  });
});

describe("story 3: Ana leaves during the Attestor wait", () => {
  it("nothing more is signed and the Card stays deposited; back on the Card she continues without a Deposit", async () => {
    const f = fakePorts();
    let answer: (a: Awaited<ReturnType<typeof f.ports.attestor.attest>>) => void = () => {};
    f.attestWith(new Promise((resolve) => (answer = resolve)));
    const ana = fakeWallet();
    const first = openBorrowSession(CARD, f.ports, ana.wallet);
    await until(first, (s) => s.at === "idle");
    first.act(borrow());
    await until(first, () => f.log.includes("attest"));
    expect(first.state).toMatchObject({ at: "running", step: "borrow" });
    first.act("leave");
    expect(first.state).toEqual({ at: "gone", to: { to: "card" }, deposited: true });
    answer({ ok: true, transaction: "CQkJ", blockhash: "x", lastValidBlockHeight: "100", draw: {} as never });
    await flush();
    expect(f.log).not.toContain("sign draw");
    expect(first.state.at).toBe("gone");

    f.log.length = 0;
    const back = openBorrowSession(CARD, f.ports, ana.wallet);
    expect(await until(back, (s) => s.at === "idle")).toEqual({ at: "idle", deposited: true });
    back.act(borrow());
    expect(back.state).toMatchObject({ at: "running", step: "borrow" });
    await until(back, (s) => s.at === "done");
    expect(f.log).not.toContain("deposit");
  });

  it("when the terms moved meanwhile, Continue takes her to the ticket for new ones", async () => {
    const f = fakePorts({ loan: { state: "deposited", player: ANA, loanNumber: 7n } as never });
    f.refuse("deadline-below-min");
    const back = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(back, (s) => s.at === "idle");
    back.act(borrow());
    expect(await until(back, (s) => s.at === "stopped")).toMatchObject({
      why: "new-terms",
      again: true,
      borrowed: false,
    });
    back.act("again");
    expect(back.state).toEqual({ at: "gone", to: { to: "ticket", freshTerms: true }, deposited: true });
  });
});

const SEAT: ChoiceOf<"seat"> = {
  kind: "seat",
  principal: 20_000_000n,
  minDeadline: 0n,
  seat: { split: "Sp1it11111111111111111111111111111111111111", answer: 1 },
  label: "Charizard",
};

describe("story 4: Carla's seat in an open split is taken meanwhile", () => {
  it("the Attestor's refusal stops the borrow with nothing to try again, and Back lands on her deposited Card", async () => {
    const f = fakePorts();
    f.refuse("split-seat-taken");
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(SEAT));
    expect(await until(session, (s) => s.at === "stopped")).toMatchObject({
      why: "seat-gone",
      again: false,
      borrowed: false,
    });
    expect(f.log).toContain("attest with seat");
    session.act("leave");
    expect(session.state).toMatchObject({ at: "gone", to: { to: "card" }, deposited: true });
  });

  it("a Draw that surely did not land means the seat was taken first", async () => {
    const f = fakePorts();
    f.sendWill("not-landed");
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(SEAT));
    expect(await until(session, (s) => s.at === "stopped")).toMatchObject({
      why: "seat-gone",
      again: false,
      message: SEAT_NOT_TAKEN,
    });
  });

  it("a seat taken shows its step for a moment, then lands on the split", async () => {
    const f = fakePorts();
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(SEAT));
    await until(session, (s) => s.at === "running" && s.step === "place");
    await f.clock.advance(SEAT_STEP_MS - 1);
    expect(session.state).toMatchObject({ at: "running", step: "place", wallet: false });
    await f.clock.advance(1);
    expect(session.state).toMatchObject({ at: "gone", to: { to: "split", split: SEAT.seat.split } });
  });
});

describe("story 5: the wallet changes account mid-run", () => {
  it("ends the run where it stands: the signature asked of the old account is dropped and nothing is sent", async () => {
    const f = fakePorts();
    const ana = fakeWallet(ANA, false);
    const session = openBorrowSession(CARD, f.ports, ana.wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    await until(session, () => ana.asked.length === 1);
    expect(session.state).toMatchObject({ at: "running", step: "secure", wallet: true });
    session.account(fakeWallet(BEN).wallet);
    expect(session.state).toEqual({ at: "gone", to: { to: "ticket" }, deposited: false });
    ana.asked[0].approve();
    await flush();
    expect(f.log).not.toContain("deposit");
    expect(f.loans.size).toBe(0);
  });

  it("lets go of a Borrow stopped after its Draw, so the new account never tries the old Loan's trade", async () => {
    const f = fakePorts();
    f.adapters.perps = tradeFailingOnce(f.log);
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    await until(session, (s) => s.at === "stopped");
    session.account(fakeWallet(BEN).wallet);
    expect(session.state).toMatchObject({ at: "gone", to: { to: "loan" } });
    session.act("again");
    await flush();
    expect(f.log.filter((l) => l.startsWith("trade try"))).toHaveLength(1);
  });

  it("the same account reconnected changes nothing", async () => {
    const f = fakePorts();
    const ana = fakeWallet(ANA, false);
    const session = openBorrowSession(CARD, f.ports, ana.wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    await until(session, () => ana.asked.length === 1);
    session.account(fakeWallet(ANA, false).wallet);
    ana.asked[0].approve();
    await until(session, () => f.log.includes("deposit"));
  });
});

describe("how many checks one Borrow sends the Attestor before the Deposit", () => {
  const counting = (f: ReturnType<typeof fakePorts>) => {
    let asked = 0;
    f.ports.attestor.preflight = async () => {
      asked++;
      return { refused: false };
    };
    return () => asked;
  };

  it("sends one for a Borrow that goes through", async () => {
    const f = fakePorts();
    const asked = counting(f);
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    await until(session, (s) => s.at === "done");
    expect(asked()).toBe(1);
  });

  it("sends one more when it first waits for a fresh price, as the next borrow of the same Card does: the answer may have changed", async () => {
    const f = fakePorts();
    const asked = counting(f);
    f.ports.custody.keptExpiry = () => Math.floor(f.clock.now() / 1000) + 100;
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    const waiting = await until(session, (s) => s.at === "running" && s.freshPriceAt !== undefined);
    await f.clock.advance((waiting.at === "running" ? (waiting.freshPriceAt ?? 0) : 0) - f.clock.now());
    await until(session, (s) => s.at === "done");
    expect(f.log).toContain("deposit");
    expect(asked()).toBe(2);
  });

  it("sends no more when it runs again after the Deposit: the Card is in its Custody and the Attestor answers next", async () => {
    const f = fakePorts();
    const asked = counting(f);
    f.refuse("quote-expired");
    f.refuse("quote-expired");
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    const spent = await until(session, (s) => s.at === "stopped");
    await f.clock.advance((spent.at === "stopped" ? (spent.freshPriceAt ?? 0) : 0) - f.clock.now());
    await until(session, (s) => s.at === "stopped" && f.log.filter((l) => l === "attest").length === 2);
    session.act("again");
    await until(session, (s) => s.at === "done");
    expect(f.log.filter((l) => l === "attest")).toHaveLength(3);
    expect(asked()).toBe(1);
  });
});

describe("a spent Quote", () => {
  it("runs again by itself once, when the fresh price is ready; a second spent Quote waits for Continue", async () => {
    const f = fakePorts();
    f.refuse("quote-expired");
    f.refuse("quote-expired");
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    const spent = await until(session, (s) => s.at === "stopped");
    expect(spent).toMatchObject({ why: "price-spent", again: true });
    const at = spent.at === "stopped" ? (spent.freshPriceAt ?? 0) : 0;
    expect(at).toBeGreaterThan(f.clock.now());
    await f.clock.advance(at - f.clock.now() - 1);
    expect(f.log.filter((l) => l === "attest")).toHaveLength(1);
    await f.clock.advance(1);
    const again = await until(
      session,
      (s) => s.at === "stopped" && f.log.filter((l) => l === "attest").length === 2,
    );
    expect(again).toMatchObject({ why: "price-spent", again: true });
    expect(again).not.toHaveProperty("freshPriceAt");
    expect(f.clock.sleeping()).toBe(0);
  });

  it("Back during the countdown cancels the run it would have started", async () => {
    const f = fakePorts();
    f.refuse("quote-expired");
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    await until(session, (s) => s.at === "stopped");
    session.act("leave");
    expect(session.state).toMatchObject({ at: "gone", to: { to: "card" } });
    await f.clock.advance(600_000);
    expect(f.log.filter((l) => l === "attest")).toHaveLength(1);
  });
});

describe("a question about moved terms", () => {
  const asksFirst = (log: string[]): FollowUp<"perps"> => ({
    check: async ({ choice, confirm }) => {
      const yes = await confirm({ amount: choice.principal } as never);
      log.push(`answered ${yes ? "yes" : "no"}`);
      return yes ? { ok: true, choice } : { ok: false, message: "Not placed.", cancelled: true };
    },
  });

  it("waits for the Player; no takes them back to the ticket with nothing signed", async () => {
    const f = fakePorts();
    f.adapters.perps = asksFirst(f.log);
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    expect(await until(session, (s) => s.at === "asking")).toMatchObject({ step: "secure" });
    session.act("again");
    expect(session.state.at).toBe("asking");
    session.act("no");
    expect(await until(session, (s) => s.at === "gone")).toEqual({
      at: "gone",
      to: { to: "ticket" },
      deposited: false,
    });
    expect(f.log).not.toContain("deposit");
  });

  it("leaving counts as no", async () => {
    const f = fakePorts();
    f.adapters.perps = asksFirst(f.log);
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    await until(session, (s) => s.at === "asking");
    session.act("leave");
    await until(session, (s) => s.at === "gone");
    expect(f.log).toContain("answered no");
  });

  it("yes goes on to the Deposit", async () => {
    const f = fakePorts();
    f.adapters.perps = asksFirst(f.log);
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    await until(session, (s) => s.at === "asking");
    session.act("yes");
    await until(session, (s) => s.at === "done");
    expect(f.log).toContain("deposit");
  });
});

describe("where leave lands", () => {
  it("before the Deposit, on the ticket, with the reason to show there", async () => {
    const f = fakePorts();
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    f.ports.attestor.preflight = async () => ({ refused: true, reason: "pool-full", message: "RAW" });
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    const stopped = await until(session, (s) => s.at === "stopped");
    expect(stopped).toMatchObject({ borrowed: false, again: false });
    session.act("leave");
    expect(session.state).toMatchObject({
      at: "gone",
      to: { to: "ticket" },
      note: { cannotBorrow: false },
    });
  });

  it("on the Card when the Player goes back while a fresh price is awaited before the Deposit", async () => {
    const f = fakePorts();
    f.ports.custody.keptExpiry = () => Math.floor(f.clock.now() / 1000) + 100;
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    await until(session, (s) => s.at === "running" && s.freshPriceAt !== undefined);
    session.act("leave");
    expect(session.state).toEqual({ at: "gone", to: { to: "card" }, deposited: false });
  });

  it("on the Card when this Card cannot be borrowed against", async () => {
    const f = fakePorts();
    f.ports.card.read = async () => ({ standard: "unsupported", borrowable: false }) as never;
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    expect(await until(session, (s) => s.at === "stopped")).toMatchObject({ why: "cannot-borrow" });
    session.act("leave");
    expect(session.state).toMatchObject({ to: { to: "card" }, note: { cannotBorrow: true } });
  });

  it("on the Loan once the Draw landed, with the exit the Player pressed", async () => {
    const f = fakePorts();
    f.adapters.perps = tradeFailingOnce(f.log);
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    await until(session, (s) => s.at === "stopped");
    session.act({ leave: "repay" });
    expect(session.state).toMatchObject({ to: { to: "loan", exit: "repay" } });
  });

  it("is ignored where there is nothing to leave", async () => {
    const f = fakePorts();
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act("leave");
    session.act("again");
    expect(session.state).toEqual({ at: "idle", deposited: false });
  });
});

describe("refresh", () => {
  it("reads the Loan again once something outside the session returned the Card", async () => {
    const f = fakePorts({ loan: { state: "deposited", player: ANA, loanNumber: 7n } as never });
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    expect(await until(session, (s) => s.at === "idle")).toEqual({ at: "idle", deposited: true });
    f.repaid();
    session.refresh();
    expect(session.state).toEqual({ at: "reading" });
    expect(await until(session, (s) => s.at === "idle")).toEqual({ at: "idle", deposited: false });
  });
});

describe("a borrow that stopped after the Deposit goes on in place", () => {
  it("can be continued when the Card is in its Custody and nothing refused it", async () => {
    const f = fakePorts();
    f.ports.custody.quote = async () => {
      throw new Error(NETWORK_BUSY);
    };
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
    expect(await until(session, (s) => s.at === "stopped")).toMatchObject({
      step: "borrow",
      borrowed: false,
      message: NETWORK_BUSY,
      again: true,
    });
  });

  it("is not offered before the Deposit, nor when the Card cannot be borrowed against", async () => {
    const before = fakePorts();
    before.ports.attestor.preflight = async () => ({ refused: true, reason: "pool-full", message: "RAW" });
    const one = openBorrowSession(CARD, before.ports, fakeWallet().wallet);
    await until(one, (s) => s.at === "idle");
    one.act(borrow());
    expect(await until(one, (s) => s.at === "stopped")).toMatchObject({ again: false });

    const after = fakePorts({ loan: { state: "deposited", player: ANA, loanNumber: 7n } as never });
    after.refuse("no-buyback");
    const two = openBorrowSession(CARD, after.ports, fakeWallet().wallet);
    await until(two, (s) => s.at === "idle");
    two.act(borrow());
    expect(await until(two, (s) => s.at === "stopped")).toMatchObject({ why: "cannot-borrow", again: false });
  });
});

describe("a trade's Draw whose answer was lost", () => {
  it("waits as unconfirmed like every Borrow, and opens the trade once the chain shows the Draw landed", async () => {
    const f = fakePorts();
    f.adapters.perps = {
      after: async ({ ref }) => {
        f.log.push(`trade on Loan ${ref.loanNumber}`);
        return { ok: true, placed: { trade: SIMULATED } };
      },
    };
    f.sendWill("lost");
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(TRADE));
    expect(await until(session, (s) => s.at === "unconfirmed")).toMatchObject({ about: { choice: TRADE } });
    expect(f.log).not.toContain("trade on Loan 7");
    await f.resolveWith({ landed: true });
    expect(await until(session, (s) => s.at === "done")).toMatchObject({ result: { trade: SIMULATED } });
    expect(f.log.slice(-2)).toEqual(["borrow receipt", "trade on Loan 7"]);
  });

  it("stops with Continue when the chain shows it did not land, and no trade is opened", async () => {
    const f = fakePorts();
    f.sendWill("lost");
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(TRADE));
    await until(session, (s) => s.at === "unconfirmed");
    await f.resolveWith({ landed: false, error: new TransactionExpired() });
    expect(await until(session, (s) => s.at === "stopped")).toMatchObject({ borrowed: false, again: true });
    expect(f.log).not.toContain("borrow receipt");
  });
});

describe("story 6: Ana rips again with the Card she just pulled", () => {
  const PACK: ChoiceOf<"pack"> = {
    kind: "pack",
    principal: 25_000_000n,
    minDeadline: 0n,
    pack: { code: "onepiece_25", price: 25_000_000n, name: "One Piece $25" },
  };
  const SECOND = {
    card: { address: "CardB", name: "Buggy PSA 9", imageUrl: undefined },
    buyback: 14_000_000n,
    buybackEndsAt: undefined,
    packType: "onepiece_25",
    paymentSignature: "PackSig",
    purchaseId: "p2",
  };

  it("deposits, borrows the pack's price, then rips the pack with it and lands on the second Card", async () => {
    const f = fakePorts();
    let paid = 0;
    f.adapters.pack = pack({
      usdc: async () => 0n,
      pack: async () => ({ price: 25_000_000n, inStock: true }),
      rip: async (_wallet, bought, _stage, more) => {
        paid += 1;
        f.log.push(`rip ${bought.code} for $${bought.price} on Loan ${more?.fundedBy?.loanNumber}`);
        if (paid === 1) throw new Error(NOTHING_PAID);
        return SECOND as never;
      },
    });
    const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
    await until(session, (s) => s.at === "idle");
    session.act(borrow(PACK));
    expect(await until(session, (s) => s.at === "stopped")).toMatchObject({
      step: "place",
      borrowed: true,
      again: true,
    });
    expect(f.log).toEqual([
      "read loan",
      "deposit",
      "read loan",
      "attest",
      "sign draw",
      "send draw: lands",
      "borrow receipt",
      "rip onepiece_25 for $25 on Loan 7",
    ]);
    f.log.length = 0;
    session.act("again");
    expect(await until(session, (s) => s.at === "gone")).toMatchObject({
      to: { to: "ripped", ripped: SECOND },
    });
    expect(f.log).toEqual(["rip onepiece_25 for $25 on Loan 7"]);
  });
});
