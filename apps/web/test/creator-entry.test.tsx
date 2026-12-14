import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CreatorEntryView, type MintLookup, mintLookup } from "@/components/tokens/CreatorEntryView";
import { mintFromText } from "@/lib/tokenPack/mintFromText";

// Ben runs BONK. He copies its mint from wherever he keeps it: the bare address, an explorer link or Kasor's own page.
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

describe("mintFromText", () => {
  it("takes a bare mint, with the spaces and line breaks a copy carries", () => {
    expect(mintFromText(` ${BONK}\n`)).toBe(BONK);
  });

  it("takes the mint out of an explorer or Kasor link", () => {
    expect(mintFromText(`https://solscan.io/token/${BONK}`)).toBe(BONK);
    expect(mintFromText(`https://explorer.solana.com/address/${BONK}?cluster=devnet`)).toBe(BONK);
    expect(mintFromText(`https://kasor.app/?token=${BONK}&pack=pokemon_25`)).toBe(BONK);
  });

  it("finds no mint in words, half an address or a link with none", () => {
    expect(mintFromText("bonk")).toBeUndefined();
    expect(mintFromText(BONK.slice(0, 20))).toBeUndefined();
    expect(mintFromText("https://solscan.io/token/")).toBeUndefined();
  });

  it("refuses a link naming two different addresses, rather than guess which is the token", () => {
    const pool = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";
    expect(mintFromText(`https://dex.example/pair/${pool}?base=${BONK}`)).toBeUndefined();
  });
});

const text = (lookup: MintLookup, invalid = false) =>
  renderToStaticMarkup(
    <CreatorEntryView
      ready
      text={lookup.mint ?? "bonk"}
      onText={() => {}}
      lookup={lookup}
      invalid={invalid}
      onPreview={() => {}}
    />,
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("CreatorEntryView", () => {
  it("names the page once: the button says what the heading says", () => {
    const markup = renderToStaticMarkup(
      <CreatorEntryView
        ready
        text=""
        onText={() => {}}
        lookup={{ state: "none" }}
        invalid={false}
        onPreview={() => {}}
      />,
    );
    expect(markup).toMatch(/<h1[^>]*>Design your token’s page<\/h1>/);
    expect(markup).toMatch(/<button[^>]*type="submit"[^>]*>Design page<\/button>/);
    expect(markup).not.toContain("Preview Pack");
  });

  it("shows the most valuable token on the stage before a pick, then moves to the selection", () => {
    const tokens = [
      { mint: BONK, name: "Bonk", symbol: "bonk", valueUsd: 10, value: "$10", image: "/bonk.png" },
      { mint: "mint2", name: "Frog", symbol: "frog", valueUsd: 55, value: "$55", image: "/frog.png" },
    ];
    const show = (mint?: string) =>
      renderToStaticMarkup(
        <CreatorEntryView
          ready
          text={mint ?? ""}
          lookup={mint ? { state: "found", mint, token: tokens[0] } : { state: "none" }}
          onText={() => {}}
          onPreview={() => {}}
          invalid={false}
          tokens={tokens}
          access={mint ? "You can publish" : undefined}
        />,
      );
    const first = show();
    expect(first).toContain('data-mint="mint2"');
    expect(first.indexOf("$55")).toBeLessThan(first.indexOf("$10"));
    expect(first).toContain("CoinGecko API");
    expect(first).toContain("Search or paste a mint");
    expect(first.match(/<input /g)).toHaveLength(1);
    expect(first).toContain('aria-pressed="true"');
    expect(first.indexOf('aria-pressed="true"')).toBeLessThan(first.indexOf("$55"));
    expect(first.indexOf('name="mint"')).toBeLessThan(first.indexOf("creator-list"));
    expect(first).not.toContain("wallet signature");
    expect(show(BONK)).toContain("✓");
    expect(show(BONK)).toContain(`data-mint="${BONK}"`);
    expect(show(BONK)).toContain("You can publish");
    expect(first).not.toMatch(/DNS|Verify access|sample-mark|My Token Packs|Show my pages/);
  });
  it("distinguishes empty, loading and failed wallets without hiding paste", () => {
    for (const [status, copy] of [
      ["loading", "Loading tokens"],
      ["failed", "Couldn’t load tokens"],
      ["ready", "No tokens in this wallet"],
    ] as const) {
      const page = renderToStaticMarkup(
        <CreatorEntryView
          ready
          text=""
          lookup={{ state: "none" }}
          onText={() => {}}
          onPreview={() => {}}
          invalid={false}
          status={status}
        />,
      );
      expect(page).toContain(copy);
      expect(page).toContain("Search or paste a mint");
      expect(page).not.toContain("pack-face");
    }
  });

  it("names the field for what it takes", () => {
    const markup = renderToStaticMarkup(
      <CreatorEntryView
        ready
        text=""
        onText={() => {}}
        lookup={{ state: "none" }}
        invalid={false}
        onPreview={() => {}}
      />,
    );
    expect(markup).not.toContain("Token mint or link");
    expect(markup).toContain('aria-label="Search or paste a mint"');
    expect(markup).toContain('name="mint"');
    expect(markup).toContain('placeholder="Search or paste a mint"');
  });

  it("shows the token it found before Design page", () => {
    const page = text({
      state: "found",
      mint: BONK,
      token: { name: "Bonk", symbol: "bonk", image: "https://coin-images.coingecko.com/bonk.png" },
    });
    expect(page).toContain("Bonk");
    expect(page).toContain("$BONK");
    expect(page).toContain("DezX…B263");
    expect(page.indexOf("Bonk")).toBeLessThan(page.indexOf("Design page"));
  });

  it("says when it is still looking, and when no token is found at the address", () => {
    expect(text({ state: "looking", mint: BONK })).toContain("Looking up this mint");
    expect(text({ state: "unknown", mint: BONK })).toContain(
      "No token found at this address. Check you copied the token’s mint, not a wallet or a pool. You can still design its page.",
    );
    expect(text({ state: "unavailable", mint: BONK })).toContain(
      "Token details are unavailable right now. You can still design its page.",
    );
  });

  it("refuses words that hold no mint", () => {
    expect(text({ state: "none" }, true)).toContain(
      "Paste one Solana token mint address, or a link that names only that mint.",
    );
  });
});

describe("mintLookup", () => {
  const token = { name: "Bonk", symbol: "bonk" };
  it("keeps a token it found when a later refresh fails", () => {
    expect(mintLookup(BONK, { data: token, isError: true })).toEqual({ state: "found", mint: BONK, token });
  });

  it("names a token by its symbol when it has no name, and calls a mint with neither unknown", () => {
    expect(mintLookup(BONK, { data: { symbol: "bonk" }, isError: false }).state).toBe("found");
    expect(mintLookup(BONK, { data: {}, isError: false }).state).toBe("unknown");
    expect(mintLookup(BONK, { data: undefined, isError: true }).state).toBe("unavailable");
    expect(mintLookup(BONK, { data: undefined, isError: false }).state).toBe("looking");
    expect(mintLookup(undefined, { data: undefined, isError: false }).state).toBe("none");
  });
});
it("waits for the entry's stage in every legacy entry fixture, including a known creator", async () => {
  const { screens } = await import("../ui-baseline.json");
  const entries = screens.filter((s) => s.path.startsWith("/dev/creator-entry/"));
  expect(entries.some((s) => s.name === "creator-entry-saved")).toBe(true);
  expect(entries.filter((s) => s.waitFor !== ".creator-stage[data-ready]")).toEqual([]);
});
