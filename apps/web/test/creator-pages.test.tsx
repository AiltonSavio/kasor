import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { metadata } from "@/app/token-pack/pages/layout";
import { MyPages } from "@/components/tokens/Creator";
import { newDataClient } from "@/lib/data/client";
import { pageListKey, publishedListKey } from "@/lib/data/community";
import { unpayableWords } from "@/lib/tokenPack/unpayable";
import { withData } from "./helpers/dataRoot";

vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet: { address: "ben" } }) }));
it("names the owner screen and its action in page metadata", () => {
  expect(metadata.title).toBe("Your communities | Kasor");
  expect(metadata.description).toContain("Set up a token community");
});

it("says since when holders can't pay with the token, the cheapest Pack's price and why", () => {
  const since = Date.UTC(2026, 11, 18, 19, 7);
  expect(unpayableWords("Bonk", { since, price: 25, reason: "No swap route to USDC now." }, "UTC")).toBe(
    "Holders can't pay for the $25 Pack with Bonk since Dec 18, 19:07. No swap route to USDC now. More USDC liquidity for it brings it back.",
  );
  expect(unpayableWords("BRS", { since, price: 12.5, reason: "Why." }, "America/Sao_Paulo")).toMatch(
    /^Holders can't pay for the \$12\.50 Pack with BRS since Dec 18, 16:07\./,
  );
});

it("badges the Pack of a published token that cannot pay, greys it, and keeps why behind the badge's info", () => {
  const client = newDataClient();
  const live = (unpayable?: object) => ({
    id: "a",
    mint: "mint",
    title: "Old title",
    live: true,
    stats: { visits: 15, buyers: 7, packs: 12, volume: "25000000", earned: "250000" },
    ...(unpayable && { unpayable }),
  });
  const show = () => renderToStaticMarkup(withData(<MyPages open={() => {}} />, client));
  client.setQueryData(publishedListKey("ben"), { pages: [live()] });
  expect(show()).not.toContain("can&#x27;t pay");
  expect(show()).not.toContain("data-unpayable");
  const unpayable = { since: Date.UTC(2026, 11, 18, 19, 7), price: 25, reason: "No swap route to USDC now." };
  client.setQueryData(publishedListKey("ben"), { pages: [live(unpayable)] });
  const html = show();
  expect(html).toMatch(/<li class="lit token-card" data-live="true" data-unpayable="true">/);
  expect(html).toMatch(
    /class="unpayable-badge">.*Can&#x27;t pay with mint…mint<.*aria-label="More about why holders can&#x27;t pay with mint…mint".*Holders can&#x27;t pay for the \$25 Pack with mint…mint since Dec 18, \d\d:\d\d\. No swap route to USDC now\./,
  );
  expect(html.indexOf("unpayable-badge")).toBeLessThan(html.indexOf("page-actions"));
  client.setQueryData(pageListKey("ben"), { pages: [{ ...live(), stats: undefined }] });
  expect(show()).toContain("Can&#x27;t pay with mint…mint");
});

it("shows the published link, edit for both and publish only for a draft", () => {
  const client = newDataClient();
  const show = () => {
    const html = renderToStaticMarkup(withData(<MyPages open={() => {}} />, client));
    expect(html.replace(/<[^>]+>/g, " ")).not.toMatch(/\bpages?\b/i);
    return html;
  };
  expect(show().match(/<button[^>]*>([^<]*)</g)).toEqual([
    expect.stringMatching(/role="tab"[^>]*>Published<$/),
    expect.stringMatching(/role="tab"[^>]*>Drafts<$/),
  ]);
  expect(show()).toContain("sk-card");
  client.setQueryData(pageListKey("ben"), { pages: [] });
  expect(show()).not.toMatch(/Load my tokens|Refresh saved pages|Sign to load/);
  expect(show()).toContain("Set up a token community");
  expect(show()).toContain("<h2>You haven&#x27;t set up a token community yet</h2>");
  expect(show()).toMatch(/class="tokens-empty".*class="[^"]*primary[^"]*".*Set up a token community/);
  expect(show().match(/Set up a token community/g)).toHaveLength(1);
  client.setQueryData(pageListKey("ben"), {
    pages: [
      {
        id: "a",
        mint: "mint",
        title: "Old title",
        live: true,
        stats: { visits: 15, buyers: 7, packs: 12, volume: "25000000", earned: "250000" },
      },
      { id: "b", mint: "frog", title: "Moonfrog", live: false },
    ],
  });
  const html = show();
  expect(html).toContain("Your communities");
  expect(html).not.toContain("Old title");
  expect(html).toMatch(/Visits.*15<.*Buyers.*7<.*Packs sold.*12<.*Volume.*\$25.00<.*Earned.*\$0.25</);
  expect(html.match(/class="page-stats"/g)).toHaveLength(1);
  expect(html).not.toContain("Not published yet");
  expect(html).toContain("Set up a token community");
  expect(html.indexOf("Set up a token community")).toBeLessThan(html.indexOf("Published"));
  expect(html).toContain('href="/tokens/mint"');
  expect(html).not.toContain('href="/tokens/frog"');
  expect(html.match(/>Edit</g)).toHaveLength(1);
  expect(html.match(/>Publish</g)).toBeNull();
  expect(html.match(/>Copy link</g)).toHaveLength(1);
  const drafts = renderToStaticMarkup(withData(<MyPages startOn="drafts" open={() => {}} />, client));
  expect(drafts).toContain("Not published yet");
  expect(drafts).not.toContain('class="page-stats"');
  expect(drafts.match(/>Edit</g)).toHaveLength(1);
  expect(drafts.match(/>Publish</g)).toHaveLength(1);
  expect(drafts).not.toContain(">Copy link<");
  expect(html).not.toMatch(/Load my tokens|Refresh saved pages|Design page/);
  expect(html).toContain("kasor.app/tokens/mint");
  expect(html.indexOf("Copy link")).toBeGreaterThan(html.indexOf("kasor.app"));
  expect(html.indexOf("Copy link")).toBeLessThan(html.indexOf("Edit"));
  client.setQueryData(pageListKey("ben"), { pages: [] }, { updatedAt: 1 });
  expect(show()).toContain("tokens-empty");
  expect(show()).not.toMatch(/<button(?![^>]*role="tab")/);
  client.clear();
});
