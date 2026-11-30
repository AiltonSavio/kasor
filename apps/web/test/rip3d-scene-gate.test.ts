// Ticket 57 review: the payment gate inside the 3D scene itself. A pack still being paid for is never torn, by a tap, a swipe,
// Skip or the keyboard; a tap or a whole swipe made then is remembered and tears the pack the moment it can be torn, and a
// swipe still under the finger at that moment carries on as a tear. The scene is made without WebGL: its own methods run on
// the state they read.
import { describe, expect, it } from "vitest";
import { RipScene } from "../src/components/rip3d/rip-scene";
import { idleTear } from "../src/lib/rip3d/tear-control";

type Gate = {
  tearable: boolean;
  tear: ReturnType<typeof idleTear>;
  rippedAtMs: number | null;
  skipRequested: boolean;
  timeMs: number;
  queued?: "tap";
  heldSwipe?: "left" | "right";
};

/** The scene's own state, as the gate keeps it. */
const state = (scene: RipScene) => scene as unknown as Gate;

/** A scene in the state the gate reads, being paid for. */
function payingScene(): RipScene {
  const scene = Object.create(RipScene.prototype) as RipScene;
  Object.assign(scene, {
    tearable: false,
    tear: idleTear(),
    rippedAtMs: null,
    skipRequested: false,
    timeMs: 0,
    queued: undefined,
    heldSwipe: undefined,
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
    s.swipeBegin(40);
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
    s.swipeBegin(40);
    s.swipeEnd();
    s.setTearable(true);
    expect(state(s).tear.mode).toBe("finish");
  });

  it("a swipe still under the finger carries on as a tear from the corner it began at", () => {
    const s = payingScene();
    s.swipeBegin(-40);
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
