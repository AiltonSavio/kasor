// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { SoldCard } from "@/components/SoldCard";
import { stashReveal } from "@/lib/cardData";
import type { CardPull } from "@/lib/checkout/session";
import { TIERS } from "@/lib/rarity";

const CARD = "SoldLight1111111111111111111111111111111111";
const panel = (pull?: CardPull) => {
  const page = document.createElement("div");
  page.innerHTML = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <SoldCard card={CARD} name="Litwick" pull={pull} />
    </QueryClientProvider>,
  );
  return page.querySelector(".card-lit")?.getAttribute("style") ?? "";
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("a sold Card's light", () => {
  it("stays the rarity it was pulled at", () => {
    stashReveal({
      card: { address: CARD, name: "Litwick", imageUrl: undefined, insuredValue: 300, rarity: "Epic" },
      buyback: 255_000_000n,
      buybackEndsAt: undefined,
      packType: "pokemon_25",
    });
    expect(panel()).toContain(TIERS.epic.colour);
  });

  it("is plain when this browser did not see the pull", () => {
    expect(panel()).toBe("");
  });

  it("is the one its checkout's record names when no rip was seen here, as for a game's Card", () => {
    expect(panel({ wallet: "Ana", pack: "pokemon_100", rarity: "Epic", insuredValue: 926.58 })).toContain(
      TIERS.epic.colour,
    );
  });
});
