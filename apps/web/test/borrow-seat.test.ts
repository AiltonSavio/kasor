import { describe, expect, it, vi } from "vitest";
import { PLAIN } from "../src/lib/attestMessages";
import { openBorrowSession, SEAT_STEP_MS } from "../src/lib/borrowSession/session";
import { ConfirmationUnknown, NotSent } from "../src/lib/chain";
import { type NewSplitExternals, newSplit } from "../src/lib/followUps/newSplit";
import type { ChoiceOf } from "../src/lib/ticketChoice";
import { borrow, CARD, fakePorts, fakeWallet, until } from "./helpers/borrow-ports";

const SPLIT = "EPUwTH2ZB1Tnr4uCnNtbMHztFyXbqBetvPzXian4pYmE";
const NEW_SPLIT = "NewSplit11111111111111111111111111111111111";
const OPEN = { machine: "pokemon_25", question: "gen1", answer: 0 } as const;

const SEAT: ChoiceOf<"seat"> = {
  kind: "seat",
  principal: 10_040_000n,
  minDeadline: 0n,
  seat: { split: SPLIT, answer: 0 },
  label: "Charizard",
};

const OPENING: ChoiceOf<"newSplit"> = {
  kind: "newSplit",
  principal: 10_040_000n,
  minDeadline: 0n,
  seat: OPEN,
  label: "Pokemon",
};

/** The fake ports with what the Attestor was asked, and what the Draw check was shown, kept for the test to read. */
function watched() {
  const f = fakePorts();
  const asked: Record<string, unknown>[] = [];
  const checked: Record<string, unknown>[] = [];
  const attest = f.ports.attestor.attest;
  f.ports.attestor.attest = (ask) => {
    asked.push(ask as never);
    return attest(ask);
  };
  f.ports.drawCheck.check = async (_transaction, shown) => {
    checked.push(shown as never);
    return { ok: true };
  };
  return { f, asked, checked };
}

async function start(f: ReturnType<typeof fakePorts>, choice: ChoiceOf<"seat"> | ChoiceOf<"newSplit">) {
  const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
  await until(session, (s) => s.at === "idle");
  session.act(borrow(choice));
  return session;
}

describe("a Borrow that pays for a Pack Split seat", () => {
  it("asks for the Draw with the seat, checks it against the seat, and names the split it took", async () => {
    const { f, asked, checked } = watched();
    const session = await start(f, SEAT);
    await until(session, (s) => s.at === "running" && s.step === "place");
    await f.clock.advance(SEAT_STEP_MS);
    expect(asked).toEqual([
      expect.objectContaining({ principal: 10_040_000n, split: { split: SPLIT, answer: 0 } }),
    ]);
    expect(checked).toEqual([
      expect.objectContaining({ principal: 10_040_000n, split: { split: SPLIT, answer: 0 } }),
    ]);
    expect(session.state).toMatchObject({ at: "gone", to: { to: "split", split: SPLIT } });
  });

  it("says plainly when the seat was taken first, and does not run the same seat again", async () => {
    const f = fakePorts();
    f.refuse("split-seat-taken");
    const session = await start(f, SEAT);
    const stopped = await until(session, (s) => s.at === "stopped");
    expect(stopped).toMatchObject({ borrowed: false, why: "seat-gone", again: false });
    expect(stopped.at === "stopped" && stopped.message).toContain(PLAIN["split-seat-taken"]);
    expect(PLAIN["split-seat-taken"]).toMatch(/nothing was borrowed/i);
  });

  it("says the seat went when the transaction failed as a whole, and does not run the same seat again", async () => {
    const f = fakePorts();
    f.sendWill("not-landed");
    const session = await start(f, SEAT);
    const stopped = await until(session, (s) => s.at === "stopped");
    expect(stopped).toMatchObject({ borrowed: false, why: "seat-gone", again: false });
    expect(stopped.at === "stopped" && stopped.message).toMatch(/nothing was borrowed/i);
  });

  it("leaves a sent transaction whose answer was lost unconfirmed, for the chain to resolve", async () => {
    const f = fakePorts();
    f.ports.chain.send = async () => {
      throw new ConfirmationUnknown("lost");
    };
    const session = await start(f, SEAT);
    expect(await until(session, (s) => s.at === "unconfirmed")).toMatchObject({ at: "unconfirmed" });
    expect(f.log.at(-1)).toBe("resolve draw");
  });

  it("leaves any other error after the send unconfirmed too: a proxy's 502 may follow a transaction that landed", async () => {
    const f = fakePorts();
    f.ports.chain.send = async () => {
      throw new Error("RPC answered 502");
    };
    const session = await start(f, SEAT);
    await until(session, (s) => s.at === "unconfirmed");
    expect(f.log.at(-1)).toBe("resolve draw");
  });

  it("treats the wallet saying no as nothing sent: not a lost seat and not unconfirmed", async () => {
    const f = fakePorts();
    f.ports.chain.sign = async () => {
      throw new Error("User rejected the request.");
    };
    const session = await start(f, SEAT);
    const stopped = await until(session, (s) => s.at === "stopped" || s.at === "unconfirmed");
    expect(stopped).toMatchObject({ at: "stopped", borrowed: false, why: "failed" });
    expect(f.log).not.toContain("send draw: lands");
  });

  it("treats a failure before the send as nothing sent: try again, not unconfirmed", async () => {
    const f = fakePorts();
    f.ports.chain.send = async () => {
      throw new NotSent(new Error("RPC answered 502"));
    };
    const session = await start(f, SEAT);
    const stopped = await until(session, (s) => s.at === "stopped" || s.at === "unconfirmed");
    expect(stopped).toMatchObject({ at: "stopped", borrowed: false, why: "failed", again: true });
  });
});

describe("a Borrow that opens a new Pack Split (two approvals)", () => {
  const externals = (over: Partial<NewSplitExternals> = {}) => {
    const prepare = vi.fn(async (_wallet: unknown, _seat: unknown) => ({
      transaction: "dHg=",
      lastValidBlockHeight: 200n,
      split: NEW_SPLIT,
      price: 10_040_000n,
    }));
    const send = vi.fn(async () => "OpenSig");
    return { prepare, send, deps: { prepare, send, ...over } as unknown as NewSplitExternals };
  };

  it("borrows to the wallet with a plain Draw, then opens the split holding the answer", async () => {
    const { f, asked, checked } = watched();
    const open = externals();
    f.ports.followUps.newSplit = newSplit(open.deps);
    const session = await start(f, OPENING);
    await until(session, (s) => s.at === "running" && s.step === "place");
    await f.clock.advance(SEAT_STEP_MS);
    expect(asked).toEqual([expect.not.objectContaining({ split: expect.anything() })]);
    expect(checked).toEqual([expect.not.objectContaining({ split: expect.anything() })]);
    expect(open.prepare.mock.calls.map(([, seat]) => seat)).toEqual([OPEN]);
    expect(session.state).toMatchObject({ at: "gone", to: { to: "split", split: NEW_SPLIT } });
  });

  it("keeps the Loan and offers opening again when the split could not be opened", async () => {
    const { f } = watched();
    const open = externals();
    open.prepare.mockRejectedValueOnce(new Error("User rejected the request."));
    f.ports.followUps.newSplit = newSplit(open.deps);
    const session = await start(f, OPENING);
    const stopped = await until(session, (s) => s.at === "stopped");
    expect(stopped).toMatchObject({ borrowed: true, why: "failed", again: true, step: "place" });
    expect(stopped.at === "stopped" && stopped.message).toMatch(/in your wallet/i);
    expect(stopped.at === "stopped" && stopped.words?.hint).toMatch(/in your wallet/i);
    session.act("again");
    await until(session, () => f.clock.sleeping() > 0);
    await f.clock.advance(SEAT_STEP_MS);
    expect(await until(session, (s) => s.at === "gone")).toMatchObject({
      to: { to: "split", split: NEW_SPLIT },
    });
    expect(open.prepare.mock.calls.map(([, seat]) => seat)).toEqual([OPEN, OPEN]);
    expect(f.log.filter((l) => l.startsWith("send draw"))).toEqual(["send draw: lands"]);
  });

  it("leaves a Draw whose answer was lost unconfirmed: the Loan may be open, its money in the wallet", async () => {
    const { f } = watched();
    const open = externals();
    f.ports.followUps.newSplit = newSplit(open.deps);
    f.ports.chain.send = async () => {
      throw new Error("RPC answered 502");
    };
    const session = await start(f, OPENING);
    await until(session, (s) => s.at === "unconfirmed");
    expect(open.prepare).not.toHaveBeenCalled();
  });
});
