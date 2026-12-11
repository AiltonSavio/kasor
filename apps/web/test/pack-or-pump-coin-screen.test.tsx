// @vitest-environment happy-dom
// Pack or Pump against one coin, on the fixture screens (CoinGecko's answers of 2026-12-11 through the real routes).
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PackOrPumpFixture } from "../src/app/dev/screens/[name]/pack-or-pump-fixtures";
import { PackOrPumpScreen } from "../src/components/PackOrPumpScreen";
import { createRoot, type Root } from "./helpers/dataRoot";

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const show = (name: string) => act(() => root.render(<PackOrPumpFixture name={name} />));
const text = (selector: string) => [...host.querySelectorAll(selector)].map((e) => e.textContent?.trim());

it("offers this week's launches first, then one chip per trending coin, each a link that keeps the pack", () => {
  show("pack-or-pump");
  const chips = [...host.querySelectorAll<HTMLAnchorElement>(".pop-chip")];
  expect(chips.map((c) => c.textContent)).toEqual([
    "This week's launches",
    "$Punch",
    "$TWO",
    "$bob",
    "$MOONCAT",
    "$QEPE",
    "$BITPE",
  ]);
  expect(chips[0]?.getAttribute("aria-current")).toBe("page");
  expect(chips[1]?.getAttribute("href")).toBe(
    "/packs/pokemon_25/pack-or-pump?coin=NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump",
  );
  expect(host.querySelector(".pop-range")).toBeNull();
});

it("draws the pack's worst, typical and top pull beside the coin's worst, typical and best three days", () => {
  show("pack-or-pump-coin");
  expect(text(".pop-range-fig.of-pack")).toEqual(["$11.10", "$21.57", "$414.00"]);
  expect(text(".pop-range-fig.of-coin")).toEqual(["$11.36", "$24.89", "$757.05"]);
  expect(host.querySelector(".pop-range-notes")?.textContent).toContain(
    "from every start hour of the last 30 days (648 holds). Punch / SOL pool on PumpSwap.",
  );
  expect(host.querySelector(".pop-floor")?.textContent).toBe("Both are bets. One of them has a floor.");
  // The picker keeps the coin when the Player compares another pack.
  expect(host.querySelector<HTMLAnchorElement>(".pop-pick")?.getAttribute("href")).toContain("?coin=NV2R");
});

it("gives a coin too new to measure no figures, and says so", () => {
  show("pack-or-pump-too-new");
  expect(text(".pop-range-fig.of-coin")).toEqual(["–", "–", "–"]);
  expect(host.querySelector(".pop-range-notes")?.textContent).toContain("$TWO is too new to measure");
});

it("names an address CoinGecko does not know by its ends, with no figures", () => {
  show("pack-or-pump-not-found");
  expect(text(".pop-chip[aria-current='page']")).toEqual(["6Mv4…gQX8"]);
  expect(host.querySelector(".pop-range-notes")?.textContent).toContain(
    "CoinGecko knows no Solana coin at that address.",
  );
});

it("takes a pasted coin address at once, and refuses what is not an address", () => {
  const onCompare = vi.fn();
  act(() =>
    root.render(
      <PackOrPumpScreen
        code="pokemon_25"
        pack={undefined}
        packs={undefined}
        view={undefined}
        rip={{ label: "Rip · $25", disabled: false, onRip: () => {} }}
        choice={{ coin: undefined, trending: [], range: undefined, onCompare }}
      />,
    ),
  );
  const input = host.querySelector<HTMLInputElement>(".pop-address-input");
  const paste = (value: string) => {
    const event = new Event("paste", { bubbles: true, cancelable: true }) as Event & {
      clipboardData: { getData: () => string };
    };
    event.clipboardData = { getData: () => value };
    act(() => void input?.dispatchEvent(event));
  };
  paste(" GM8EysYT8NRSsoULdeYShbRsUdhoUoiB9EN4eW3YETCH ");
  expect(onCompare).toHaveBeenCalledWith("pokemon_25", "GM8EysYT8NRSsoULdeYShbRsUdhoUoiB9EN4eW3YETCH");

  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, "not a coin");
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(
    () =>
      void host
        .querySelector("form.pop-address")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(host.querySelector("[role='alert']")?.textContent).toBe("That is not a Solana address.");
  expect(onCompare).toHaveBeenCalledTimes(1);
});

it("moves to a chip's coin in place on a click, and leaves a click that opens a new tab to the browser", () => {
  const onCompare = vi.fn();
  const punch = { mint: "NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump", symbol: "Punch", name: "Punch" };
  act(() =>
    root.render(
      <PackOrPumpScreen
        code="pokemon_25"
        pack={undefined}
        packs={undefined}
        view={undefined}
        rip={{ label: "Rip · $25", disabled: false, onRip: () => {} }}
        choice={{ coin: undefined, trending: [punch], range: undefined, onCompare }}
      />,
    ),
  );
  const chip = [...host.querySelectorAll<HTMLAnchorElement>(".pop-chip")].find((a) =>
    a.textContent?.endsWith("$Punch"),
  );
  expect(chip?.getAttribute("href")).toBe(`/packs/pokemon_25/pack-or-pump?coin=${punch.mint}`);
  const click = (init: MouseEventInit) => {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init });
    act(() => void chip?.dispatchEvent(event));
    return event.defaultPrevented;
  };
  expect(click({})).toBe(true);
  expect(onCompare).toHaveBeenCalledWith("pokemon_25", punch.mint);
  expect(click({ ctrlKey: true })).toBe(false);
  expect(onCompare).toHaveBeenCalledTimes(1);
});
