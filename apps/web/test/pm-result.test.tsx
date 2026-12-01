// @vitest-environment happy-dom
// Ticket 46: a resolved bet on an open Loan says what to do in one tap. A win collects the winnings and repays together; a loss
// sells the Card now, so the change reaches the Player today and the Pool's USDC is free again.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PmResult } from "../src/components/PmResult";

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const owed = 5_050_000n;
function show(props: Partial<Parameters<typeof PmResult>[0]> = {}) {
  const onTake = vi.fn();
  const onSell = vi.fn();
  act(() =>
    root.render(
      <PmResult
        side="yes"
        winner={1}
        winnings={9_510_419n}
        owed={owed}
        isPlayer
        onTake={onTake}
        onSell={onSell}
        {...props}
      />,
    ),
  );
  const button = host.querySelector("button");
  return { onTake, onSell, button, text: host.textContent ?? "" };
}

describe("a resolved bet on an open Loan", () => {
  it("won: one button takes the winnings and repays, and says what stays in the wallet", () => {
    const { onTake, onSell, button, text } = show();
    expect(text).toContain("Your side won");
    // the redemption is the wallet's, from every bet on the market; the Repay is this Card's alone
    expect(text).toContain("Your wallet holds $9.51 of winnings on this market, from every bet on it.");
    expect(text).toContain("repay this Card's $5.05");
    expect(text).toContain("$4.46 stays in your wallet");
    expect(text).toContain("Figures are rounded to the cent.");
    expect(button?.textContent).toBe("Take winnings and repay");
    act(() => button?.click());
    expect(onTake).toHaveBeenCalledTimes(1);
    expect(onSell).not.toHaveBeenCalled();
  });

  it("won less than is owed: says the rest comes from the wallet", () => {
    const { text } = show({ winnings: 3_000_000n });
    expect(text).toContain("repay this Card's $5.05");
    expect(text).toContain("$2.05 of it comes from your wallet's USDC");
  });

  it("lost: one button sells the Card now, before the Deadline's sale", () => {
    const { onTake, onSell, button, text } = show({ winner: 2, winnings: 0n });
    expect(text).toContain("Your side lost");
    expect(button?.textContent).toBe("Sell Card now");
    act(() => button?.click());
    expect(onSell).toHaveBeenCalledTimes(1);
    expect(onTake).not.toHaveBeenCalled();
  });

  it("shows nothing before the result, or once the winnings were collected elsewhere", () => {
    expect(show({ winner: 0 }).text).toBe("");
    expect(show({ winnings: 0n }).text).toBe("");
  });

  it("another wallet sees the result but cannot press for the Player", () => {
    expect(show({ isPlayer: false }).button?.disabled).toBe(true);
  });

  it("never uses the words the app keeps off the screen", () => {
    for (const text of [show().text, show({ winner: 2, winnings: 0n }).text]) {
      // Collect is the Claim account's word (GLOSSARY.md): the bet's winnings are taken, not collected
      expect(text).not.toMatch(/claim|collect|forfeit|reclaim|draw|surrender/i);
    }
  });
});
