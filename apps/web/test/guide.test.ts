import { describe, expect, it } from "vitest";
import { DECLARED_LIMITS, type Limits, SPEC_LIMITS } from "../src/lib/borrow";
import { NETWORKS } from "../src/lib/config";
import { centreOffset } from "../src/lib/guideCentre";
import {
  createGuide,
  guideStepper,
  guideSwipe,
  guideTap,
  isTap,
  runWithGuide,
  sidewaysMove,
} from "../src/lib/guideState";
import { GUIDE_STEPS, guideSteps } from "../src/lib/guideSteps";

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
};
const broken = {
  getItem: () => {
    throw new Error("storage blocked");
  },
  setItem: () => {
    throw new Error("storage blocked");
  },
};

describe("the first-time guide on the first purchase", () => {
  it("shows on the first purchase and not on the second", async () => {
    const guide = createGuide(memory());
    let shown = 0;
    let bought = 0;
    const show = async () => {
      shown++;
      return "finished";
    };
    const buy = async () => void bought++;
    await runWithGuide(guide, show, buy);
    await runWithGuide(guide, show, buy);
    expect(shown).toBe(1);
    expect(bought).toBe(2);
  });

  it("remembers across page loads on the same device", async () => {
    const store = memory();
    await runWithGuide(
      createGuide(store),
      async () => "finished",
      async () => undefined,
    );
    expect(createGuide(store).shouldShow()).toBe(false);
  });

  it("goes ahead after the last step and after Skip and continue, and counts either as seen", async () => {
    for (const how of ["finished", "skipped"]) {
      const guide = createGuide(memory());
      let bought = 0;
      const result = await runWithGuide(
        guide,
        async () => how,
        async () => ++bought,
      );
      expect(result).toEqual({ proceeded: true, value: 1 });
      expect(guide.shouldShow()).toBe(false);
    }
  });

  it("closing it without a step that says so (the X, Escape, a tap beside it, Back) buys nothing", async () => {
    const guide = createGuide(memory());
    let bought = 0;
    const result = await runWithGuide(
      guide,
      async () => "cancelled",
      async () => void bought++,
    );
    expect(result).toEqual({ proceeded: false });
    expect(bought).toBe(0);
  });

  it("does not count a cancelled guide as seen, so the next purchase offers it again", async () => {
    const store = memory();
    const guide = createGuide(store);
    await runWithGuide(
      guide,
      async () => "cancelled",
      async () => undefined,
    );
    expect(guide.shouldShow()).toBe(true);
    expect(createGuide(store).shouldShow()).toBe(true);
  });

  it("buys nothing for an answer it does not know, so no unexpected ending can spend money", async () => {
    let bought = 0;
    for (const how of [undefined, "", "closed", 1]) {
      const result = await runWithGuide(
        createGuide(memory()),
        async () => how,
        async () => void bought++,
      );
      expect(result).toEqual({ proceeded: false });
    }
    expect(bought).toBe(0);
  });

  it("lets the purchase go ahead when storage is unavailable, and does not ask again in the same session", async () => {
    const guide = createGuide(broken);
    let shown = 0;
    let bought = 0;
    const show = async () => {
      shown++;
      return "finished";
    };
    await runWithGuide(guide, show, async () => void bought++);
    await runWithGuide(guide, show, async () => void bought++);
    expect(bought).toBe(2);
    expect(shown).toBe(1);
  });

  it("lets the purchase go ahead if the guide cannot be shown at all (the Player did press Rip)", async () => {
    let bought = 0;
    await runWithGuide(
      createGuide(memory()),
      async () => {
        throw new Error("dialog failed");
      },
      async () => void bought++,
    );
    expect(bought).toBe(1);
  });

  it("returns what the purchase returns", async () => {
    expect(
      await runWithGuide(
        createGuide(memory()),
        async () => "skipped",
        async () => "card",
      ),
    ).toEqual({ proceeded: true, value: "card" });
  });
});

describe("the steps (round 31, G1 · Spotlit object)", () => {
  it("are six titles from the brief, each short enough for one line, with at most one short line under it", () => {
    expect(GUIDE_STEPS.map((s) => s.title)).toEqual([
      "Rip a pack, get one Card",
      "Keep it, sell it or borrow",
      "Borrow up to 75%",
      "Repay, keep the Card",
      "Don't repay? It's sold",
      "If it can't be sold back",
    ]);
    for (const step of GUIDE_STEPS) {
      expect(step.title.length).toBeLessThanOrEqual(26);
      expect((step.line ?? "").length).toBeLessThanOrEqual(64);
    }
  });

  it("tells it with figures and their numbers, not a story about someone", () => {
    const all = JSON.stringify(GUIDE_STEPS);
    expect(all).not.toMatch(/\bAna\b|Eevee|\bshe\b|\bher\b/);
    expect(GUIDE_STEPS[0]?.figure).toEqual({
      kind: "pack",
      price: 50,
      caption: "$50 pack → 1 graded Card",
    });
    expect(GUIDE_STEPS[2]?.figure).toMatchObject({
      kind: "borrow",
      price: "$51",
      upTo: "Up to $38.25",
      borrowed: "$30 borrowed",
      notes: ["Fee 1% · $0.30", "Repay $30.30 by the Deadline"],
    });
    expect(GUIDE_STEPS[3]?.figure).toEqual({
      kind: "repay",
      amount: "$30.30",
      caption: "The Card stays yours",
    });
    expect(GUIDE_STEPS[4]?.figure).toMatchObject({
      kind: "split",
      price: "$51",
      loan: "$30.30",
      rest: "$20.70",
    });
    expect(GUIDE_STEPS[4]?.line).toBe("You can also sell the Card to repay at any time.");
  });

  it("step 2's choices are three engraved labels, not buttons or stock icons", () => {
    expect(GUIDE_STEPS[1]?.figure).toEqual({ kind: "choices", options: ["Keep", "Sell for $51", "Borrow"] });
  });

  it("step 6 states the rule: seven days after the window the Card is ours, nothing more", () => {
    expect(GUIDE_STEPS[5]?.figure).toEqual({
      kind: "timeline",
      points: ["Window ends", "+7 days", "The Card is ours"],
    });
    expect(GUIDE_STEPS[5]?.line).toBe("If you have not repaid by then, you receive nothing more.");
  });
});

// Ticket 50: the guide's figures are the network's Config (declared per cluster in NETWORKS, then the live Config), worked
// out of its share, cap and fee: devnet states 75%, a mainnet build the launch's 90% (ticket 16, decided 2026-11-29).
describe("the figures follow the Config", () => {
  const MAINNET: Pick<Limits, "maxDrawBps" | "feeBps" | "maxLoan"> = NETWORKS.mainnet.limits;

  it("a devnet build states devnet's declared Config, a mainnet build the launch Config, never 75%", () => {
    expect(DECLARED_LIMITS).toMatchObject(NETWORKS.devnet.limits);
    expect(GUIDE_STEPS[2]?.title).toBe("Borrow up to 75%");
    expect(GUIDE_STEPS[2]?.line).toBe("Of the Buyback Price, and at most $500 a Loan.");
    expect(MAINNET).toMatchObject({ maxDrawBps: 9000, feeBps: 100, maxLoan: 35_000_000n });
    const mainnet = guideSteps(MAINNET);
    expect(mainnet[2]?.title).toBe("Borrow up to 90%");
    expect(mainnet[2]?.line).toBe("Of the Buyback Price, and at most $35 a Loan.");
    expect(JSON.stringify(mainnet)).not.toContain("75%");
  });

  it("marks the most a $51 Card can borrow (the share, or the Loan cap when it is lower) where the gauge says", () => {
    const at = (limits: typeof MAINNET) => guideSteps(limits)[2]?.figure;
    // 90% of $51 is $45.90, above the $35 cap: the cap is the most
    expect(at(MAINNET)).toMatchObject({ upTo: "Up to $35", cap: 35 / 51, fill: 30 / 51 });
    // with no lower cap the mark is the share itself
    expect(at({ ...MAINNET, maxLoan: 500_000_000n })).toMatchObject({ upTo: "Up to $45.90", cap: 0.9 });
    expect(at(SPEC_LIMITS)).toMatchObject({ upTo: "Up to $38.25", cap: 0.75 });
  });

  it("works the fee, what is repaid and the split out of the Config, so a new fee changes every step at once", () => {
    const steps = guideSteps({ ...MAINNET, feeBps: 50 });
    expect(steps[2]?.figure).toMatchObject({ notes: ["Fee 0.5% · $0.15", "Repay $30.15 by the Deadline"] });
    expect(steps[3]?.figure).toMatchObject({ amount: "$30.15" });
    expect(steps[4]?.figure).toMatchObject({ loan: "$30.15", rest: "$20.85", fraction: 30.15 / 51 });
  });

  it("borrows no more than the most allowed when the cap is under the example's $30", () => {
    const steps = guideSteps({ ...MAINNET, maxLoan: 25_000_000n });
    expect(steps[2]?.figure).toMatchObject({ upTo: "Up to $25", borrowed: "$25 borrowed" });
  });
});

describe("swiping between steps", () => {
  it("a swipe to the left is Next and to the right is Back", () => {
    expect(guideSwipe(-80, 4)).toBe("next");
    expect(guideSwipe(90, -10)).toBe("back");
  });
  it("a finger moving mostly sideways is the guide's, not the browser's (no pan, no fling that would eat the next tap)", () => {
    expect(sidewaysMove(-20, 3)).toBe(true);
    expect(sidewaysMove(15, -10)).toBe(true);
    // a tap's jitter, and a move up or down (a tall step scrolls), stay the browser's
    expect(sidewaysMove(4, 1)).toBe(false);
    expect(sidewaysMove(12, 30)).toBe(false);
  });
  it("a short or mostly vertical move is not a swipe", () => {
    expect(guideSwipe(-30, 0)).toBeUndefined();
    expect(guideSwipe(-80, 70)).toBeUndefined();
    expect(guideSwipe(0, 200)).toBeUndefined();
  });
});

describe("one story per feature, each offered once (ticket 103)", () => {
  it("remembers each story on its own: seeing the Borrow story does not count as seeing the others", () => {
    const store = memory();
    createGuide(store, "borrow").markSeen();
    expect(createGuide(store, "borrow").shouldShow()).toBe(false);
    expect(createGuide(store, "predictions").shouldShow()).toBe(true);
    expect(createGuide(store, "split").shouldShow()).toBe(true);
    createGuide(store, "split").markSeen();
    expect(createGuide(store, "split").shouldShow()).toBe(false);
    expect(createGuide(store, "predictions").shouldShow()).toBe(true);
  });
  it("a device that saw the guide before there were stories is not offered the Borrow story again", () => {
    const store = memory();
    store.setItem("card-margin:guide-seen", "1");
    expect(createGuide(store, "borrow").shouldShow()).toBe(false);
    expect(createGuide(store).shouldShow()).toBe(false);
    expect(createGuide(store, "predictions").shouldShow()).toBe(true);
  });
});

describe("tapping a side of the guide (ticket 103)", () => {
  it("a tap on the left third of the screen is Back, anywhere else is Next", () => {
    expect(guideTap(0, 390)).toBe("back");
    expect(guideTap(129, 390)).toBe("back");
    expect(guideTap(131, 390)).toBe("next");
    expect(guideTap(200, 390)).toBe("next");
    expect(guideTap(389, 390)).toBe("next");
  });
  it("a finger that barely moves is a tap; one that travels is a swipe or a scroll", () => {
    const still = { heldMs: 90, sinceScrollMs: Number.POSITIVE_INFINITY };
    expect(isTap({ dx: 0, dy: 0, ...still })).toBe(true);
    expect(isTap({ dx: 6, dy: -5, ...still })).toBe(true);
    expect(isTap({ dx: 20, dy: 0, ...still })).toBe(false);
    expect(isTap({ dx: 2, dy: 30, ...still })).toBe(false);
  });
  it("a finger that stops a step's scroll, or is held down, is not a tap", () => {
    expect(isTap({ dx: 0, dy: 0, heldMs: 90, sinceScrollMs: 40 })).toBe(false);
    expect(isTap({ dx: 0, dy: 0, heldMs: 90, sinceScrollMs: 400 })).toBe(true);
    expect(isTap({ dx: 0, dy: 0, heldMs: 800, sinceScrollMs: Number.POSITIVE_INFINITY })).toBe(false);
  });
  it("a tap or a swipe moves one step but never finishes the guide: on the last step only Got it does", () => {
    const s = guideStepper(3);
    expect(s.go("back")).toBe(false);
    expect(s.index).toBe(0);
    expect(s.go("next")).toBe(true);
    expect(s.go("next")).toBe(true);
    expect(s.index).toBe(2);
    expect(s.go("next")).toBe(false);
    expect(s.index).toBe(2);
    expect(s.done).toBeUndefined();
    expect(s.go("back")).toBe(true);
    expect(s.index).toBe(1);
  });
});

describe("the centring the layout check measures", () => {
  it("is the distance between the block's middle and the middle of the space between the bar and the button", () => {
    // bar ends at 15, Next starts at 776: the middle is 395.5
    expect(centreOffset({ barBottom: 15, nextTop: 776, blockTop: 100, blockBottom: 691 })).toBe(0);
    expect(centreOffset({ barBottom: 15, nextTop: 776, blockTop: 300, blockBottom: 711 })).toBe(110);
    expect(centreOffset({ barBottom: 15, nextTop: 776, blockTop: 20, blockBottom: 500 })).toBe(-135.5);
  });
});

describe("moving through the guide", () => {
  it("goes through all six steps in order, and the last Next finishes it", () => {
    const s = guideStepper(6);
    const seen = [s.index];
    while (s.next() === "continue") seen.push(s.index);
    expect(seen).toEqual([0, 1, 2, 3, 4, 5]);
    expect(s.done).toBe("finished");
  });
  it("Back stops at the first step", () => {
    const s = guideStepper(6);
    s.back();
    expect(s.index).toBe(0);
    s.next();
    s.next();
    s.back();
    expect(s.index).toBe(1);
  });
  it("Skip ends it from any step", () => {
    const s = guideStepper(6);
    s.next();
    s.next();
    s.skip();
    expect(s.done).toBe("skipped");
  });
  it("tells which step of how many it is on, and fills the segments up to it", () => {
    const s = guideStepper(6);
    s.next();
    expect(s.counter).toBe("Step 2 of 6");
    expect(s.segments).toEqual(["done", "now", "todo", "todo", "todo", "todo"]);
    while (s.next() === "continue");
    expect(s.segments).toEqual(["done", "done", "done", "done", "done", "now"]);
  });
});
