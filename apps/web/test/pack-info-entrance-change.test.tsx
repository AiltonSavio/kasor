// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PackScreen, type PackScreenProps } from "../src/components/PackScreen";
import { openPackFromHome } from "../src/lib/homeReturn";
import type { Pack } from "../src/lib/packs";
import { createRoot, type Root } from "./helpers/dataRoot";

vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("../src/components/PackCarousel", () => ({ PackCarousel: () => null }));
vi.mock("../src/components/WhatsInside", () => ({ WhatsInside: () => null }));
vi.mock("../src/components/HomeMarkets", () => ({ HomeMarkets: () => null }));
vi.mock("../src/components/PackFacts", () => ({ PackFacts: () => null }));
vi.mock("../src/components/PackBorrow", () => ({ PackBorrow: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const packs = [
  { code: "pokemon_100", name: "Pokémon Sea Arch" },
  { code: "onepiece_25", name: "One Piece Pack" },
] as unknown as Pack[];

const props = (index: number): PackScreenProps => ({
  packs,
  total: 2,
  chips: [],
  chip: "all",
  onChip: () => undefined,
  packsError: false,
  onRetryPacks: () => undefined,
  index,
  onIndex: () => undefined,
  onOpen: () => undefined,
  collect: null,
  rip: { label: "Rip", disabled: false, onRip: () => undefined },
  leaving: false,
});

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const info = () => host.querySelector(".pack-info")?.className;

describe("the pack info's entrance on a real pack change", () => {
  it("is still for the first pack, slides in for another pack, and keeps sliding while it is shown", async () => {
    await act(async () => root.render(<PackScreen {...props(0)} />));
    expect(info()).toBe("pack-info still");
    await act(async () => root.render(<PackScreen {...props(1)} />));
    expect(info()).toBe("pack-info");
    await act(async () => root.render(<PackScreen {...props(1)} />));
    expect(info()).toBe("pack-info");
    await act(async () => root.render(<PackScreen {...props(0)} />));
    expect(info()).toBe("pack-info");
  });
});

it("restores the scroll of the selected pack once its carousel returns", async () => {
  const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.stubGlobal("scrollY", 130);
  try {
    history.replaceState({ route: "home" }, "");
    openPackFromHome("onepiece_25");
    vi.stubGlobal("scrollY", 0);
    await act(async () => root.render(<PackScreen {...props(1)} />));
    expect(scroll).toHaveBeenCalledWith({ top: 130, behavior: "instant" });
    expect(history.state).toEqual({ route: "home" });
    await act(async () => root.render(<PackScreen {...props(0)} />));
    await act(async () => root.render(<PackScreen {...props(1)} />));
    expect(scroll).toHaveBeenCalledTimes(1);
  } finally {
    scroll.mockRestore();
    vi.unstubAllGlobals();
  }
});
