import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CreatorEntryView, type MintLookup, mintLookup } from "@/components/tokens/CreatorEntryView";
import { SquadsDelegation } from "@/components/tokens/SquadsDelegation";
import { accessWords } from "@/lib/data/community";
import { KASOR_SEAL } from "@/lib/pouchFace";
import { NEUTRAL_SEAL } from "@/lib/tokenMedallion";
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
    expect(mintFromText(`https://kasor.app/tokens/${BONK}?pack=pokemon_25`)).toBe(BONK);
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
    const intro =
      "Give your community its own Pack page. Holders rip trading card Packs and can sell their Cards for your token.";
    expect(markup).toContain(`</h1><p class="creator-intro">${intro}</p>`);
    expect(markup.split(intro)).toHaveLength(2);
    expect(markup).not.toContain("Preview Pack");
  });

  it("shows the pouch before anything is pasted", () => {
    const markup = text({ state: "none" });
    expect(markup).not.toContain("Packs, name, intro, links");
    expect(
      renderToStaticMarkup(
        <CreatorEntryView
          ready
          text=""
          onText={() => {}}
          lookup={{ state: "none" }}
          invalid={false}
          onPreview={() => {}}
        />,
      ),
    ).toMatch(/class="creator-stage"[\s\S]*<img[^>]*src="\/packs\/token\/mixed-5000\.webp"[\s\S]*>KASOR</);
  });

  it("keeps liquidity order and switches from Kasor to the picked token", () => {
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
    expect(first).toContain("mixed-5000.webp");
    expect(first).toContain(">KASOR<");
    expect(first.indexOf("$10")).toBeLessThan(first.indexOf("$55"));
    expect(first).toContain("CoinGecko API");
    expect(first).toContain("Search or paste a mint or link");
    expect(first.match(/<input /g)).toHaveLength(1);
    expect(first).not.toContain('aria-pressed="true"');
    expect(show(BONK).indexOf('aria-pressed="true"')).toBeLessThan(show(BONK).indexOf("$55"));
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
      ["ready", "This wallet hasn&#x27;t created a token"],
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
      expect(page).toContain("Search or paste a mint or link");
      expect(page).toContain("mixed-5000.webp");
      expect(page).toContain(">KASOR<");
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
    expect(markup).toContain('aria-label="Search or paste a mint or link"');
    expect(markup).toContain('name="mint"');
    expect(markup).toContain('placeholder="Search or paste a mint or link"');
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

  it("writes one dollar sign before a ticker that already starts with one", () => {
    const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
    const found = text({ state: "found", mint: WIF, token: { name: "dogwifhat", symbol: "$wif" } });
    expect(found).toContain("$WIF");
    expect(found).not.toContain("$$");
    const listed = renderToStaticMarkup(
      <CreatorEntryView
        ready
        text=""
        onText={() => {}}
        lookup={{ state: "none" }}
        invalid={false}
        onPreview={() => {}}
        tokens={[{ mint: WIF, name: "dogwifhat", symbol: "$WIF" }]}
      />,
    );
    expect(listed).toContain("$WIF");
    expect(listed).not.toContain("$$");
  });

  it("says the wallet has created no token only while the field holds no mint", () => {
    const none = "created a token";
    expect(text({ state: "none" })).toContain(none);
    expect(text({ state: "found", mint: BONK, token: { name: "Bonk", symbol: "BONK" } })).not.toContain(none);
    for (const state of ["looking", "unknown", "unavailable"] as const)
      expect(text({ state, mint: BONK })).not.toContain(none);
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

  it("keeps Kasor's seal on the Pack until the token is known, and the plain seal only for a token with no logo", () => {
    const pack = (lookup: MintLookup) =>
      renderToStaticMarkup(
        <CreatorEntryView
          ready
          text={BONK}
          onText={() => {}}
          lookup={lookup}
          invalid={false}
          onPreview={() => {}}
        />,
      );
    for (const lookup of [
      { state: "looking", mint: BONK },
      { state: "unknown", mint: BONK },
      { state: "unavailable", mint: BONK },
    ] as const) {
      const markup = pack(lookup);
      expect(markup, lookup.state).toContain(`d="${KASOR_SEAL.k}"`);
      expect(markup, lookup.state).not.toContain(`d="${NEUTRAL_SEAL}"`);
    }
    const noLogo = pack({ state: "found", mint: BONK, token: { name: "Bonk", symbol: "bonk" } });
    expect(noLogo).toContain(`d="${NEUTRAL_SEAL}"`);
    expect(noLogo).not.toContain(`d="${KASOR_SEAL.k}"`);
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
it("covers the three-token entry, a denied paste, loaded page stats and open sheet in the baseline", async () => {
  const { screens } = await import("../ui-baseline.json");
  for (const [name, waitFor] of Object.entries({
    "creator-tokens": ".creator-list button:nth-child(3)",
    "creator-denied": ".mint-line button[type=submit]:disabled",
    "your-pages": ".token-card:only-child .pack-face",
    "your-pages-drafts": ".token-card:only-child .pack-face",
    "your-pages-declined": ".draft-signin button",
    "your-pages-new": ".tokens-empty .btn",
    "your-pages-no-drafts": ".tokens-empty .btn",
    "your-pages-one": ".token-card:only-child .pack-face",
    "your-pages-unpayable": ".token-card:only-child .token-unpayable .in-place",
    "your-pages-empty": ".tokens-empty .btn",
    "creator-no-wallet": ".creator-entry .creator-side button.primary",
    "studio-catalogue":
      '.studio-drawer[data-expanded="true"] .studio-packs fieldset:nth-of-type(7) input:enabled',
    "studio-sheet":
      '.studio-drawer[data-expanded="true"] + .studio-display .studio-device[data-ready] iframe',
  })) {
    expect(screens.find((s) => s.name === name)).toMatchObject({ path: `/dev/screens/${name}`, waitFor });
  }
});
it("uses fixture token identities and real-shaped totals", async () => {
  const { PagesFixture, EntryFixture } = await import("@/app/dev/creator-fixtures");
  const empty = renderToStaticMarkup(<PagesFixture empty />);
  expect(empty).toContain('<h1 class="screen-title">Your communities</h1>');
  expect(empty).toMatch(
    /class="tokens-empty-stage" aria-hidden="true"><\/div><h2>You haven&#x27;t set up a token community yet<\/h2><a [^>]*href="\/token-pack\/preview"[^>]*>Set up a token community<\/a>/,
  );
  expect(empty.match(/Set up a token community/g)).toHaveLength(1);
  const html = renderToStaticMarkup(<PagesFixture empty={false} />);
  expect(html).toContain("Your communities");
  expect(html).toContain("Set up a token community");
  expect(html).toContain("Bonk");
  expect(html).toMatch(/Visits.*128<.*Buyers.*9<.*Packs sold.*14<.*Volume.*\$350.00<.*Earned.*\$3.50</);
  expect(html).toMatch(/pokemon-50.webp.*>BONK</);
  expect(html).not.toMatch(/Moonfrog|Not published yet/);
  const drafts = renderToStaticMarkup(<PagesFixture drafts empty={false} />);
  expect(drafts).toMatch(/aria-selected="true"[^>]*>Drafts</);
  expect(drafts).toMatch(/pokemon-25.webp.*>FROG</);
  expect(drafts).toContain("Not published yet");
  expect(drafts).not.toContain("Visits");
  const one = renderToStaticMarkup(<PagesFixture empty={false} one />);
  expect(one.match(/class="token-card"/g)).toHaveLength(1);
  expect(one).toContain("pokemon-50.webp");
  expect(one).not.toContain("Moonfrog");
  const declined = renderToStaticMarkup(<PagesFixture declined empty={false} />);
  expect(declined).toMatch(/Couldn&#x27;t show your drafts\..*>Try again</);
  expect(declined).toMatch(/aria-selected="true"[^>]*>Drafts</);
  expect(declined).not.toMatch(/Load my tokens|Moonfrog|Not published yet|Visits/);
  const none = renderToStaticMarkup(<PagesFixture drafts empty />);
  expect(none).toMatch(
    /aria-selected="true"[^>]*>Drafts<.*tokens-empty-stage.*<h2>You have no drafts<\/h2>.*Set up a token community/,
  );
  expect(none.match(/Set up a token community/g)).toHaveLength(1);
  const arrived = renderToStaticMarkup(<PagesFixture unsigned empty />);
  expect(arrived).toMatch(
    /aria-selected="true"[^>]*>Published<.*<h2>You haven&#x27;t published a token community yet<\/h2>.*Set up a token community/,
  );
  expect(arrived).not.toMatch(/private|Show my drafts/);
  expect(arrived.match(/Set up a token community/g)).toHaveLength(1);
  const disconnected = renderToStaticMarkup(<EntryFixture name="creator-no-wallet" />);
  expect(disconnected).toContain("site-header");
  expect(disconnected).toContain("Connect the wallet that created your token.");
  expect(disconnected).toContain("creator-stage");
  expect(disconnected).not.toContain("creator-holdings");
  const entry = renderToStaticMarkup(<EntryFixture name="creator-tokens" />);
  expect(
    entry
      .split('class="creator-list"')
      .at(-1)
      ?.match(/aria-pressed=/g),
  ).toHaveLength(3);
  const denied = renderToStaticMarkup(<EntryFixture name="creator-denied" />);
  expect(denied).toContain("doesn&#x27;t own");
  expect(denied).not.toContain("Preview only");
});
it("captures the full studio catalogue at both target sizes without expanding every baseline", async () => {
  const catalogue = await import("./fixtures/studio/ui-baseline.json");
  const { screens } = await import("../ui-baseline.json");
  expect(catalogue.viewports).toEqual(["1440x900", "390x844"]);
  expect(catalogue.screens).toEqual(screens.filter((s) => s.name === "studio-catalogue"));
});

describe("a refused wallet on the entry", () => {
  const PENGU = "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv";
  const ANA = "5V3qpSuw3XmjuZzy2qP54nBeTo8osceL7ki9QuSyPAFN";
  const VAULT = "GziA3ZgkmnUcK9vuscnDpzLTcpHTSnmyQ6JwPKP5oSkR";
  const refusal = {
    reason: "multisig" as const,
    words: "This token's update authority GziA…oSkR is a program address.",
    vault: VAULT,
  };
  it("says why in the server's words, and keeps Design page shut", () => {
    expect(accessWords(refusal)).toBe(refusal.words);
    expect(accessWords("approved")).toBe("You can publish");
    expect(accessWords("checking")).toBe("Checking access…");
    expect(accessWords("asking")).toBe("Approve the request in your wallet to check access.");
    expect(accessWords("failed")).toBe("Couldn't check access");
    const markup = renderToStaticMarkup(
      <CreatorEntryView
        ready
        text={PENGU}
        lookup={{ state: "found", mint: PENGU, token: { name: "Pudgy Penguins", symbol: "PENGU" } }}
        onText={() => {}}
        onPreview={() => {}}
        invalid={false}
        access={accessWords(refusal)}
        after={<SquadsDelegation mint={PENGU} wallet={ANA} vault={VAULT} onClaim={async () => undefined} />}
      />,
    );
    expect(markup).toContain("GziA…oSkR is a program address.");
    expect(markup).toMatch(/<button[^>]*type="submit"[^>]*disabled/);
  });
  it("shows a Squads multisig the exact memo that names this wallet, and asks for the multisig and the signature", () => {
    const markup = renderToStaticMarkup(
      <SquadsDelegation mint={PENGU} wallet={ANA} vault={VAULT} onClaim={async () => undefined} />,
    );
    expect(markup).toContain(`kasor:claim:v1:${PENGU}:${ANA}`);
    expect(markup).toContain("Memo");
    expect(markup).toContain("GziA…oSkR");
    expect(markup).toMatch(/Multisig address/);
    expect(markup).toMatch(/Transaction signature/);
  });
});
