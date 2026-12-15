import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { MyPages } from "@/components/tokens/Creator";
import { newDataClient } from "@/lib/data/client";
import { pageListKey } from "@/lib/data/community";
import { withData } from "./helpers/dataRoot";

vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet: { address: "ben" } }) }));
it("shows the published link, edit for both and publish only for a draft", () => {
  const client = newDataClient();
  const show = () => {
    const html = renderToStaticMarkup(withData(<MyPages open={() => {}} />, client));
    expect(html.replace(/<[^>]+>/g, " ")).not.toMatch(/\bpages?\b/i);
    return html;
  };
  expect(show()).toContain("Load my tokens");
  client.setQueryData(pageListKey("ben"), { pages: [] });
  expect(show()).not.toMatch(/Load my tokens|Refresh saved pages|Sign to load/);
  expect(show()).toContain("Set up a token");
  expect(show()).toContain("No tokens set up with this wallet");
  client.setQueryData(pageListKey("ben"), {
    pages: [
      {
        id: "a",
        mint: "mint",
        title: "Old title",
        live: true,
        stats: { visits: 15, buyers: 7, packs: 12, volume: "25000000" },
      },
      { id: "b", mint: "frog", title: "Moonfrog", live: false },
    ],
  });
  const html = show();
  expect(html).toContain("Your tokens");
  expect(html).not.toContain("Old title");
  expect(html).toMatch(/15 visits.*7 buyers.*12 Packs.*\$25.*volume/);
  expect(html).toContain('href="/?token=mint"');
  expect(html).not.toContain('href="/?token=frog"');
  expect(html.match(/>Edit</g)).toHaveLength(2);
  expect(html.match(/>Publish</g)).toHaveLength(1);
  expect(html.match(/>Copy link</g)).toHaveLength(1);
  expect(html).not.toMatch(/Load my tokens|Refresh saved pages|Design page/);
  expect(html).toContain("kasor.app/?token=mint");
  expect(html.indexOf("Copy link")).toBeGreaterThan(html.indexOf("kasor.app"));
  expect(html.indexOf("Copy link")).toBeLessThan(html.indexOf("Edit"));
  client.setQueryData(pageListKey("ben"), { pages: [] }, { updatedAt: 1 });
  expect(show()).toContain("Load my tokens");
  client.clear();
});
