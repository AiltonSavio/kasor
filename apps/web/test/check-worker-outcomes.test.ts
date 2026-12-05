import { describe, expect, it } from "vitest";
import { verdict } from "../scripts/check-worker-outcomes.mjs";

const row = (status: string, requests: number, cpuUs = 10_000) => ({
  dimensions: { status },
  sum: { requests },
  quantiles: { cpuTimeP50: cpuUs, cpuTimeP99: cpuUs },
});

describe("the Worker's outcomes over the last hours", () => {
  it("pass when every request ran, a visitor who left early included", () => {
    expect(verdict([row("success", 6180), row("clientDisconnected", 40)])).toMatchObject({
      total: 6220,
      failed: 0,
      ok: true,
    });
  });

  it("fail when Cloudflare stopped requests for going over a limit, with the CPU time they were stopped at", () => {
    const result = verdict([row("success", 6180, 6652), row("exceededResources", 32)]);
    expect(result).toMatchObject({ total: 6212, failed: 32, ok: false });
    expect(result.outcomes[1]).toEqual({
      status: "exceededResources",
      requests: 32,
      cpuP50Ms: 10,
      cpuP99Ms: 10,
    });
  });

  it("fail when requests ended in an exception", () => {
    expect(verdict([row("success", 10), row("scriptThrewException", 1)]).ok).toBe(false);
  });

  it("fail when there was no request to judge", () => {
    expect(verdict([]).ok).toBe(false);
  });
});
