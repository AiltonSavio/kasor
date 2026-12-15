// @vitest-environment happy-dom
import { act, StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { MyPages } from "@/components/tokens/Creator";
import { NETWORK } from "@/lib/config";
import { pageListKey } from "@/lib/data/community";
import { createRoot } from "./helpers/dataRoot";

const wallet = vi.hoisted(() => ({ address: "ben", signMessage: vi.fn() }));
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

it("opens without a load control, paints public figures before signing and keeps signed drafts through a return", async () => {
  const published = {
    id: "a",
    live: true,
    mint: "Bonk",
    stats: { visits: 27, buyers: 3, packs: 4, volume: "100000000" },
  };
  const draft = { id: "b", live: false, mint: "Frog" };
  const pending = Promise.withResolvers<Uint8Array>();
  wallet.signMessage.mockReturnValueOnce(pending.promise).mockResolvedValue(new Uint8Array(64));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes("?publishedBy=ben")) return Response.json({ pages: [published] });
      const ask = JSON.parse(String(init.body));
      expect(JSON.parse(ask.payload)).toEqual({ action: "list", includeDrafts: true });
      if (ask.signature) return Response.json({ pages: [published, draft] });
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ask.payload));
      return Response.json({
        message: [
          "Kasor Token Pack v2",
          location.origin,
          NETWORK,
          "ben",
          "list",
          "new",
          Buffer.from(hash).toString("hex"),
          "-",
          "nonce",
          "expiry",
        ].join("\n"),
      });
    }),
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = () =>
    act(async () =>
      root.render(
        <StrictMode>
          <MyPages open={() => {}} />
        </StrictMode>,
      ),
    );
  const wait = async (text: string) => {
    await vi.waitFor(async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(host.textContent).toContain(text);
    });
  };
  try {
    await render();
    expect(
      [...host.querySelectorAll("button")].some((b) => /load|show my|refresh/i.test(b.textContent ?? "")),
    ).toBe(false);
    await wait("Published");
    expect(host.textContent).toContain("Visits27");
    expect(host.querySelector(".draft-skeleton")).toBeTruthy();
    await vi.waitFor(() => expect(wallet.signMessage).toHaveBeenCalledTimes(1));
    await act(async () => pending.reject(Error("cancelled")));
    await wait("Sign in your wallet to see drafts.");
    expect(host.textContent).toContain("Bonk");
    expect(host.querySelector(".draft-skeleton,button.primary")).toBeNull();
    const retry = host.querySelector<HTMLButtonElement>(".draft-signin button");
    expect(retry?.textContent).toBe("Try again");
    await act(async () => retry?.click());
    await wait("Not published yet");
    expect(wallet.signMessage).toHaveBeenCalledTimes(2);
    await act(async () => root.render(null));
    const key = pageListKey(wallet.address);
    const data = root.client.getQueryData(key);
    root.client.setQueryData(key, data, { updatedAt: 1 });
    await root.client.invalidateQueries();
    await render();
    expect(host.textContent).toContain("Frog");
    expect(wallet.signMessage).toHaveBeenCalledTimes(2);
    expect(root.client.getQueryCache().find({ queryKey: key })?.gcTime).toBe(Infinity);
  } finally {
    await act(async () => root.unmount());
  }
});
