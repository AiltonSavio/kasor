// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { CardsScreen } from "@/components/CardsScreen";
import { buybacksRead, loansRead, ownedCardsRead } from "@/lib/data/cards";
import { tokenCheckoutsOfRead } from "@/lib/data/checkout";
import { newDataClient } from "@/lib/data/client";
import { purchasesRead } from "@/lib/data/purchases";
import { fixtureStandsFor } from "@/lib/devScreens";
import { recordSold } from "@/lib/history";
import { CARDS, HOME } from "@/lib/routes";
import { SOLD_FOX } from "./fixtures/yours-token";
import { withData } from "./helpers/dataRoot";

const wallet = "CarlaWallet1111111111111111111111111111111";
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet: { address: wallet } }) }));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => <header /> }));
afterEach(() => localStorage.clear());

function screen(pending?: "purchase" | "checkout" | "loading" | "held" | "loan") {
  const client = newDataClient();
  const card = "HeronCard111111111111111111111111111111111";
  client.setQueryData(
    [...loansRead(wallet).queryKey],
    pending === "loan"
      ? [
          {
            card,
            player: wallet,
            state: "drawn",
            loanNumber: 1n,
            floor: 12000000n,
            principal: 5000000n,
            fee: 50000n,
            deadline: 2000000000n,
          },
        ]
      : [],
  );
  client.setQueryData(
    [...ownedCardsRead(wallet).queryKey],
    pending === "held" ? [{ address: card, name: "Moss Heron" }] : [],
  );
  client.setQueryData(buybacksRead([card]).queryKey, new Map());
  client.setQueryData([...purchasesRead(wallet).queryKey], {
    purchases: pending === "purchase" ? [{ payment: "paid" }] : [],
  });
  if (pending !== "loading")
    client.setQueryData(
      [...tokenCheckoutsOfRead(wallet).queryKey],
      pending === "checkout"
        ? [{ id: "s", state: "paid", destination: "Punch", pack: { code: "pokemon_25" } }]
        : [],
    );
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(withData(<CardsScreen />, client));
  client.clear();
  return host;
}

it.each([false, true])("offers one Pack action above any Sold history (sold %s)", (sold) => {
  if (sold) recordSold(localStorage, wallet, SOLD_FOX);
  const host = screen();
  const empty = host.querySelector(".filter-empty");
  expect(empty?.querySelector("h2")?.textContent).toBe("No Cards yet.");
  expect(empty?.querySelector(".pack-face img")).toBeTruthy();
  expect(empty?.querySelectorAll("a,button")).toHaveLength(1);
  expect(empty?.querySelector("a.primary")?.getAttribute("href")).toBe(HOME);
  expect(empty?.querySelector("a.primary")?.textContent).toBe("Open a Pack");
  expect(host.querySelectorAll(".yours-history")).toHaveLength(sold ? 1 : 0);
  if (sold)
    expect(host.querySelector(".filter-empty ~ .yours-history")?.textContent).toContain("Sold history");
});
it.each(["purchase", "checkout", "loading"] as const)("holds the invitation back for %s", (pending) => {
  recordSold(localStorage, wallet, SOLD_FOX);
  const host = screen(pending);
  expect(host.textContent).not.toContain("No Cards yet.");
  expect(host.textContent).toContain("Sold history");
  if (pending === "checkout") expect(host.textContent).toContain("Your Pack is paid for and opening.");
});
it.each(["held", "loan"] as const)("keeps the collection for a Card (%s)", (state) => {
  const host = screen(state);
  expect(host.querySelector(".filter-empty")).toBeNull();
  expect(host.querySelector('a[href^="/cards/HeronCard"]')).toBeTruthy();
});

it("covers both connected empty fixtures at both sizes", () => {
  const config = JSON.parse(readFileSync("ui-baseline.json", "utf8"));
  expect(config.viewports).toEqual(expect.arrayContaining(["390x844", "360x640"]));
  for (const name of ["owned-empty", "owned-empty-sold"]) {
    const path = `/dev/screens/${name}`;
    expect(config.screens).toContainEqual(expect.objectContaining({ name, path }));
    expect(fixtureStandsFor(path)).toBe(CARDS);
  }
});
