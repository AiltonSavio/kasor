import { describe, expect, it } from "vitest";
import { RipScene } from "../src/components/rip3d/rip-scene";
import { idleTear } from "../src/lib/rip3d/tear-control";

type Gate = {
  tearable: boolean;
  tear: ReturnType<typeof idleTear>;
  rippedAtMs: number | null;
  skipRequested: boolean;
  timeMs: number;
};

const state = (scene: RipScene) => scene as unknown as Gate;

function payingScene(): RipScene {
  const scene = Object.create(RipScene.prototype) as RipScene;
  Object.assign(scene, {
    tearable: false,
    tear: idleTear(),
    rippedAtMs: null,
    skipRequested: false,
    timeMs: 0,
    tearLineOnScreen: () => ({ left: 0.2, right: 0.8, y: 0.3 }),
  });
  return scene;
}

describe("while the pack is being paid for", () => {
  it("a tap tears nothing", () => {
    const s = payingScene();
    s.ripForPlayer();
    expect(state(s).tear.mode).toBe("idle");
    expect(state(s).rippedAtMs).toBeNull();
  });

  it("Skip and Escape (both call skip) tear nothing and skip nothing", () => {
    const s = payingScene();
    s.skip();
    expect(state(s).rippedAtMs).toBeNull();
    expect(state(s).skipRequested).toBe(false);
    expect(state(s).tear.front).toBe(0);
  });

  it("a swipe tears nothing", () => {
    const s = payingScene();
    s.swipeBegin(40, 0.2);
    expect(state(s).tear.mode).toBe("idle");
  });
});

describe("once the pack can be torn", () => {
  it("a tap made while it was paid for tears it then, once", () => {
    const s = payingScene();
    s.ripForPlayer();
    s.ripForPlayer();
    s.setTearable(true);
    expect(state(s).tear.mode).toBe("finish");
    expect(state(s).tear.target).toBe(1);
    s.setTearable(true);
    expect(state(s).tear.mode).toBe("finish");
  });

  it("a whole swipe made while it was paid for counts as a tap", () => {
    const s = payingScene();
    s.swipeBegin(40, 0.2);
    s.swipeMove(0.8);
    s.swipeEnd();
    s.setTearable(true);
    expect(state(s).tear.mode).toBe("finish");
  });

  it("a swipe still under the finger carries on as a tear from the corner it began at", () => {
    const s = payingScene();
    s.swipeBegin(-40, 0.8);
    s.setTearable(true);
    expect(state(s).tear.mode).toBe("drag");
    expect(state(s).tear.side).toBe("right");
  });

  it("with nothing made early, nothing happens by itself", () => {
    const s = payingScene();
    s.setTearable(true);
    expect(state(s).tear.mode).toBe("idle");
  });

  it("a tap tears it, and Skip jumps to the Card", () => {
    const s = payingScene();
    s.setTearable(true);
    s.ripForPlayer();
    expect(state(s).tear.mode).toBe("finish");
    const t = payingScene();
    t.setTearable(true);
    t.skip();
    expect(state(t).skipRequested).toBe(true);
    expect(state(t).rippedAtMs).not.toBeNull();
  });
});

it.each([true, false])("an interrupted swipe cannot queue an opening (ready %s)", (ready) => {
  const s = payingScene();
  s.setTearable(ready);
  s.swipeBegin(20, 0.3);
  s.swipeMove(0.65);
  s.cancelSwipe();
  s.setTearable(true);
  expect(["idle", "mend"]).toContain(state(s).tear.mode);
});

it("does not turn a short drag during payment into a queued tap", () => {
  const s = payingScene();
  s.swipeBegin(20, 0.5);
  s.swipeMove(0.56);
  s.swipeEnd();
  s.setTearable(true);
  expect(state(s).tear.mode).toBe("idle");
});

it("keeps a completed right-to-left swipe through confirmation even if a tap follows", () => {
  const s = payingScene();
  s.swipeBegin(-20, 0.8);
  s.swipeMove(0.3);
  s.swipeEnd();
  s.ripForPlayer();
  s.setTearable(true);
  expect(state(s).tear.mode).toBe("finish");
  expect(state(s).tear.side).toBe("right");
});
