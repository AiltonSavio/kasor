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
  it("says what a creator can change and what proof editing needs, before the field", () => {
    const page = text({ state: "none" });
    expect(page).toContain("Packs, name, intro, links, colors, layout and artwork");
    expect(page).toContain("Editing needs proof you control this mint");
    expect(page).toContain("Kasor approves");
    expect(page).toContain("DNS");
    expect(page).not.toContain("Rip Again");
    expect(page.indexOf("Editing needs proof")).toBeLessThan(page.indexOf("Token mint address"));
  });

  it("names the field for what it is", () => {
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
    expect(markup).toMatch(/<label[^>]*>Token mint address/);
    expect(markup).toContain('name="mint"');
  });

  it("shows the token it found before Preview", () => {
    const page = text({
      state: "found",
      mint: BONK,
      token: { name: "Bonk", symbol: "bonk", image: "https://coin-images.coingecko.com/bonk.png" },
    });
    expect(page).toContain("Bonk");
    expect(page).toContain("$BONK");
    expect(page).toContain("DezX…B263");
    expect(page.indexOf("Bonk")).toBeLessThan(page.indexOf("Preview Pack"));
  });

  it("says when it is still looking, and when no token details exist for the mint", () => {
    expect(text({ state: "looking", mint: BONK })).toContain("Looking up this mint");
    expect(text({ state: "unknown", mint: BONK })).toContain("No token details found for DezX…B263");
    expect(text({ state: "unavailable", mint: BONK })).toContain("Token details unavailable");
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
