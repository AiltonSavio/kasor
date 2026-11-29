// @vitest-environment happy-dom
// Ticket 50: How it works states the network's Config. The first paint is what the network declares (NETWORKS in lib/config:
// devnet 75% / 1% / $500 a Loan); once the chain's Config is read, its share, cap and fee replace them on every step.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SPEC_LIMITS } from "../src/lib/borrow";

let answer: () => Promise<unknown>;
vi.mock("../src/lib/chain", () => ({ readLimits: () => answer() }));

// a fresh module per test: the Config is read once per page load, and each test is a new page
const guide = async () => {
  vi.resetModules();
  return (await import("../src/components/GuideProvider")).GuideStory;
};

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const words = () => host.ownerDocument.body.textContent?.replace(/\s+/g, " ") ?? "";

describe("How it works follows the Config", () => {
  it("opens on the network's declared terms, then shows the chain's once they are read", async () => {
    let land: (v: unknown) => void = () => {};
    answer = () => new Promise((r) => (land = r));
    const GuideStory = await guide();
    await act(async () => root.render(<GuideStory purchase={false} startAt={2} onEnd={() => {}} />));
    expect(words()).toContain("Borrow up to 75%");
    expect(words()).toContain("at most $500 a Loan");
    expect(words()).toContain("Up to $38.25");

    await act(async () =>
      land({ limits: { ...SPEC_LIMITS, maxDrawBps: 9000, feeBps: 50, maxLoan: 35_000_000n } }),
    );
    expect(words()).toContain("Borrow up to 90%");
    expect(words()).toContain("at most $35 a Loan");
    expect(words()).toContain("Up to $35");
    expect(words()).toContain("Fee 0.5% · $0.15");
    expect(words()).toContain("Repay $30.15 by the Deadline");
  });

  it("keeps the declared terms when the Config cannot be read", async () => {
    answer = () => Promise.reject(new Error("The Config could not be read"));
    const GuideStory = await guide();
    await act(async () => root.render(<GuideStory purchase={false} startAt={2} onEnd={() => {}} />));
    await act(async () => {});
    expect(words()).toContain("Borrow up to 75%");
  });
});
