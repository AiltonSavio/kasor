import { expect, it } from "vitest";
import { shot } from "@/app/dev/rip3d/shots";
import { BURST_MS, FIRST_DETAIL_MS, phaseAt, scheduleFor } from "@/lib/rip3d/timeline";

it.each(["mint", "tide", "eclipse"] as const)(
  "keeps %s on the existing rip clock through the last detail and handoff",
  (mode) => {
    const phases = scheduleFor(3);
    const sample = (t: number) => shot(mode, t, phaseAt(t, phases));
    expect(sample(BURST_MS - 1).exit).toBe(0);
    expect(sample(BURST_MS + 450).exit).toBeGreaterThan(0);
    expect(sample(FIRST_DETAIL_MS).exit).toBe(1);
    expect(sample(10000).finish).toBe(0);
    expect(sample(12400).finish).toBe(1);
    expect(sample(12400).stage).toBe(0);
  },
);

it("brings the ticker in gradually before the final handoff", () => {
  const opacity = (ms: number) => shot("mint", ms, phaseAt(ms)).ticker;
  expect(opacity(10500)).toBe(0);
  expect(opacity(11600)).toBeGreaterThan(0);
  expect(opacity(11600)).toBeLessThan(1);
  expect(opacity(12400)).toBe(1);
});
