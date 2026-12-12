import { Box3, Scene, Texture } from "three";
import { expect, it } from "vitest";
import { stageSet } from "@/app/dev/rip3d/direction";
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

it.each(["mint", "tide", "eclipse"] as const)("keeps the %s stage behind the emerging slab", (mode) => {
  const scene = new Scene();
  const place = stageSet({ scene, environment: new Texture() }, mode);
  for (let ms = BURST_MS; ms <= FIRST_DETAIL_MS; ms += 50) {
    const s = shot(mode, ms, phaseAt(ms));
    place(s, ms / 1000);
    const z = s.z * s.emerging - s.pose.depth * (1 - s.emerging);
    const front = new Box3().setFromObject(scene, true).max.z;
    expect(front, `stage at ${ms} ms`).toBeLessThan(z - s.width * 0.65);
  }
});
