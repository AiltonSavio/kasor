import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TradeTicket } from "../src/components/TradeTicket";
import { SPEC_LIMITS } from "../src/lib/borrow";
import type { Reveal } from "../src/lib/flow";
import type { Hidden } from "../src/lib/hidden";
import { devChoices } from "../src/lib/predict/devData";
import { withData } from "./helpers/dataRoot";

const hidden = vi.hoisted(() => ({ now: [] as Hidden[] }));
vi.mock("../src/components/useHidden", () => ({ useHidden: () => hidden.now }));

const reveal: Reveal = {
  packType: "pokemon_25",
  buyback: 51_000_000n,
  buybackEndsAt: new Date(Date.now() + 3 * 86_400_000),
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Nidorino",
    imageUrl: "/x.webp",
    insuredValue: 60,
    rarity: "Common",
  },
};
const now = BigInt(Math.floor(Date.now() / 1000));
const ticket = (hide: Hidden[]) => {
  hidden.now = hide;
  return renderToStaticMarkup(
    withData(
      <TradeTicket
        reveal={reveal}
        limits={SPEC_LIMITS}
        busy={false}
        error={undefined}
        selection={{ tab: "perps", market: "BTC", side: "long" }}
        onBorrow={() => {}}
        onBack={() => {}}
        preview={{ tab: "predictions", now, feed: "ready", choices: devChoices(now) }}
      />,
    ),
  ).replace(/<[^>]+>/g, " ");
};

describe("the Borrow sheet where perps trades are not offered (Canada, the United Kingdom)", () => {
  it("opens on Predictions with no Perps tab, market or leverage, even when the address asks for a BTC long", () => {
    const words = ticket(["perps"]);
    expect(words).not.toMatch(/Perps|Long|Short|Leverage|10x|BTC/);
    expect(words).toContain("Pick an event to bet on.");
  });

  it("offers both kinds everywhere else, on the kind the address asks for", () => {
    const words = ticket([]);
    expect(words).toContain("Perps");
    expect(words).toContain("Predictions");
    expect(words).toContain("Long");
  });
});
