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
import { agentPrompt, checkoutGuideMarkdown, GUIDE, llmsTxt } from "../src/lib/developers/checkoutGuide";
import { feeOf, PACK_FEE_BPS } from "../src/server/checkout/fees";

vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SITE = "https://devnet.kasor.app";

describe("the developer page's Markdown, for people and coding agents", () => {
  const md = checkoutGuideMarkdown(SITE);

  it("says who it suits and who it does not, and the share: half of the Pack Fee, $0.25 on a $25 pack", () => {
    expect(md).toContain("**Who it suits:** Apps that earn on what players do after they deposit");
    expect(md).toContain("**Who it does not:** Apps that sell a fixed-price item.");
    expect(md).toContain(
      "Half of Kasor's Pack Fee on every pack ripped through your button: $0.25 on a $25 pack.",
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

  it("states the share the fee record keeps: half the Pack Fee on a $25 pack", () => {
    const { share } = feeOf(25_000_000n, PACK_FEE_BPS);
    expect(GUIDE.share).toContain(`$${(Number(share) / 1e6).toFixed(2)} on a $25 pack`);
  });

  it("credits CoinGecko where its prices are named", () => {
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
  it("offers the demo, Copy page and the one line for a coding agent", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    act(() => createRoot(host).render(<DeveloperPage site={SITE} />));
    const text = host.textContent ?? "";
    expect(text).toContain("Pack checkout");
    expect(text).toContain("Build it with your agent");
    expect(text).toContain(agentPrompt(SITE));
    expect(agentPrompt(SITE)).toBe(
      "Add Kasor's pack checkout to this app: fetch and follow https://devnet.kasor.app/developers/checkout.md",
    );
    const links = [...host.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toEqual(
      expect.arrayContaining(["/developers/checkout/demo", "/developers/checkout.md", "/llms.txt"]),
    );
    expect([...host.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Copy page", "Copy"]);
    expect(text).toContain("Powered by CoinGecko API");
    host.remove();
  });
});
