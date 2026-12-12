import { expect, it } from "vitest";
import { advance, playbackStep, pose, release } from "@/app/dev/rip3d/motion";

it("lets a tap open but returns a short pull", () => {
  expect(release(2, 0)).toBe(true);
  expect(release(40, 0.2)).toBe(false);

  expect(release(100, 0.65)).toBe(true);
});

it("holds at the seam until delivery, even with Skip, without banking the wait", () => {
  const waiting = advance("snap", 0, 7000, false, false);
  expect(waiting.phase).toBe("wait");
  expect(advance("snap", waiting.ms, 20, true, false).phase).toBe("release");
  expect(advance("snap", 0, 20, false, true).phase).toBe("wait");
  expect(advance("snap", 0, 20, true, true).phase).toBe("done");
});
it.each(["peel", "snap", "glide"] as const)("lands %s at the Reveal rect and clears the wrapper", (kind) => {
  const frame = pose(kind, 5000, 1);
  expect(frame.land).toBe(1);
  expect(frame.clear).toBe(1);
  expect(frame.tilt).toBe(0);
  expect(pose(kind, 0, 0).clear).toBe(0);
});

it("excludes the stall before a tap and bounds long frames like the current rip", () => {
  expect(playbackStep(1200, 0, 1180)).toBe(20);
  expect(playbackStep(1190, 0, 1200)).toBe(0);
  expect(playbackStep(2400, 1200, 1180)).toBe(250);
});
