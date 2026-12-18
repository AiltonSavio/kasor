import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { metadata } from "@/app/token-pack/pages/layout";
import { MyPages } from "@/components/tokens/Creator";
import { newDataClient } from "@/lib/data/client";
import { pageListKey } from "@/lib/data/community";
import { withData } from "./helpers/dataRoot";

vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet: { address: "ben" } }) }));
it("names the owner screen and its action in page metadata", () => {
  expect(metadata.title).toBe("Your communities · Kasor");
  expect(metadata.description).toContain("Set up a token community");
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
  expect(show()).toContain("draft-skeleton");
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
