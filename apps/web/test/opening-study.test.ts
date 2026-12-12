import { expect, it } from "vitest";
import { advance, pose, release } from "@/app/dev/rip3d/motion";

it("lets a tap open but returns a short pull or cancelled drag", () => {
  expect(release(2, 0, false)).toBe(true);
  expect(release(40, 0.2, false)).toBe(false);
  expect(release(100, 0.65, true)).toBe(false);
  expect(release(100, 0.65, false)).toBe(true);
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
