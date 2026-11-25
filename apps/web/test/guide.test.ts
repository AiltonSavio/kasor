import { describe, expect, it } from "vitest";
import { createGuide, guideStepper, runWithGuide } from "../src/lib/guideState";
import { GUIDE_STEPS } from "../src/lib/guideSteps";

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

describe("the steps", () => {
  it("are six, in the ticket's order, each with a heading and one line", () => {
    expect(GUIDE_STEPS).toHaveLength(6);
    for (const step of GUIDE_STEPS) {
      expect(step.heading.length).toBeGreaterThan(3);
      expect(step.line.length).toBeGreaterThan(20);
    }
  });
  it("state the forfeiture rule in step 6: seven days after the window, the Card becomes ours, nothing more", () => {
    const last = GUIDE_STEPS[5]?.line ?? "";
    expect(last).toMatch(/seven days/i);
    expect(last).toMatch(/becomes ours/i);
    expect(last).toMatch(/nothing more/i);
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
  it("tells which step of how many it is on", () => {
    const s = guideStepper(6);
    s.next();
    expect(s.counter).toBe("Step 2 of 6");
  });
});
