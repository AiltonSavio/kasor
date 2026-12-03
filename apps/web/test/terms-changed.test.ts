import { describe, expect, it } from "vitest";
import { PLAIN } from "../src/lib/attestMessages";
import { openBorrowSession } from "../src/lib/borrowSession/session";
import { borrow, CARD, fakePorts, fakeWallet, until } from "./helpers/borrow-ports";

/** A Borrow whose Attestor refuses with `reason` after the Deposit, run until it stops. */
async function refusedWith(reason: string, times = 1) {
  const f = fakePorts();
  for (let i = 0; i < times; i++) f.refuse(reason);
  const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
  await until(session, (s) => s.at === "idle");
  session.act(borrow());
  const stopped = await until(session, (s) => s.at === "stopped");
  return { f, session, stopped };
}

const count = (log: string[], what: string) => log.filter((l) => l === what).length;

describe("terms that moved after the Deposit", () => {
  for (const reason of ["deadline-below-min", "fee-above-max"]) {
    it(`${reason}: the sentence names Continue and says it shows the new terms`, () => {
      expect(PLAIN[reason]).not.toMatch(/Borrow again/);
      expect(PLAIN[reason]).toMatch(/Press Continue to see the new/);
      expect(PLAIN[reason]).toMatch(/nothing was borrowed/);
    });

    it(`${reason}: Continue opens the ticket on new terms instead of running the shown ones again`, async () => {
      const { f, session, stopped } = await refusedWith(reason);
      expect(stopped).toMatchObject({ at: "stopped", why: "new-terms", borrowed: false, again: true });
      expect(f.log).toContain("deposit");
      session.act("again");
      expect(session.state).toEqual({ at: "gone", to: { to: "ticket", freshTerms: true }, deposited: true });
      expect(count(f.log, "attest")).toBe(1);
      expect(count(f.log, "deposit")).toBe(1);
    });
  }

  it("a refusal the same terms can pass later still runs the borrow again", async () => {
    const { f, session, stopped } = await refusedWith("collector-crypt-busy", 2);
    expect(stopped).toMatchObject({ at: "stopped", again: true });
    expect(stopped).not.toMatchObject({ why: "new-terms" });
    session.act("again");
    expect(session.state).toMatchObject({ at: "running" });
    await until(session, (s) => s.at === "stopped" && count(f.log, "attest") === 2);
    expect(count(f.log, "deposit")).toBe(1);
  });

  it("a refusal that says the Card cannot be borrowed against offers no Continue", async () => {
    const { session, stopped } = await refusedWith("no-buyback");
    expect(stopped).toMatchObject({ at: "stopped", why: "cannot-borrow", again: false });
    session.act("again");
    expect(session.state).toBe(stopped);
  });
});
