import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TicketChart } from "../src/components/TicketChart";
import { walletAsks } from "../src/lib/approval";
import { CHART_LOADING, chartAfterRead } from "../src/lib/chartLoad";

const points = Array.from({ length: 5 }, (_, i) => ({
  time: i * 60,
  price: BigInt(70_000_000 + i * 10_000),
}));

describe("the ticket's chart while it is loading", () => {
  it("says it is loading, never that it could not be read", () => {
    const html = renderToStaticMarkup(<TicketChart chart={CHART_LOADING} label="SOL price, 1D" />);
    expect(html).toContain("Loading the price history");
    expect(html).not.toContain("could not be read");
  });

  it("says it could not be read only after a read that finished without a chart", () => {
    const failed = chartAfterRead(CHART_LOADING, []);
    expect(failed).toEqual({ status: "failed" });
    expect(renderToStaticMarkup(<TicketChart chart={failed} label="x" />)).toContain("could not be read");
    expect(chartAfterRead(CHART_LOADING, points.slice(0, 1))).toEqual({ status: "failed" });
  });

  it("draws the chart once there are points, and a refresh that fails keeps the chart on screen", () => {
    const ready = chartAfterRead(CHART_LOADING, points);
    expect(ready.status).toBe("ready");
    expect(renderToStaticMarkup(<TicketChart chart={ready} label="SOL" />)).toContain("<svg");
    expect(chartAfterRead(ready, [])).toBe(ready);
  });
});

describe("which wallets ask the Player to approve the payment", () => {
  it("a real wallet asks", () => {
    expect(walletAsks("Phantom")).toBe(true);
    expect(walletAsks("Backpack")).toBe(true);
  });

  it("the demo and dev wallets pay by themselves", () => {
    expect(walletAsks("Demo wallet")).toBe(false);
    expect(walletAsks("Dev wallet")).toBe(false);
  });
});
