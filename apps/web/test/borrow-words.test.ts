import { describe, expect, it } from "vitest";
import { type BorrowView, borrowWords, type WaitingState } from "../src/components/borrowWords";
import { PLAIN } from "../src/lib/attestMessages";
import type { About } from "../src/lib/borrowSession/session";
import { showsNeverShown } from "../src/lib/playerWords";
import type { ChoiceOf, TicketChoice } from "../src/lib/ticketChoice";

const T = 1_800_000_000_000;
const TRADE: ChoiceOf<"perps"> = {
  kind: "perps",
  principal: 15_610_000n,
  minDeadline: 0n,
  market: "SOL",
  side: "long",
  leverage: 3,
};
const BET: ChoiceOf<"predict"> = {
  kind: "predict",
  principal: 15_610_000n,
  minDeadline: 0n,
  title: "Up or down?",
  pick: { option: { label: "Up" }, outcomeLabel: "Up", side: "yes", amount: 15_610_000n } as never,
};
const PM: ChoiceOf<"pm"> = {
  kind: "pm",
  principal: 15_610_000n,
  minDeadline: 0n,
  pm: { market: "M", side: "no", minimum: 1, end: 0, title: "Rain?" },
};
const SEAT: ChoiceOf<"seat"> = {
  kind: "seat",
  principal: 15_610_000n,
  minDeadline: 0n,
  seat: { split: "S", answer: 1 },
  label: "Charizard",
};
const NEW_SPLIT: ChoiceOf<"newSplit"> = {
  kind: "newSplit",
  principal: 15_610_000n,
  minDeadline: 0n,
  seat: { machine: "M", question: "grade", answer: 1 },
  label: "PSA 10",
};
const about = (choice: TicketChoice = TRADE): About => ({ choice, owed: 15_760_000n });
const words = (s: WaitingState, walletName = "Demo wallet", now = T) => borrowWords(s, { walletName, now });
const labels = (v: BorrowView) => v.buttons.map((b) => b.label);

describe("the wait after Place bet or Open trade follows the real steps", () => {
  it("moves its dots with the step", () => {
    expect(words({ at: "running", about: about(), step: "secure", wallet: false }).dots).toEqual([
      "now",
      "todo",
      "todo",
    ]);
    expect(words({ at: "running", about: about(), step: "borrow", wallet: false }).dots).toEqual([
      "done",
      "now",
      "todo",
    ]);
    expect(words({ at: "running", about: about(), step: "place", wallet: false }).dots).toEqual([
      "done",
      "done",
      "now",
    ]);
  });

  it("names the step in one line, and asks for the wallet only while it waits for it", () => {
    const at = (choice: TicketChoice, step: "secure" | "borrow" | "place", wallet: boolean, name: string) => {
      const v = words({ at: "running", about: about(choice), step, wallet }, name);
      return { line: v.line, hint: v.hint };
    };
    expect(at(BET, "secure", true, "Phantom")).toEqual({
      line: "Securing your Card",
      hint: "Approve in your wallet",
    });
    expect(at(BET, "borrow", false, "Phantom")).toEqual({ line: "Borrowing $15.61", hint: undefined });
    expect(at(BET, "place", true, "Phantom").line).toBe("Placing your bet");
    expect(at(TRADE, "place", true, "Demo wallet")).toEqual({
      line: "Opening the trade",
      hint: undefined,
    });
    expect(at(SEAT, "place", false, "Phantom").line).toBe("Taking your seat");
  });

  it("names the steps for the follow-up it is borrowed for", () => {
    expect(words({ at: "running", about: about(TRADE), step: "secure", wallet: false }).dotNames).toEqual([
      "Secure your Card",
      "Borrow",
      "Open the trade",
    ]);
    expect(words({ at: "running", about: about(PM), step: "secure", wallet: false }).dotNames[2]).toBe(
      "Place your bet",
    );
    expect(words({ at: "running", about: about(NEW_SPLIT), step: "secure", wallet: false }).dotNames[2]).toBe(
      "Take your seat",
    );
  });

  it("asks a question over the step it stopped at, with no buttons of its own", () => {
    const v = words({ at: "asking", about: about(BET), step: "place", figures: {} as never });
    expect(v).toMatchObject({ phase: "running", line: "Placing your bet", buttons: [] });
  });

  it("ends with every dot done, the result named and See your Card", () => {
    const done = (choice: TicketChoice) => words({ at: "done", about: about(choice), result: {} });
    expect(done(BET)).toMatchObject({ phase: "done", dots: ["done", "done", "done"], line: "Bet placed" });
    expect(done(TRADE).line).toBe("Trade open");
    expect(labels(done(TRADE))).toEqual(["See your Card"]);
    expect(done(TRADE).buttons[0].move).toBe("leave");
  });
});

describe("the plate", () => {
  it("names the trade, the outcome or the seat, with the amount", () => {
    const plate = (choice: TicketChoice) => {
      const v = words({ at: "done", about: about(choice), result: {} });
      return [v.plate, v.tone];
    };
    expect(plate(TRADE)).toEqual(["Long SOL · 3x · $15.61", "neutral"]);
    expect(plate(BET)).toEqual(["Up · $15.61", "profit"]);
    expect(plate(PM)).toEqual(["NO · $15.61", "loss"]);
    expect(plate(SEAT)).toEqual(["Charizard · $15.61", "neutral"]);
  });
});

describe("a failure before the Loan", () => {
  const stopped = (over: object = {}): WaitingState => ({
    at: "stopped",
    about: about(),
    step: "secure",
    borrowed: false,
    held: false,
    why: "failed",
    message: "You declined in your wallet.",
    again: false,
    ...over,
  });

  it("says why, and the step it stopped at, with Back", () => {
    const v = words(stopped());
    expect(v).toMatchObject({
      phase: "failed",
      dots: ["failed", "todo", "todo"],
      line: "The trade was not opened",
      hint: "You declined in your wallet.",
    });
    expect(labels(v)).toEqual(["Back"]);
  });

  it("offers Continue when the Card is in its Custody and the run can go on", () => {
    const v = words(stopped({ step: "borrow", held: true, again: true }));
    expect(v.hint).toBe(
      "You declined in your wallet. Your Card is held for you and you owe nothing. Press Continue to try again, or Back to see your Card, where you can take it back.",
    );
    expect(labels(v)).toEqual(["Continue", "Back"]);
    expect(v.buttons.map((b) => b.move)).toEqual(["again", "leave"]);
  });

  it("for a spent price, counts down to the fresh one and says the app tries again then", () => {
    const v = words(
      stopped({ step: "borrow", held: true, why: "price-spent", again: true, freshPriceAt: T + 42_000 }),
    );
    expect(v.line).toBe("The trade was not opened");
    expect(v.hint).toBe(
      "Collector Crypt's price offer ran out. A fresh one is ready in 42 s, and we will try again then. Your Card is held for you and you owe nothing. Press Back to see your Card, where you can take it back.",
    );
    expect(showsNeverShown(v.hint ?? "")).toBe(false);
    expect(labels(v)).toEqual(["Continue", "Back"]);
    for (const reason of ["quote-expired", "quote-does-not-match"]) {
      expect(PLAIN[reason]).not.toMatch(/Borrow again/);
      expect(PLAIN[reason]).toMatch(/Press Continue/);
    }
  });
});

describe("the wait for a fresh price", () => {
  const waiting: WaitingState = {
    at: "running",
    about: about(),
    step: "secure",
    wallet: false,
    freshPriceAt: T + 42_000,
  };

  it("says it is getting a fresh price and counts the seconds down", () => {
    expect(words(waiting)).toMatchObject({ line: "Getting a fresh price", hint: "Ready in 42 s" });
    expect(words(waiting, "Demo wallet", T + 41_100).hint).toBe("Ready in 1 s");
    expect(words(waiting, "Demo wallet", T + 50_000).hint).toBe("Ready in 0 s");
  });

  it("offers a quiet Back while it waits, so the Player is never held", () => {
    expect(words(waiting).buttons).toEqual([{ label: "Back", move: "leave", link: true }]);
    expect(words({ ...waiting, freshPriceAt: undefined }).buttons).toEqual([]);
  });
});

describe("a failure after the Loan paid out", () => {
  const lost = (choice: TicketChoice, again: boolean, over: object = {}): WaitingState => ({
    at: "stopped",
    about: about(choice),
    step: "place",
    borrowed: true,
    held: false,
    why: "failed",
    message: "The market closed.",
    again,
    ...over,
  });

  it("says the money is safe and splits what is owed", () => {
    expect(words(lost(BET, true))).toMatchObject({
      dots: ["done", "done", "failed"],
      line: "The bet was not placed",
      hint: "The $15.61 you borrowed is in your wallet.",
      owedSplit: "$15.61 borrowed + $0.15 fee",
    });
  });

  it("offers the follow-up again, Repay and Not now", () => {
    expect(labels(words(lost(TRADE, true)))).toEqual(["Try the trade again", "Repay ($15.76)", "Not now"]);
    expect(labels(words(lost(BET, true)))).toEqual(["Try the bet again", "Repay ($15.76)", "Not now"]);
    expect(labels(words(lost(NEW_SPLIT, true)))).toEqual([
      "Open the split again",
      "Repay ($15.76)",
      "Not now",
    ]);
    expect(words(lost(TRADE, true)).buttons.map((b) => b.move)).toEqual([
      "again",
      { leave: "repay" },
      "leave",
    ]);
  });

  it("offers Repay, Sell Card to repay and Not now when there is nothing to try again", () => {
    const v = words(lost(TRADE, false));
    expect(labels(v)).toEqual(["Repay ($15.76)", "Sell Card to repay", "Not now"]);
    expect(v.buttons[1]).toMatchObject({ move: { leave: "giveup" }, destructive: true });
    expect(v.buttons[2]).toMatchObject({ link: true });
  });

  it("uses the follow-up's own words when it has them (a new split that was not opened)", () => {
    const v = words(
      lost(NEW_SPLIT, true, {
        words: { line: "The seat's price went up", hint: "This seat now costs $11." },
      }),
    );
    expect(v).toMatchObject({ line: "The seat's price went up", hint: "This seat now costs $11." });
  });
});

describe("a borrow whose answer was lost", () => {
  it("says it could not confirm the borrow and what rode with it, and offers Back", () => {
    const v = (choice: TicketChoice) => words({ at: "unconfirmed", about: about(choice) });
    expect(v(PM)).toMatchObject({
      phase: "failed",
      dots: ["done", "failed", "todo"],
      line: "We could not confirm your borrow and bet",
    });
    expect(v(SEAT).line).toBe("We could not confirm your borrow and seat");
    expect(v(NEW_SPLIT).line).toBe("We could not confirm your borrow");
    expect(v(NEW_SPLIT).hint).toMatch(/the split screen takes the seat from your wallet/);
    expect(labels(v(PM))).toEqual(["Back"]);
    for (const choice of [TRADE, BET]) {
      expect(v(choice)).toMatchObject({
        line: "We could not confirm your borrow",
        hint: "If it went through, the money is in your wallet: your Card checks with Solana and shows what happened.",
      });
    }
  });
});

describe("story 6: a fixture screen is a state literal", () => {
  it("every waiting state has words, dots for the three steps and a plate", () => {
    const states: WaitingState[] = [
      { at: "running", about: about(), step: "borrow", wallet: true },
      { at: "asking", about: about(BET), step: "secure", figures: {} as never },
      {
        at: "stopped",
        about: about(),
        step: "borrow",
        borrowed: false,
        held: true,
        why: "refused",
        message: "No.",
        again: true,
      },
      { at: "unconfirmed", about: about(PM) },
      { at: "done", about: about(SEAT), result: { split: "S" } },
    ];
    for (const s of states) {
      const v = words(s);
      expect(v.line, s.at).not.toBe("");
      expect(v.dots, s.at).toHaveLength(3);
      expect(v.plate, s.at).toMatch(/\$15\.61$/);
    }
  });
});

describe("the wait for Rip again with this Card", () => {
  const PACK: ChoiceOf<"pack"> = {
    kind: "pack",
    principal: 15_000_000n,
    minDeadline: 0n,
    pack: { code: "onepiece_25", price: 25_000_000n, name: "One Piece $25" },
  };

  it("names the pack and what the Card borrows, and its last step is ripping the pack", () => {
    const v = words({ at: "running", about: about(PACK), step: "place", wallet: false });
    expect(v.dotNames).toEqual(["Secure your Card", "Borrow", "Rip the pack"]);
    expect([v.plate, v.tone]).toEqual(["One Piece $25 · $15", "neutral"]);
    expect(v.label).toBe("Ripping the pack");
  });

  it("when the pack was not bought, offers to rip the pack again and shows why", () => {
    const v = words({
      at: "stopped",
      about: about(PACK),
      step: "place",
      borrowed: true,
      held: false,
      why: "failed",
      message: "The pack was not bought. What you borrowed is in your wallet.",
      words: {
        line: "The pack was not bought",
        hint: "The pack was not bought. What you borrowed is in your wallet.",
      },
      again: true,
    });
    expect(labels(v)).toContain("Rip the pack again");
    expect(JSON.stringify(v)).toContain("What you borrowed is in your wallet.");
  });
});
