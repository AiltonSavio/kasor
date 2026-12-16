// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { fixtureStandsFor } from "@/app/dev/devScreens";
import { CardsScreen } from "@/components/CardsScreen";
import { buybacksRead, loansRead, ownedCardsRead, salesRead } from "@/lib/data/cards";
import { cardOriginsRead, tokenCheckoutsOfRead } from "@/lib/data/checkout";
import { newDataClient } from "@/lib/data/client";
import { purchasesRead } from "@/lib/data/purchases";
import { tokenTickerRead } from "@/lib/data/tokenTicker";
import { recordSold } from "@/lib/history";
import { CARDS, HOME, tokenPath } from "@/lib/routes";
import { PUNCH, SOLD_FOX } from "./fixtures/yours-token";
import { withData } from "./helpers/dataRoot";

const wallet = "CarlaWallet1111111111111111111111111111111";
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet: { address: wallet } }) }));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => <header /> }));
afterEach(() => localStorage.clear());

function screen(
  pending?: "purchase" | "checkout" | "loading" | "held" | "loan" | "reading",
  seed?: (client: ReturnType<typeof newDataClient>) => void,
) {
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
  if (pending !== "reading") {
    client.setQueryData([...salesRead(wallet).queryKey], []);
    client.setQueryData([...cardOriginsRead(wallet).queryKey], []);
  }
  seed?.(client);
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(withData(<CardsScreen />, client));
  client.clear();
  return host;
}

it.each([false, true])("stands the clear slab over one Pack action (sold %s)", (sold) => {
  if (sold) recordSold(localStorage, wallet, SOLD_FOX);
  const host = screen();
  const empty = host.querySelector(".vault-empty");
  expect(empty?.querySelector(".vault-empty-stage")).toBeTruthy();
  expect(empty?.querySelector("h2")?.textContent).toBe(
    sold ? "No Cards in the vault" : "Your first Card goes here",
  );
  expect(empty?.querySelectorAll("a,button")).toHaveLength(1);
  expect(empty?.querySelector("a.primary")?.getAttribute("href")).toBe(HOME);
  expect(empty?.querySelector("a.primary")?.textContent).toBe("Open a Pack");
  const chip = host.querySelector(".cards-head h1 ~ button[aria-haspopup=dialog]");
  expect(chip?.textContent ?? "").toBe(sold ? "Sold history (1)" : "");
  expect(host.querySelector('dialog[aria-label="Sold history"]')?.textContent ?? "").toContain(
    sold ? SOLD_FOX.name : "",
  );
  expect(host.querySelectorAll("dialog")).toHaveLength(sold ? 1 : 0);
});
it("holds its words until her sales and her last token are read", () => {
  const host = screen("reading");
  expect(host.querySelector(".vault-empty")).toBeNull();
  expect(host.textContent).not.toContain("first Card");
});
it("leads back to the token she last ripped without naming it", () => {
  const host = screen(undefined, (client) => {
    client.setQueryData(
      [...cardOriginsRead(wallet).queryKey],
      [{ card: SOLD_FOX.card, session: "s", token: PUNCH, page: null }],
    );
    client.setQueryData([...tokenTickerRead(PUNCH).queryKey], {
      mint: PUNCH,
      name: "Punch",
      symbol: "PUNCH",
    });
  });
  const action = host.querySelector(".vault-empty a.primary");
  expect(action?.getAttribute("href")).toBe(tokenPath(PUNCH));
  expect(action?.querySelector(".token-mark")).toBeNull();
  expect(action?.textContent).toBe("Open a Pack");
});
it.each(["purchase", "checkout", "loading"] as const)("holds the invitation back for %s", (pending) => {
  recordSold(localStorage, wallet, SOLD_FOX);
  const host = screen(pending);
  expect(host.querySelector(".vault-empty")).toBeNull();
  expect(host.querySelector(".cards-head > button")).toBeNull();
  expect(host.textContent).toContain("Sold history");
  if (pending === "checkout") expect(host.textContent).toContain("Your Pack is paid for and opening.");
});
it("keeps the Sold history sheet mounted when a Card arrives, so an open one is not taken away", () => {
  recordSold(localStorage, wallet, SOLD_FOX);
  const host = screen("held");
  expect(host.querySelector(".cards-head > button")).toBeNull();
  expect(host.querySelector('dialog[aria-label="Sold history"]')).toBeTruthy();
});
it.each(["held", "loan"] as const)("keeps the collection for a Card (%s)", (state) => {
  const host = screen(state);
  expect(host.querySelector(".vault-empty")).toBeNull();
  expect(host.querySelector(".cards-head > button")).toBeNull();
  expect(host.querySelector('a[href^="/cards/HeronCard"]')).toBeTruthy();
});

it("covers the connected empty fixtures at both sizes", () => {
  const config = JSON.parse(readFileSync("ui-baseline.json", "utf8"));
  expect(config.viewports).toEqual(expect.arrayContaining(["390x844", "360x640"]));
  for (const name of ["owned-empty", "owned-empty-sold"]) {
    const path = `/dev/screens/${name}`;
    expect(config.screens).toContainEqual(expect.objectContaining({ name, path }));
    expect(fixtureStandsFor(path)).toBe(CARDS);
  }
});
