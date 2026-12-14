import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { MyPages } from "@/components/tokens/Creator";
import { newDataClient } from "@/lib/data/client";
import { pageListKey } from "@/lib/data/community";
import { withData } from "./helpers/dataRoot";

vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet: { address: "ben" } }) }));
it("shows the published link, edit for both and publish only for a draft", () => {
  const client = newDataClient();
  const show = () => renderToStaticMarkup(withData(<MyPages open={() => {}} />, client));
  client.setQueryData(pageListKey("ben"), { pages: [] });
  expect(show()).toContain("No pages in this wallet");
  client.setQueryData(pageListKey("ben"), {
    pages: [
      { id: "a", mint: "mint", title: "Bonk", live: true },
      { id: "b", mint: "frog", title: "Moonfrog", live: false },
    ],
  });
  const html = show();
  expect(html).toContain("Your pages");
  expect(html).toContain('href="/?token=mint"');
  expect(html).not.toContain('href="/?token=frog"');
  expect(html.match(/>Edit</g)).toHaveLength(2);
  expect(html.match(/>Publish</g)).toHaveLength(1);
  expect(html.match(/>Copy link</g)).toHaveLength(1);
  client.clear();
});
