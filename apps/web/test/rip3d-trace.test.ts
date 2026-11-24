import { describe, expect, it } from "vitest";
import { TRACE_TO_RIP, traceEnd, traceMove, traceStart } from "@/lib/rip3d/trace";

describe("tracing the tear line", () => {
  it("starts as a point where the finger lands", () => {
    expect(traceStart(0.3)).toEqual({ from: 0.3, to: 0.3, moved: false });
  });

  it("grows in both directions and never shrinks", () => {
    let trace = traceStart(0.5);
    trace = traceMove(trace, 0.7).trace;
    trace = traceMove(trace, 0.4).trace;
    trace = traceMove(trace, 0.6).trace;
    expect(trace).toEqual({ from: 0.4, to: 0.7, moved: true });
  });

  it("rips once enough of the line is traced", () => {
    const start = traceStart(0.1);
    expect(traceMove(start, 0.1 + TRACE_TO_RIP - 0.01).ripped).toBe(false);
    expect(traceMove(start, 0.1 + TRACE_TO_RIP).ripped).toBe(true);
  });

  it("clamps the finger to the pack", () => {
    expect(traceMove(traceStart(0.2), 1.7).trace.to).toBe(1);
    expect(traceStart(-0.4).from).toBe(0);
  });

  it("treats a tap as a request to rip for the Player", () => {
    expect(traceEnd(traceStart(0.5))).toBe("auto");
  });

  it("lets go of a short swipe", () => {
    expect(traceEnd(traceMove(traceStart(0.2), 0.4).trace)).toBe("reset");
  });
});
