// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OwnedScreen } from "../src/components/OwnedScreen";
import { PLAIN } from "../src/lib/attestMessages";
import { capabilitiesRead, parseCapabilities } from "../src/lib/data/capabilities";
import { cardLendingRead, useCardOffer } from "../src/lib/data/cardLending";
import { LENDING_OFF } from "../src/lib/lendingOn";
import { createRoot, type Root } from "./helpers/dataRoot";

const card = "So11111111111111111111111111111111111111112";
const player = "11111111111111111111111111111111";
const reveal = {
  packType: "pokemon_25",
  buyback: 51000000n,
  buybackEndsAt: undefined,
  card: { address: card, name: "Otter", imageUrl: "", insuredValue: 35, rarity: "Epic" },
};
const verdict = cardLendingRead(card, player);
const caps = capabilitiesRead();
let root: Root;
let host: HTMLDivElement;
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith(label));
function Screen({ trade }: { trade: boolean }) {
  const { offer } = useCardOffer(card, player, true, trade);
  if (trade && offer.ok) return <p>Open ticket</p>;
  return (
    <OwnedScreen
      reveal={reveal}
      justRipped
      canAct
      lending={offer.ok ? { borrow: true, ripAgain: true } : LENDING_OFF}
      onBorrow={() => {}}
      onSell={() => {}}
      onKeep={() => {}}
      liveRefusal={offer.ok ? undefined : offer.message}
    />
  );
}
const show = async (trade = false) => act(async () => root.render(<Screen trade={trade} />));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.client.setQueryData(caps.queryKey, parseCapabilities({ borrowing: true, pnft: true }));
  vi.stubGlobal("fetch", async () => Response.json({ facts: [] }));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
it("a fresh rip waits for the verdict and a pNFT refusal keeps Sell and Keep", async () => {
  let resolve!: (response: Response) => void;
  const pending = new Promise<Response>((r) => {
    resolve = r;
  });
  vi.stubGlobal("fetch", async (url: string) =>
    url === "/api/attest/card" ? pending : Response.json({ facts: [] }),
  );
  await show();
  expect(button("Borrow")).toBeUndefined();
  await act(async () => {
    resolve(Response.json({ ok: false, reason: "pnft-not-enabled" }));
    await pending;
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(button("Borrow")).toBeUndefined();
  expect(host.textContent).toContain(PLAIN["pnft-not-enabled"]);
  expect(button("Sell")?.disabled).toBe(false);
  expect(button("Keep")?.disabled).toBe(false);
});
it("an open ticket keeps its answer until closed, then sees the live pNFT switch", async () => {
  root.client.setQueryData(verdict.queryKey, () => ({ ok: true, standard: "pnft" }) as const);
  await show();
  expect(button("Borrow")).toBeDefined();
  await show(true);
  await act(async () => {
    root.client.setQueryData(caps.queryKey, parseCapabilities({ borrowing: true, pnft: false }));
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(host.textContent).toContain("Open ticket");
  await show();
  expect(button("Borrow")).toBeUndefined();
  expect(host.textContent).toContain(PLAIN["pnft-not-enabled"]);
});
it("a failed refresh cannot offer the cached yes", async () => {
  root.client.setQueryData(verdict.queryKey, () => ({ ok: true, standard: "core" }) as const);
  await show();
  expect(button("Borrow")).toBeDefined();
  await act(async () => {
    await root.client.refetchQueries({ queryKey: verdict.queryKey });
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(button("Borrow")).toBeUndefined();
});

it.each(["verdict", "capabilities"])(
  "keeps Borrow and the limit tile during a %s refresh until a no arrives",
  async (subject) => {
    root.client.setQueryData(verdict.queryKey, () => ({ ok: true, standard: "pnft" }) as const);
    await show();
    const borrow = button("Borrow");
    const tile = [...host.querySelectorAll("dt")].find((d) => d.textContent?.includes("Borrow up to"));
    expect(borrow).toBeDefined();
    expect(tile).toBeDefined();
    const key = subject === "verdict" ? verdict.queryKey : caps.queryKey;
    for (const yes of [true, false]) {
      let finish!: (r: Response) => void;
      const pending = new Promise<Response>((resolve) => {
        finish = resolve;
      });
      vi.stubGlobal("fetch", () => pending);
      let refresh!: Promise<void>;
      await act(async () => {
        refresh = root.client.refetchQueries({ queryKey: key });
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(root.client.isFetching({ queryKey: key })).toBe(1);
      expect(button("Borrow")).toBe(borrow);
      expect(host.contains(tile ?? null)).toBe(true);
      await act(async () => {
        finish(
          Response.json(
            subject === "capabilities"
              ? { borrowing: true, pnft: yes }
              : yes
                ? { ok: true, standard: "pnft" }
                : { ok: false, reason: "card-not-held" },
          ),
        );
        await refresh;
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(button("Borrow")).toBe(yes ? borrow : undefined);
      expect(host.contains(tile ?? null)).toBe(yes);
    }
  },
);
it("shows the configuration refusal when the Card route cannot load its signer", async () => {
  vi.stubGlobal("fetch", async (url: string) =>
    url === "/api/attest/card"
      ? Response.json({ ok: false, kind: "unavailable", reason: "attestor-not-configured" }, { status: 503 })
      : Response.json({ facts: [] }),
  );
  await show();
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(button("Borrow")).toBeUndefined();
  expect(host.textContent).toContain(PLAIN["attestor-not-configured"]);
});
