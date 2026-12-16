// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { MyPages } from "@/components/tokens/Creator";
import { createRoot } from "./helpers/dataRoot";

const wallet = vi.hoisted(() => ({
  address: "ben",
  signMessage: vi.fn(() => new Promise<Uint8Array>(() => {})),
}));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet }) }));
vi.mock("@/lib/data/appearance", () => ({
  appearanceRead: (mint: string) => ({
    queryKey: ["name", mint],
    enabled: false,
    initialData: { name: mint },
  }),
}));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
afterEach(() => {
  vi.unstubAllGlobals();
});

// Ben's FROG page brought three $25 rips: $0.125 each, $0.375 in all. Kasor paid him $0.125 so far.
it("tells the owner what Kasor still owes them and what it has paid, to the share's last digit", async () => {
  const published = {
    id: "a",
    live: true,
    mint: "Frog",
    stats: { visits: 40, buyers: 3, packs: 3, volume: "75000000", earned: "375000" },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.includes("?publishedBy=ben")
        ? Response.json({ pages: [published], paid: "125000", owed: "250000" })
        : Response.json({ error: "no" }, { status: 500 }),
    ),
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<MyPages open={() => {}} />));
  try {
    await vi.waitFor(async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(host.textContent).toContain("Kasor owes you $0.25. It has paid you $0.125 so far.");
    });
    expect(host.textContent).toContain("Earned$0.375");
  } finally {
    await act(async () => root.unmount());
  }
});
