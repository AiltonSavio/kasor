import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TokenFindView } from "@/components/tokens/TokenFindView";
import { TokenPacksView } from "@/components/tokens/TokenPacksView";
import { changeWords } from "@/lib/ribbon";
import { tokenPath } from "@/lib/routes";
import { mintPath } from "@/lib/tokenPack/mintPath";
import type { FindReport, TokenPacksReport } from "@/lib/tokenPack/token";
import { filterRows, packFilters } from "@/lib/tokenPack/view";

// Ana opened the link a friend shared for FROG. Three Packs: the $25 Pokémon Pack can be swapped in full, the $50
// Pokémon Pack's largest pulls can't, and the $50 One Piece Pack is empty in a tier.
const FROG = "FRoG5kJpPq8pump111111111111111111111111111";
const ATTRIBUTION = {
  text: "Powered by CoinGecko API",
  url: "https://www.coingecko.com/en/api?utm_source=kasor&utm_medium=referral",
};
const pokemon = { id: "pokemon", label: "Pokémon" };
const onepiece = { id: "onepiece", label: "One Piece" };

const REPORT: TokenPacksReport = {
  token: { network: "mainnet", mint: FROG, name: "Frog", symbol: "FROG", decimals: 6 },
  priceUsd: 0.001,
  checkedAt: Date.parse("2026-12-11T12:00:00Z"),
  swapsLive: false,
  packs: [
    {
      code: "pokemon_25",
      name: "Pokémon Pack",
      franchise: pokemon,
      price: 25,
      eligibility: {
        state: "available",
        reason: "Every pull's sale, up to $510, can be swapped into FROG now.",
      },
    },
    {
      code: "pokemon_50",
      name: "Pokémon Pack",
      franchise: pokemon,
      price: 50,
      eligibility: {
        state: "limited",
        reason:
          "A pull that sells for over $170 can't be swapped into FROG now (up to 0.5% of pulls): you would keep that Card, or sell it for USDC.",
        unquotable: { aboveUsdc: "170000000", chance: 0.005 },
      },
    },
    {
      code: "onepiece_50",
      name: "One Piece Pack",
      franchise: onepiece,
      price: 50,
      eligibility: {
        state: "unavailable",
        reason: "One of this Pack's tiers is empty, so it can't be opened now.",
      },
    },
  ],
  attribution: ATTRIBUTION,
};

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ");

const packs = (report = REPORT, filter = {}, chosen?: string) =>
  renderToStaticMarkup(
    <TokenPacksView
      report={report}
      chosen={chosen}
      onChoose={() => undefined}
      onOpen={() => undefined}
      filter={filter}
      onFilter={() => undefined}
      onRefresh={() => undefined}
      shareUrl={`https://devnet.kasor.app${tokenPath(FROG)}`}
    />,
  );

describe("the filters", () => {
  it("offer each franchise and price the Packs have, in order", () => {
    expect(packFilters(REPORT.packs)).toEqual({ franchises: [pokemon, onepiece], prices: [25, 50] });
  });

  it("keep the Packs of the chosen franchise and price", () => {
    expect(filterRows(REPORT.packs, { franchise: "pokemon" }).map((p) => p.code)).toEqual([
      "pokemon_25",
      "pokemon_50",
    ]);
    expect(filterRows(REPORT.packs, { price: 50 }).map((p) => p.code)).toEqual(["pokemon_50", "onepiece_50"]);
    expect(filterRows(REPORT.packs, { franchise: "pokemon", price: 50 }).map((p) => p.code)).toEqual([
      "pokemon_50",
    ]);
  });
});

describe("the Packs for FROG", () => {
  it("opens the first eligible Pack in a carousel and keeps unavailable Packs inspectable", () => {
    const report = { ...REPORT, packs: [...REPORT.packs].reverse() };
    const html = packs(report);
    expect(html).toContain('role="slider"');
    expect(html).toContain('aria-valuemax="3"');
    expect(html).toContain('aria-valuetext="Pokémon Pack, $25"');
    expect(packs(report, { franchise: "onepiece" })).toContain('aria-valuetext="One Piece Pack, $50"');
    expect(text(packs(report, { franchise: "onepiece", price: 25 }))).toContain("No Pack matches");
  });

  it("keeps the chosen Pack and its own sale limit after a quote refresh reorders the options", () => {
    const html = packs({ ...REPORT, packs: [...REPORT.packs].reverse() }, {}, "pokemon_50");
    expect(html).toContain('aria-valuetext="Pokémon Pack, $50"');
    expect(text(html)).toContain("up to 0.5% of pulls");
    expect(text(html)).not.toContain("Every pull's sale");
    expect(text(packs(REPORT, { franchise: "onepiece" }, "pokemon_50"))).toContain(
      "One Piece Pack $50 Unavailable",
    );
  });

  it("names the token by its network and full mint, and the link to share keeps the mint", () => {
    const t = text(packs());
    expect(t).toContain("Packs for FROG");
    expect(t).toContain("Copy link");
    expect(t).toContain("Frog");
    expect(t).toContain("FROG");
    expect(t).toContain("Solana");
    expect(t).toContain(FROG);
    expect(packs()).toContain(`value="https://devnet.kasor.app/tokens/${FROG}"`);
  });

  it("tells what Ana receives apart from what she pays with", () => {
    const t = text(packs());
    expect(t).toContain("Sell your Card for FROG");
    expect(t).toContain("Pay in USDC or a token you hold");
  });

  it("names the destination without promising conversion on restricted Packs", () => {
    for (const code of ["pokemon_50", "onepiece_50"]) {
      const t = text(packs(REPORT, {}, code));
      expect(t).toContain("Sale destination FROG");
      expect(t).not.toContain("Sell your Card for FROG");
    }
  });

  it("shows each Pack's state and its reason", () => {
    const t = text(packs());
    expect(t).toMatch(/Pokémon Pack \$25 Available Every pull's sale, up to \$510/);
    expect(text(packs(REPORT, { price: 50 }))).toMatch(
      /Pokémon Pack \$50 Limited A pull that sells for over \$170/,
    );
    expect(text(packs(REPORT, { franchise: "onepiece" }))).toMatch(
      /One Piece Pack \$50 Unavailable One of this Pack's tiers is empty/,
    );
  });

  it("lets Ana buy a Pack that is Available or Limited, and offers no way into an Unavailable one", () => {
    const buy = (code: string) => `href="${mintPath(FROG, code).replace("&", "&amp;")}"`;
    const available = packs();
    expect(available).toContain(buy("pokemon_25"));
    expect(available).not.toContain(buy("pokemon_50"));
    expect(available).not.toContain(buy("onepiece_50"));
    const limited = packs(REPORT, {}, "pokemon_50");
    expect(limited).toContain(buy("pokemon_50"));
    expect(limited).not.toContain(buy("pokemon_25"));
    expect(packs(REPORT, {}, "onepiece_50")).not.toContain(buy("onepiece_50"));
  });

  it("lists only the chosen franchise's Packs", () => {
    const t = text(packs(REPORT, { franchise: "onepiece" }));
    expect(t).toContain("One Piece Pack");
    expect(t).not.toContain("Every pull's sale");
  });

  it("says on devnet that the routes are mainnet's and nothing is swapped", () => {
    expect(text(packs())).toContain("Mainnet quotes · No swaps on devnet");
    expect(text(packs({ ...REPORT, swapsLive: true }))).not.toContain("No swaps on devnet");
  });

  it("puts the token's own problem above the Packs", () => {
    const t = text(
      packs({ ...REPORT, problem: "Its market opened 27 hours ago: too new to trust its price." }),
    );
    expect(t.indexOf("too new to trust")).toBeLessThan(t.indexOf("Pokémon Pack"));
  });

  it("credits CoinGecko with its link", () => {
    expect(packs()).toContain(`href="${ATTRIBUTION.url.replace(/&/g, "&amp;")}"`);
  });
});

describe("finding a token", () => {
  it("says a day's move with a sign, one decimal under 100% and none above", () => {
    expect(changeWords(2.44)).toBe("+2.4%");
    expect(changeWords(-14.16)).toBe("−14.2%");
    expect(changeWords(575.223)).toBe("+575%");
    expect(changeWords(0)).toBe("0.0%");
  });

  const REPORT_FOUND: FindReport = {
    query: "bonk",
    tokens: [
      {
        chain: "Solana",
        mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
        name: "Bonk",
        symbol: "Bonk",
        liquidityUsd: 1_000_000,
        supported: true,
        listed: true,
      },
      {
        chain: "BNB Chain",
        mint: "0xa697e272a73744b343528c3bc4702f2565b2f422",
        name: "Bonk",
        symbol: "Bonk",
        liquidityUsd: 5_000,
        supported: false,
        listed: true,
        reason: "This Bonk is on BNB Chain. Kasor sends Solana tokens only.",
      },
    ],
    attribution: ATTRIBUTION,
  };
  const find = (report: FindReport | undefined) =>
    renderToStaticMarkup(<TokenFindView query="bonk" report={report} onQuery={() => undefined} />);

  it("identifies external trends without implying any Kasor openings or creator edits", () => {
    const html = renderToStaticMarkup(
      <TokenFindView
        query=""
        report={undefined}
        trends={[{ mint: FROG, name: "Frog", symbol: "FROG" }]}
        onQuery={() => undefined}
      />,
    );
    expect(text(html)).toContain("Trending on Solana");
    expect(html).toContain('alt="CoinGecko API"');
    expect(text(html)).not.toMatch(/most opened|recently customized/i);
    expect(html).toContain(`href="/?token=${FROG}"`);
  });

  it("separates the selectable Solana matches from other networks even when a namesake ranks first", () => {
    const html = find({ ...REPORT_FOUND, tokens: [...REPORT_FOUND.tokens].reverse() });
    expect(text(html)).toContain("Find a token");
    expect(text(html)).toContain("Solana 1");
    expect(text(html)).toContain("Other networks 1");
    expect(html.indexOf("DezXAZ8z")).toBeLessThan(html.indexOf("Other networks"));
    expect(html.indexOf("Other networks")).toBeLessThan(html.indexOf("0xa697"));
  });

  it("links a Solana match to its Packs by full mint, showing the mint", () => {
    const html = find(REPORT_FOUND);
    expect(html).toContain(`href="/?token=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"`);
    expect(text(html)).toContain("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
  });

  it("marks a token CoinGecko lists as a coin", () => {
    expect(text(find(REPORT_FOUND))).toContain("Listed on CoinGecko");
    const unlisted = { ...REPORT_FOUND, tokens: REPORT_FOUND.tokens.map((t) => ({ ...t, listed: false })) };
    expect(text(find(unlisted))).not.toContain("Listed on CoinGecko");
  });

  it("shows a same-named token on another network with its reason and no link", () => {
    const html = find(REPORT_FOUND);
    expect(text(html)).toContain("This Bonk is on BNB Chain. Kasor sends Solana tokens only.");
    expect(html).not.toContain(`href="/?token=0xa697e272a73744b343528c3bc4702f2565b2f422"`);
  });

  it("says why nothing was found", () => {
    const t = text(find({ ...REPORT_FOUND, tokens: [], note: 'CoinGecko finds no token named "bonk".' }));
    expect(t).toContain('CoinGecko finds no token named "bonk".');
  });
});

it("prints the report token's ticker and logo on the Pack carousel", () => {
  const html = packs({ ...REPORT, token: { ...REPORT.token, image: "/frog.png" } });
  expect(html).toMatch(/<image[^>]*href="\/frog.png"/);
  expect(html).toContain(">FROG</text>");
});
