// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { packageSourceModule } from "../scripts/checkoutPackageSource";
import { GET as packageRoute } from "../src/app/developers/checkout/package/[file]/route";
import { GET as markdownRoute } from "../src/app/developers/checkout.md/route";
import { GET as llmsRoute } from "../src/app/llms.txt/route";
import { DeveloperPage } from "../src/components/developers/DeveloperPage";
import {
  agentPrompt,
  checkoutGuideMarkdown,
  GUIDE,
  llmsTxt,
  pageCode,
  serverCode,
} from "../src/lib/developers/checkoutGuide";
import { SAMPLE_CARD } from "../src/lib/sampleCard";
import { feeOf, PACK_FEE_BPS } from "../src/server/checkout/fees";

vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SITE = "https://devnet.kasor.app";

describe("the developer page's Markdown, for people and coding agents", () => {
  const md = checkoutGuideMarkdown(SITE);

  it("opens with the page's title and lead, and says who it suits and who it does not, and the share: half of the Pack Fee in two halves, $0.25 on a $25 Pack whose Card is sold", () => {
    expect(md.startsWith(`# ${GUIDE.title}\n\n${GUIDE.lead}\n`)).toBe(true);
    expect(md).toContain("**Who it suits:** Apps that earn on what players do after they deposit");
    expect(md).toContain("**Who it does not:** Apps that sell a fixed-price item.");
    expect(md).toContain(
      "1% of the Pack price, in two halves. That's half of Kasor's Pack Fee on every Pack ripped through your button: half of it for the rip and half when its Card is sold, or $0.25 on a $25 Pack whose Card is sold.",
    );
  });

  it("names every call with the site's own address: open, the one page call, result, claim and the rips", () => {
    for (const piece of [
      `POST ${SITE}/api/checkout/sessions`,
      "openPackCheckout",
      "readCheckoutReturn()",
      "/api/checkout/sessions/<id>/result",
      "/api/checkout/sessions/<id>/claim",
      "/api/checkout/rips?app=<id>",
      `${SITE}/developers/checkout/package/index.ts`,
      `${SITE}/developers/checkout/package/protocol.ts`,
      `${SITE}/developers/checkout/demo`,
      `${SITE}/llms.txt`,
    ])
      expect(md, piece).toContain(piece);
  });

  it("states the share the fee record keeps: half the Pack Fee on a $25 Pack", () => {
    const { share } = feeOf(25_000_000n, PACK_FEE_BPS);
    expect(GUIDE.share).toMatch(new RegExp(`^${Number(share) / 250_000}% of the Pack price`));
    expect(md).toContain(GUIDE.share);
    expect(llmsTxt(SITE)).toContain(GUIDE.share);
    expect(GUIDE.share).toContain(`$${(Number(share) / 1e6).toFixed(2)} on a $25 Pack`);
  });

  it("credits CoinGecko where its prices are named", () => {
    expect(llmsTxt(SITE)).toContain("Powered by CoinGecko API");
    expect(md).toContain("Token prices and checks: Powered by CoinGecko API");
  });

  it("is served as Markdown naming the host it was read from, and llms.txt points to it", async () => {
    const from = (host: string) =>
      new Request(`http://${host}/developers/checkout.md`, { headers: { host } });
    const res = markdownRoute(from("devnet.kasor.app"));
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(await res.text()).toBe(md);
    expect(await markdownRoute(from("localhost:3182")).text()).toBe(
      checkoutGuideMarkdown("http://localhost:3182"),
    );
    expect(await llmsRoute(from("devnet.kasor.app")).text()).toBe(llmsTxt(SITE));
    expect(llmsTxt(SITE)).toContain(`[Pack checkout](${SITE}/developers/checkout.md)`);
    expect(llmsTxt(SITE)).toContain(`[Your communities](${SITE}/token-pack/pages)`);
  });
});

describe("how the window looks, documented as code", () => {
  const md = checkoutGuideMarkdown(SITE);

  it("lists every field of a look in checkout.md with what it takes and the window without it", () => {
    expect(md).toContain("| `colors` |");
    expect(md).toContain("| Any of the three, as `#rrggbb` | Your registration's colours |");
    expect(md).toContain(
      "| `packImage` | The Pack's main mark, with your app's name above it. | An image | Kasor's seal |",
    );
    expect(md).toContain(
      "| `cardBack` | The picture in the circle on the Card's back as it turns. | An image | A plain circle |",
    );
    expect(md).toContain('| `"show"`, `"hide"` | `"show"` |');
    expect(md).toContain('| `"rip"`, `"review"`, `"none"` | `"rip"` |');
    expect(md).toContain(
      "a still PNG, WebP or JPEG (`data:image/png;base64,...`) of at most 64 KiB and 1024 by 1024 pixels",
    );
    expect(md).toContain(
      "the Card's screen still shows its name, grade and sale price before the player can sell",
    );
    expect(md).toContain("`BAD_LOOK`");
  });

  it("says in llms.txt that the App's server sets the look in code", () => {
    expect(llmsTxt(SITE)).toContain("Your server sets how the window looks in code");
  });

  it("gives each field's default in llms.txt", () => {
    expect(llmsTxt(SITE)).toContain(
      'Each field it leaves out keeps its default: `colors`: Your registration\'s colours; `packImage`: Kasor\'s seal; `cardBack`: A plain circle; `ribbon`: `"show"`; `reveal`: `"rip"`.',
    );
  });

  it("shows the look in the server's code on the page, each field with the window without it, and no switches", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    act(() => createRoot(host).render(<DeveloperPage site={SITE} />));
    const code = serverCode(SITE);
    expect(code).toContain("packImage: LOGO, // the Pack's mark; else Kasor's seal");
    expect(code).toContain("cardBack: LOGO, // the Card's back; else a plain circle");
    expect(code).toContain('ribbon: "show", // or "hide"');
    expect(code).toContain('reveal: "rip", // or "review", or "none"');
    expect(code).toContain("// Any of accent, background, text; else as registered.");
    expect(host.querySelector("input[type=radio]")).toBeNull();
    expect(host.querySelector("ol.dev-steps > li:nth-child(3) .dev-note")?.textContent).toContain(
      "The session it opens sets how Kasor's window looks: look",
    );
    host.remove();
  });
});

describe("the package's source, served while it is not on npm", () => {
  it("is the package as it is now: rerun scripts/checkout-package-source.ts after changing it", () => {
    const held = readFileSync("src/lib/developers/packageSource.ts", "utf8");
    expect(held).toBe(packageSourceModule());
  });

  it("serves each file under the package's MIT license, and nothing else", async () => {
    const at = (file: string) =>
      packageRoute(new Request(`${SITE}/x`, { headers: { host: "devnet.kasor.app" } }), {
        params: Promise.resolve({ file }),
      });
    const index = await (await at("index.ts")).text();
    expect(index).toMatch(
      /^\/\* @kasor\/checkout, from https:\/\/devnet\.kasor\.app\/developers\/checkout\n\nMIT License/,
    );
    expect(index).toContain("export function openPackCheckout(");
    expect((await at("protocol.ts")).status).toBe(200);
    expect((await at("../../package.json")).status).toBe(404);
  });
});

describe("the developer page", () => {
  const render = () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    act(() => createRoot(host).render(<DeveloperPage site={SITE} />));
    return host;
  };

  it("leads with what a player does and the demo, then shows the checkout window itself", () => {
    const host = render();
    expect(host.querySelector("h1")?.textContent).toBe("Deposit with a Pack");
    expect(host.textContent).toContain(
      "A player opens a $25 Pack and pulls a graded Card. If they sell it for $31, they can deposit $31 in USDC in your app.",
    );
    expect(host.querySelector('a[href="/developers/checkout/demo"]')?.textContent).toBe(
      "Try the devnet demo",
    );
    const shown = host.querySelector("figure.dev-show");
    expect(shown?.getAttribute("aria-label")).toMatch(/checkout window/);
    expect(shown?.querySelector("[inert]")).not.toBeNull();
    expect(shown?.textContent).toContain("Sell and deposit $31");
    expect(shown?.querySelector("img")?.getAttribute("alt")).toBe(SAMPLE_CARD.name);
    host.remove();
  });

  it("gives the path as three steps, each with its own code and its own Copy", () => {
    const host = render();
    const steps = [...host.querySelectorAll("ol.dev-steps > li")];
    expect(steps.map((s) => s.querySelector("h2")?.textContent)).toEqual([
      "Paste one line into your coding agent",
      "Add the button",
      "Credit the sale on your server",
    ]);
    expect(steps.map((s) => s.querySelector("pre")?.textContent)).toEqual([
      agentPrompt(SITE),
      pageCode(SITE),
      serverCode(SITE),
    ]);
    expect(steps.map((s) => [...s.querySelectorAll("button")].map((b) => b.textContent))).toEqual([
      ["Copy"],
      ["Copy"],
      ["Copy", "Show all lines"],
    ]);
    const links = [...steps[0].querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toEqual(["/developers/checkout.md", "/llms.txt"]);
    host.remove();
  });

  it("opens step 3 folded at the credit route, and Show all lines shows the rest", () => {
    const host = render();
    const step = host.querySelectorAll("ol.dev-steps > li")[2];
    const shown = () =>
      [...step.querySelectorAll(".dev-line")]
        .filter((l) => !(l as HTMLElement).hidden)
        .map((l) => l.textContent?.trimEnd())
        .join("\n");
    const fromCredit = serverCode(SITE).slice(serverCode(SITE).indexOf("// POST /api/kasor-credit"));
    expect(shown()).toBe(fromCredit);
    const more = [...step.querySelectorAll("button")].find((b) => b.textContent === "Show all lines");
    act(() => more?.click());
    expect(shown()).toBe(serverCode(SITE));
    expect(more?.getAttribute("aria-expanded")).toBe("true");
    host.remove();
  });

  it("keeps who it suits, who it does not, and the share with its worked number", () => {
    const host = render();
    const fit = host.querySelector(".dev-fit");
    const { share } = feeOf(25_000_000n, PACK_FEE_BPS);
    expect([...(fit?.querySelectorAll("h2") ?? [])].map((h) => h.textContent)).toEqual([
      "Who it suits",
      "Who it does not",
      "Your share",
    ]);
    expect(fit?.textContent).toContain(GUIDE.suits);
    expect(fit?.textContent).toContain(GUIDE.notSuits);
    expect(fit?.querySelector(".dev-share-amount")?.textContent).toBe(`${Number(share) / 250_000}%`);
    expect([...(fit?.querySelectorAll("p") ?? [])].map((p) => p.textContent).join(" ")).toContain(
      GUIDE.share,
    );
    expect(fit?.textContent).toContain("on a $25 Pack");
    expect(host.textContent).toContain(`${SITE}/tokens/MINT`);
    expect(host.querySelector(".dev-credit a")?.textContent).toBe("Data powered by");
    expect(host.querySelector('.dev-credit img[alt="CoinGecko API"]')).not.toBeNull();
    expect([...host.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Copy page");
    expect(host.querySelectorAll(".dev-hero-words :is(a,button)")).toHaveLength(1);
    expect(host.textContent).not.toContain(GUIDE.devnet);
    host.remove();
  });
});

it("explains held checkout retries in both partner guides", () => {
  for (const doc of [checkoutGuideMarkdown(SITE), llmsTxt(SITE)]) {
    expect(doc).toContain("ORIGIN_HELD");
    expect(doc).toContain("Retry-After");
    expect(doc).toContain("ORIGIN_UNREACHABLE");
  }
});

it("warns against crediting an unresolved swap and checks before using the sale", () => {
  expect(checkoutGuideMarkdown(SITE)).toContain("Do not credit a receipt with `swapUnverified: true`");
  expect(serverCode(SITE)).toMatch(/if \(body\.receipt\.swapUnverified\)\s*return \{ credited: "0"[^}]*\}/);
  expect(serverCode(SITE)).not.toContain("are in wallet");
});
