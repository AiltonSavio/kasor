// The header neither moves nor changes on a reload or a page change (Ailton's Seeker, 2026-11-29: "whenever I land on a new
// page or reload the page, the components on the navbar have a transition effect, where they go like up and down").
// Measured on the Seeker: a page change moved the header 6 to 8 px with the page (the root View Transition), and a reload
// drew its two controls as blank blocks for about 0.4 s before the real ones replaced them.
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SiteHeader } from "../src/components/SiteHeader";
import { headerHintScript, rememberWalletAddress, WALLET_ADDRESS_KEY } from "../src/lib/walletHint";

const state = vi.hoisted(() => ({ restoring: true }));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ wallet: undefined, restoring: state.restoring, openConnect: () => undefined }),
}));

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const css = read("../src/app/globals.css");
const ADDRESS = "CsAcFh1vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z52QZP";

describe("a page change leaves the header alone", () => {
  it("the header is its own part of the View Transition, outside the page's fade and rise", () => {
    expect(css).toMatch(/\.topbar\.site-header \{[^}]*view-transition-name: site-header;/);
  });

  it("its part has no animation: the new header stands in place at once and the old one is not drawn", () => {
    expect(css).toMatch(
      /::view-transition-group\(site-header\),\s*::view-transition-new\(site-header\) \{\s*animation: none;\s*\}/,
    );
    expect(css).toMatch(/::view-transition-old\(site-header\) \{\s*display: none;\s*\}/);
  });

  it("the page itself still cross-fades", () => {
    expect(css).toMatch(/::view-transition-old\(root\) \{\s*animation: vt-out /);
    expect(css).toMatch(/::view-transition-new\(root\) \{\s*animation: vt-in /);
  });
});

/** Runs the head's script against a browser that remembers `stored`, and returns what it left on the page's root. */
function firstPaint(stored: Record<string, string> | "blocked", build = { demo: true, dev: false }) {
  const dataset: Record<string, string> = {};
  const vars: Record<string, string> = {};
  const localStorage = {
    getItem: (key: string) => {
      if (stored === "blocked") throw new Error("storage is blocked");
      return stored[key] ?? null;
    },
  };
  const document = {
    documentElement: {
      dataset,
      style: {
        setProperty: (name: string, value: string) => {
          vars[name] = value;
        },
      },
    },
  };
  new Function("document", "localStorage", headerHintScript(build))(document, localStorage);
  return { wallet: dataset.wallet, short: vars["--wallet-short"] };
}

describe("before the app starts, the page already knows what the header's wallet button will be", () => {
  const seed = { "card-margin:demo-wallet": "[1,2,3]" };

  it("a remembered demo wallet with its address: the button reads the short address from the first paint", () => {
    const page = firstPaint({ "card-margin:wallet": "demo", ...seed, [WALLET_ADDRESS_KEY]: ADDRESS });
    expect(page).toEqual({ wallet: "back", short: '"CsAc…2QZP"' });
  });

  it("no remembered wallet: Connect wallet from the first paint", () => {
    expect(firstPaint({})).toEqual({ wallet: "none", short: undefined });
    expect(firstPaint({ [WALLET_ADDRESS_KEY]: ADDRESS })).toEqual({ wallet: "none", short: undefined });
  });

  it("a demo wallet whose key is gone, or a build without the demo wallet, does not come back", () => {
    expect(firstPaint({ "card-margin:wallet": "demo", [WALLET_ADDRESS_KEY]: ADDRESS }).wallet).toBe("none");
    const mainnet = { demo: false, dev: false };
    expect(
      firstPaint({ "card-margin:wallet": "demo", ...seed, [WALLET_ADDRESS_KEY]: ADDRESS }, mainnet).wallet,
    ).toBe("none");
  });

  it("the dev wallet comes back in a development build only", () => {
    const stored = { "card-margin:wallet": "dev", [WALLET_ADDRESS_KEY]: ADDRESS };
    expect(firstPaint(stored, { demo: true, dev: true }).wallet).toBe("back");
    expect(firstPaint(stored, { demo: true, dev: false }).wallet).toBe("none");
  });

  it("a wallet that comes back with no address remembered yet, or blocked storage: the quiet blocks, as before", () => {
    expect(firstPaint({ "card-margin:wallet": "demo", ...seed })).toEqual({
      wallet: undefined,
      short: undefined,
    });
    expect(firstPaint("blocked")).toEqual({ wallet: undefined, short: undefined });
  });

  it("the script runs in the page before anything is drawn", () => {
    const layout = read("../src/app/layout.tsx");
    expect(layout).toMatch(/<body>\s*<script[^>]*headerHintScript\(/);
    expect(layout).toMatch(/<html[^>]*suppressHydrationWarning/);
  });
});

describe("the wallet's address is remembered beside its kind", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("kept for a wallet that comes back, dropped for any other and on disconnect", () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    });
    rememberWalletAddress(ADDRESS);
    expect(data.get(WALLET_ADDRESS_KEY)).toBe(ADDRESS);
    rememberWalletAddress(undefined);
    expect(data.has(WALLET_ADDRESS_KEY)).toBe(false);
  });

  it("the wallet context remembers it when a wallet is chosen and when one comes back", () => {
    const context = read("../src/components/WalletContext.tsx");
    expect(context.match(/rememberWalletAddress\(/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

describe("the held header is drawn as what it becomes", () => {
  it("while a wallet may come back, Your Cards is the real chip with its icon and the wallet button takes its text from the page", () => {
    state.restoring = true;
    const html = renderToStaticMarkup(<SiteHeader />);
    expect(html).toMatch(
      /<span class="header-cards header-hold"><svg class="header-cards-icon"[^>]*data-icon="slab"/,
    );
    expect(html).toContain('<span class="pill header-hold" aria-hidden="true"></span>');
    expect(html).not.toContain("Connect wallet");
  });

  it("the quiet blocks are the look only when the page does not know", () => {
    expect(css).toMatch(/html:not\(\[data-wallet\]\) \.site-header \.header-hold \{[^}]*color: transparent;/);
    expect(css).toMatch(
      /\n\.site-header \.header-hold \{\s*display: inline-flex;\s*align-items: center;\s*pointer-events: none;\s*user-select: none;\s*\}/,
    );
  });

  it("the held wallet button reads the short address, or Connect wallet with no wallet, where Your Cards is absent", () => {
    expect(css).toMatch(
      /\.site-header \.pill\.header-hold::before \{\s*content: var\(--wallet-short, "0000…0000"\);/,
    );
    expect(css).toMatch(
      /html\[data-wallet="none"\] \.site-header \.pill\.header-hold::before \{\s*content: "Connect wallet";/,
    );
    expect(css).toMatch(/html\[data-wallet="none"\] \.site-header \.links \.header-hold \{\s*display: none;/);
  });

  it("the held button's text is not in ::after, which every header pill uses for its tap area", () => {
    expect(css).toMatch(/\.site-header \.pill::after \{\s*content: "";\s*position: absolute;/);
    expect(css).not.toMatch(/header-hold::after/);
  });

  it("no rule shows the held chip's icon where the real chip hides it (narrow phones)", () => {
    expect(css).not.toMatch(/\.header-hold \.header-cards-icon \{\s*display:/);
  });
});
