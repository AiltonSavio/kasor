// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { CHECKOUT_FIXTURES, type CheckoutFixture } from "../src/app/dev/checkout/fixtures";
import {
  type CheckoutMoves,
  type CheckoutScreen,
  CheckoutView,
} from "../src/components/checkout/CheckoutView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | undefined;
let pressed: string[] = [];
afterEach(() => {
  host?.remove();
  host = undefined;
  pressed = [];
});
const moves = new Proxy({} as CheckoutMoves, {
  get: (_, move: string) => (arg?: unknown) =>
    pressed.push(typeof arg === "string" ? `${move} ${arg}` : move),
});

const render = (name: string | CheckoutFixture) => {
  const fixture = typeof name === "string" ? CHECKOUT_FIXTURES[name] : name;
  if (!fixture) throw new Error(`no fixture ${name}`);
  host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <CheckoutView
        app={fixture.app}
        screen={fixture.screen}
        network={fixture.network ?? "devnet"}
        on={moves}
      />,
    ),
  );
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

  it("leaves the deposit to the app and confirms a kept Card", () => {
    expect(render("sold").text).toContain("Back to Ben's Perps to finish your deposit.");
    expect(render("kept").text).toContain("The Card is in your wallet");
  });

  it("on mainnet, short of the price, Rip still says the price and opens the token sheet", () => {
    const { text } = render("packs-token");
    expect(button("Rip · $25")?.disabled).toBe(false);
    expect(text).toContain("12.80 USDC · any token you hold pays the rest");
    press("Rip · $25");
    expect(pressed).toEqual(["payWithToken pokemon_25"]);
  });

  it("on devnet, short of the price, Rip waits and a link shows what each token would do", () => {
    render("packs-token-devnet");
    expect(button("Rip · $25")?.disabled).toBe(true);
    press("Pay with a token you hold");
    expect(pressed).toEqual(["payWithToken pokemon_25"]);
  });

  it("shows the sale in the app's token at CoinGecko's price, in words linked to CoinGecko, with no logo", () => {
    const { text } = render("reveal-deposit");
    expect(text).toContain("About 0.429242 SOL at CoinGecko's price, the token Ben's Perps takes.");
    expect(host?.querySelector('img[alt="CoinGecko API"]')).toBeNull();
    const credit = host?.querySelector<HTMLAnchorElement>(".checkout-deposit a");
    expect(credit?.textContent).toBe("CoinGecko's price");
    expect(credit?.getAttribute("href")).toBe(
      "https://www.coingecko.com/?utm_source=kasor&utm_medium=referral",
    );
    const plain = render("reveal");
    expect(plain.text).not.toContain("CoinGecko");
  });

  it("on mainnet, after the sale, offers the swap into the app's token or the USDC as it is", () => {
    render("sold-deposit");
    press("Swap into SOL and deposit");
    press("Deposit the USDC instead");
    expect(pressed).toEqual(["swap", "done"]);
  });

  it("refuses to swap into a token CoinGecko's checks fail, and says why", () => {
    const { text, buttons } = render("sold-deposit-refused");
    expect(text).toContain(
      "Ben's Perps takes XORA, but this checkout can't swap into it: Its market opened 27 hours ago: too new to trust its price.",
    );
    expect(buttons.map((b) => b.text)).toEqual(["×", "Deposit in Ben's Perps"]);
  });

  it("hands the sale back to the app without another tap", () => {
    const { text, buttons } = render("sold-deposit-devnet");
    expect(text).toContain("Swapped into 0.429242 SOL");
    expect(buttons.map((b) => b.text)).toEqual(["×"]);
  });

  it("after the swap, says what the wallet received in the app's token", () => {
    expect(render("sold-swapped").text).toContain("Swapped into 0.4281 SOL.");
  });

  it("while the packs cannot be read, says so and never that no pack is on sale", () => {
    const packs = CHECKOUT_FIXTURES["packs-error"] as CheckoutFixture;
    const unread = { ...packs.screen, packs: [], error: "The packs could not be read. Trying again…" };
    const { text } = render({ ...packs, screen: unread as CheckoutScreen });
    expect(text).toContain("The packs could not be read.");
    expect(text).not.toContain("No pack is on sale");
  });

  it("says the swap is done from the chain's record even while the token's price cannot be read", () => {
    const swapped = CHECKOUT_FIXTURES["sold-swapped"] as CheckoutFixture;
    const { text } = render({
      ...swapped,
      screen: { ...swapped.screen, deposit: undefined } as CheckoutScreen,
    });
    expect(text).toContain("Swapped into 0.4281 of the token Ben's Perps takes.");
    expect(text).not.toContain("USDC is in your wallet");
  });
});
it("never shows a second deposit button during automatic swap approval", () => {
  const { text, buttons } = render("sold-deposit-swapping");
  expect(text).toContain("Approve the swap in your wallet.");
  expect(buttons.map((b) => b.text)).toEqual(["×"]);
});
it.each(["sold", "sold-swapped", "sold-deposit-devnet", "kept"])(
  "never claims a completed deposit on %s",
  (name) => {
    const { text } = render(name);
    expect(text).not.toMatch(/deposited/i);
    if (name !== "kept") expect(text).toContain("Back to Ben's Perps to finish your deposit.");
  },
);

describe("the look's Pack image", () => {
  it("is the Packs' main mark in the window's carousel, with the App's name above it", () => {
    render("packs-app-image");
    const marks = [...(host?.querySelectorAll(".checkout-choice image") ?? [])].map((i) =>
      i.getAttribute("href"),
    );
    expect(marks).toContain("/dev/token-logos/round.png");
    const faces = [...(host?.querySelectorAll(".checkout-choice svg") ?? [])]
      .map((f) => f.textContent)
      .join(" ");
    expect(faces).toContain("BEN");
    render("packs");
    expect(host?.querySelector('.checkout-choice image[href="/dev/token-logos/round.png"]')).toBeNull();
  });
});

describe("what plays between the payment and the Card, when the look plays no rip", () => {
  it("the Card's screen still says its name, grade and sale price before the sale", () => {
    const { text } = render("reveal-no-rip");
    expect(text).toContain("Glimmer Otter PSA 9");
    expect(text).toContain("ConditionPSA 9");
    expect(text).toContain("It sells for $31 right now.");
    expect(button("Sell and deposit $31")?.disabled).toBe(false);
  });

  it("holds Sell until the grade is read, and lets the Player sell when it cannot be", () => {
    expect(render("reveal-no-rip-reading").text).toContain("Reading the Card's grade…");
    expect(button("Sell and deposit $31")?.disabled).toBe(true);
    const fixture = CHECKOUT_FIXTURES["reveal-no-rip"];
    if (fixture?.screen.kind !== "reveal") throw new Error("no reveal fixture");
    const { text } = render({ ...fixture, screen: { ...fixture.screen, facts: "unread" } });
    expect(text).toContain("Its grade could not be read: it shows on the Card's label.");
    expect(button("Sell and deposit $31")?.disabled).toBe(false);
  });

  it("the review leads with the grade, then the Card, its year and name, and Skip goes on to the Card", () => {
    const { text, buttons } = render("review");
    expect(text).toContain("ConditionPSA 9");
    expect(text.indexOf("PSA 9")).toBeLessThan(text.indexOf("2026 Glimmer Otter"));
    expect(buttons.map((b) => b.text)).toEqual(["×", "Skip"]);
    press("Skip");
    expect(pressed).toEqual(["skipReview"]);
  });

  it("the review keeps the grade's place while it is read, and can still be skipped", () => {
    const { text, buttons } = render("review-reading");
    expect(text).toContain("Condition…");
    expect(host?.querySelector(".checkout-review-grade")?.getAttribute("aria-busy")).toBe("true");
    expect(buttons.map((b) => b.text)).toEqual(["×", "Skip"]);
  });
});
