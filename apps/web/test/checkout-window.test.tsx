// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { CHECKOUT_FIXTURES } from "../src/app/dev/checkout/fixtures";
import { CheckoutView } from "../src/components/checkout/CheckoutView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | undefined;
afterEach(() => {
  host?.remove();
  host = undefined;
});

const render = (name: string) => {
  const fixture = CHECKOUT_FIXTURES[name];
  if (!fixture) throw new Error(`no fixture ${name}`);
  host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(<CheckoutView app={fixture.app} screen={fixture.screen} network="devnet" />));
  const buttons = [...host.querySelectorAll("button")].map((b) => ({
    text: b.textContent?.trim(),
    disabled: b.disabled,
  }));
  return { text: host.textContent ?? "", buttons, root: host.querySelector<HTMLElement>(".checkout") };
};

const slider = () => host?.querySelector<HTMLElement>("[role=slider]");
const chipNames = () => [...(host?.querySelectorAll("[data-chip]") ?? [])].map((c) => c.textContent?.trim());
const button = (label: string) =>
  [...(host?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === label);
const press = (label: string) => act(() => button(label)?.click());

describe("the checkout window", () => {
  it("never shows the partner's name, and says Kasor sells the packs, in every state", () => {
    for (const name of Object.keys(CHECKOUT_FIXTURES)) {
      const { text } = render(name);
      expect(text, name).not.toMatch(/collector/i);
      expect(text, name).toContain("Packs are sold by Kasor");
      expect(text, name).toContain("Powered by Kasor");
    }
  });

  it("wears the app's name and colours", () => {
    const { text, root } = render("packs");
    expect(text).toContain("Ben's Perps");
    expect(root?.style.getPropertyValue("--co-accent")).toBe("#7c5cff");
    expect(root?.style.getPropertyValue("--co-bg")).toBe("#0b0b12");
  });

  it("shows the app's packs in the home's carousel, under the home's type chips", () => {
    const { buttons } = render("packs");
    expect(chipNames()).toEqual(["All", "Pokémon", "One Piece", "Riftbound"]);
    expect(slider()?.getAttribute("aria-valuemax")).toBe("5");
    expect(slider()?.getAttribute("aria-valuetext")).toBe("Pokémon Meadow, $25");
    expect(host?.querySelector(".checkout-pack-name")?.textContent).toBe("Pokémon Meadow");
    expect(buttons).toContainEqual({ text: "Rip · $25", disabled: false });
  });

  it("shows each pack by its picture, name and price only: no odds, no worst or average pull", () => {
    const { text } = render("packs");
    expect(text).not.toMatch(/odds|worst|average|common \d|%/i);
  });

  it("a type chip leaves only that type's packs", () => {
    render("packs");
    press("One Piece");
    expect(slider()?.getAttribute("aria-valuemax")).toBe("2");
    expect(slider()?.getAttribute("aria-valuetext")).toBe("One Piece Fair Wind, $50");
    expect(button("Rip · $50")?.disabled).toBe(false);
  });

  it("offers no Rip the wallet cannot pay for", () => {
    render("packs-short");
    expect(button("Rip · $25")?.disabled).toBe(false);
    act(() => slider()?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(slider()?.getAttribute("aria-valuetext")).toBe("Pokémon Storm Peak, $50");
    expect(button("Rip · $50")?.disabled).toBe(true);
  });

  it("offers Sell and deposit with the amount, and Keep, unless the app always sells", () => {
    expect(render("reveal").buttons.map((b) => b.text)).toEqual([
      "×",
      "Sell and deposit $31",
      "Keep the Card",
    ]);
    expect(render("always-sell").buttons.map((b) => b.text)).toEqual(["×", "Sell and deposit $31"]);
  });

  it("ends with what was deposited, or that nothing was", () => {
    expect(render("sold").text).toContain("$31 USDC is in your wallet");
    expect(render("kept").text).toContain("Nothing was deposited");
  });
});
