import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PackScreen } from "../src/components/PackScreen";
import { type EntranceState, nextEntrance } from "../src/lib/packInfoEntrance";
import type { Pack } from "../src/lib/packs";
import { withData } from "./helpers/dataRoot";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

describe("the pack's name and Rip button sliding in", () => {
  const first: EntranceState = {};

  it("does not slide in when the real content replaces the skeleton: the title would jump 8 px after it was already in place", () => {
    expect(nextEntrance(first, "pokemon_100").animate).toBe(false);
  });
  it("stays still while the same pack is shown again", () => {
    const a = nextEntrance(first, "pokemon_100");
    expect(nextEntrance(a.state, "pokemon_100").animate).toBe(false);
  });
  it("slides in when the Player moves to another pack, for as long as that pack is shown", () => {
    const a = nextEntrance(first, "pokemon_100");
    const b = nextEntrance(a.state, "onepiece_25");
    expect(b.animate).toBe(true);
    expect(nextEntrance(b.state, "onepiece_25").animate).toBe(true);
    expect(nextEntrance(b.state, "pokemon_100").animate).toBe(true);
  });
  it("has a CSS rule that turns the entrance off for the still content", () => {
    expect(css).toMatch(/\.pack-info\.still\s*\{\s*animation:\s*none;/);
  });
});

vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("../src/components/PackCarousel", () => ({ PackCarousel: () => null }));
vi.mock("../src/components/WhatsInside", () => ({ WhatsInside: () => null }));
vi.mock("../src/components/HomeMarkets", () => ({ HomeMarkets: () => null }));
vi.mock("../src/components/PackFacts", () => ({ PackFacts: () => null }));
vi.mock("../src/components/PackBorrow", () => ({ PackBorrow: () => null }));

describe("the first screen's pack info", () => {
  it("is drawn still on the first render, so no slide follows the skeleton", () => {
    const pack = { code: "pokemon_100", name: "Pokémon Sea Arch" } as unknown as Pack;
    const html = renderToStaticMarkup(
      withData(
        <PackScreen
          packs={[pack]}
          total={1}
          chips={[]}
          chip="all"
          onChip={() => undefined}
          packsError={false}
          onRetryPacks={() => undefined}
          index={0}
          onIndex={() => undefined}
          onOpen={() => undefined}
          collect={null}
          rip={{ label: "Rip", disabled: false, onRip: () => undefined }}
          leaving={false}
        />,
      ),
    );
    expect(html).toContain('class="pack-info still"');
  });
});
