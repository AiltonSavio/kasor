// @vitest-environment happy-dom
import { act, StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MyPages } from "@/components/tokens/Creator";
import { NETWORK } from "@/lib/config";
import { pageListKey, type SavedPage } from "@/lib/data/community";
import type { Owned } from "@/lib/tokenPack/community";
import { createRoot } from "./helpers/dataRoot";
import { readFrom } from "./helpers/toasts";

const wallet = vi.hoisted(() => ({ address: "ben", signMessage: vi.fn() }));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet }) }));
vi.mock("@/lib/data/appearance", () => ({
  appearanceRead: (mint: string) => ({
    queryKey: ["name", mint],
    enabled: false,
    initialData: { name: mint },
  }),
}));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  wallet.signMessage.mockReset().mockImplementation(() => {
    throw new Error("The wallet was asked to sign.");
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

const owned = (id: string, mint: string, live: boolean) =>
  ({ id, revision: 1, live, draft: { mint, title: "", packs: [] } }) as unknown as Owned;
const bonk: SavedPage = {
  id: "a",
  title: "",
  live: true,
  mint: "Bonk",
  stats: { visits: 27, buyers: 3, packs: 4, volume: "100000000", earned: "375000" },
};
const frog: SavedPage = { id: "b", title: "", live: false, mint: "Frog", owned: owned("b", "Frog", false) };

/** What the server answers, with no signature, when asked whether Ben may edit a mint. */
let access: { verified: boolean; design?: Owned; refusal?: { reason: string; words: string } };
beforeEach(() => {
  access = { verified: true };
});
const live: SavedPage = { ...bonk, published: owned("a", "Bonk", true) };

/** Ben's pages on a server that hands drafts only to a signature; `asked` is every signed action it was sent. */
function serve(published: SavedPage[], drafts: SavedPage[] = [], money?: { paid: string; owed: string }) {
  const asked: { action: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("?publishedBy=ben")) return Response.json({ pages: published, ...money });
      if (url.includes("?wallet=ben")) return Response.json(access);
      const ask = JSON.parse(String(init?.body));
      const input = JSON.parse(ask.payload);
      if (ask.signature) {
        asked.push(input);
        return Response.json({
          pages: [...published.map((p) => ({ ...p, owned: owned(p.id, p.mint, true) })), ...drafts],
        });
      }
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ask.payload));
      return Response.json({
        message: [
          "Kasor Token Pack v2",
          location.origin,
          NETWORK,
          "ben",
          input.action,
          "new",
          Buffer.from(hash).toString("hex"),
          "-",
          "nonce",
          "expiry",
        ].join("\n"),
      });
    }),
  );
  return asked;
}

function screen(open: (page: Owned, access: unknown) => void = () => {}) {
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = () =>
    act(async () =>
      root.render(
        <StrictMode>
          <MyPages open={open} />
        </StrictMode>,
      ),
    );
  const wait = async (text: string) => {
    await vi.waitFor(async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(readFrom(host)).toContain(text);
    });
  };
  const button = (words: string) =>
    [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === words);
  return { host, root, render, wait, button };
}

it("opens for a wallet with no pages without asking it to sign", async () => {
  const asked = serve([]);
  const { host, root, render, wait } = screen();
  try {
    await render();
    await wait("You haven't published a token community yet");
    expect(host.querySelector(".tokens-empty a.primary")?.textContent).toBe("Set up a token community");
    expect(
      [...host.querySelectorAll("[role=tab]")].map((t) => [t.textContent, t.getAttribute("aria-selected")]),
    ).toEqual([
      ["Published", "true"],
      ["Drafts", "false"],
    ]);
    expect(host.textContent).not.toMatch(/private|wallet signs/);
    expect(host.querySelector(".sk-card")).toBeNull();
    expect(wallet.signMessage).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
  }
});

it("shows published pages with their figures, paid and owed without a signature", async () => {
  const asked = serve([bonk], [frog], { paid: "125000", owed: "250000" });
  const { host, root, render, wait, button } = screen();
  try {
    await render();
    await wait("Published");
    expect(host.textContent).toContain("Visits27");
    expect(host.textContent).toContain("Earned$0.375");
    expect(host.textContent).toContain("Kasor owes you $0.25. It has paid you $0.125 so far.");
    expect(host.textContent).not.toContain("Frog");
    expect(button("Drafts")?.getAttribute("aria-selected")).toBe("false");
    expect(wallet.signMessage).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
  } finally {
    await act(async () => root.unmount());
  }
});

it("says it waits on the wallet while the Drafts tab is asking it", async () => {
  serve([bonk], [frog]);
  let answer: (signature: Uint8Array) => void = () => {};
  wallet.signMessage.mockReset().mockReturnValue(new Promise<Uint8Array>((resolve) => (answer = resolve)));
  const { host, root, render, wait, button } = screen();
  try {
    await render();
    await wait("Published");
    await act(async () => button("Drafts")?.click());
    await wait("Approve the request in your wallet to see your drafts.");
    await act(async () => answer(new Uint8Array(64)));
    await wait("Not published yet");
    expect(host.textContent).not.toContain("Approve the request in your wallet");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("signs once when the Drafts tab is chosen, stays usable after a refusal and keeps the drafts through a return", async () => {
  const asked = serve([bonk], [frog]);
  wallet.signMessage
    .mockReset()
    .mockRejectedValueOnce(Error("cancelled"))
    .mockResolvedValue(new Uint8Array(64));
  const { host, root, render, wait, button } = screen();
  try {
    await render();
    await wait("Published");
    await act(async () => button("Drafts")?.click());
    await wait("Couldn't show your drafts.");
    expect(wallet.signMessage).toHaveBeenCalledTimes(1);
    expect(button("Drafts")?.getAttribute("aria-selected")).toBe("true");
    expect(host.querySelector('a[href="/token-pack/preview"]')).toBeTruthy();
    await act(async () => button("Published")?.click());
    expect(host.textContent).toContain("Visits27");
    expect(host.textContent).not.toContain("Couldn't show your drafts.");
    expect(wallet.signMessage).toHaveBeenCalledTimes(1);
    await act(async () => button("Drafts")?.click());
    await wait("Not published yet");
    expect(wallet.signMessage).toHaveBeenCalledTimes(2);
    expect(asked).toEqual([{ action: "list", includeDrafts: true }]);
    expect(host.textContent).toContain("Frog");
    expect(host.textContent).not.toContain("Visits27");
    expect(host.textContent).not.toContain("Couldn't show your drafts");
    await act(async () => button("Published")?.click());
    await act(async () => button("Drafts")?.click());
    expect(wallet.signMessage).toHaveBeenCalledTimes(2);
    await act(async () => root.render(null));
    const key = pageListKey(wallet.address);
    root.client.setQueryData(key, root.client.getQueryData(key), { updatedAt: 1 });
    await root.client.invalidateQueries();
    await render();
    await act(async () => button("Drafts")?.click());
    expect(host.textContent).toContain("Frog");
    expect(wallet.signMessage).toHaveBeenCalledTimes(2);
    expect(root.client.getQueryCache().find({ queryKey: key })?.gcTime).toBe(Infinity);
  } finally {
    await act(async () => root.unmount());
  }
});

it("opens a published page for Edit without a signature", async () => {
  const asked = serve([live], [frog]);
  access = { verified: true, design: owned("a", "Bonk", true) };
  const open = vi.fn();
  const { root, render, wait, button } = screen(open);
  try {
    await render();
    await wait("Published");
    await act(async () => button("Edit")?.click());
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith(owned("a", "Bonk", true), "approved"));
    expect(wallet.signMessage).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
  } finally {
    await act(async () => root.unmount());
  }
});

it("says why Edit is refused without asking the wallet", async () => {
  const asked = serve([live]);
  access = {
    verified: false,
    refusal: { reason: "not-controller", words: "This wallet doesn't own this token." },
  };
  const open = vi.fn();
  const { root, render, wait, button } = screen(open);
  try {
    await render();
    await wait("Published");
    await act(async () => button("Edit")?.click());
    await wait("This wallet doesn't own this token.");
    expect(open).not.toHaveBeenCalled();
    expect(wallet.signMessage).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
  } finally {
    await act(async () => root.unmount());
  }
});

it("signs once for Edit when the page holds saved changes it has not published", async () => {
  const asked = serve([live], [frog]);
  access = { verified: true, design: { ...owned("a", "Bonk", true), revision: 2 } };
  wallet.signMessage.mockReset().mockResolvedValue(new Uint8Array(64));
  const open = vi.fn();
  const { host, root, render, wait, button } = screen(open);
  try {
    await render();
    await wait("Published");
    await act(async () => button("Edit")?.click());
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith(owned("a", "Bonk", true), "approved"));
    expect(wallet.signMessage).toHaveBeenCalledTimes(1);
    expect(asked).toEqual([{ action: "list", includeDrafts: true }]);
    await act(async () => button("Drafts")?.click());
    expect(host.textContent).toContain("Frog");
    expect(wallet.signMessage).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
  }
});

it("keeps a draft from this browser on the Drafts tab, shown even when the wallet refuses to sign", async () => {
  const asked = serve([]);
  localStorage.setItem(`kasor:${NETWORK}:creator:ben`, JSON.stringify([owned("local-Toad", "Toad", false)]));
  const { host, root, render, wait } = screen();
  try {
    wallet.signMessage.mockReset().mockRejectedValue(Error("cancelled"));
    await render();
    await wait("You haven't published a token community yet");
    expect(host.textContent).not.toContain("Toad");
    expect(wallet.signMessage).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>("#pages-tab-drafts")?.click());
    await wait("Couldn't show your drafts.");
    expect(host.textContent).toContain("Toad");
    expect(host.textContent).toContain("Not published yet");
    expect(asked).toEqual([]);
  } finally {
    await act(async () => root.unmount());
  }
});

it("offers the public read again after it fails, without a signature", async () => {
  serve([bonk]);
  const working = vi.mocked(fetch).getMockImplementation();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "no" }, { status: 500 }));
  const { host, root, render, wait, button } = screen();
  try {
    await render();
    await wait("Couldn't load published tokens.");
    expect(host.querySelector(".sk-card,.tokens-empty")).toBeNull();
    expect(working).toBeTruthy();
    await act(async () => button("Try again")?.click());
    await wait("Visits27");
    expect(host.textContent).not.toContain("Couldn't load published tokens.");
    expect(wallet.signMessage).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});

it("says how to try again when the wallet refuses to sign for Edit", async () => {
  serve([bonk]);
  wallet.signMessage.mockReset().mockRejectedValue(Error("User rejected the request."));
  const open = vi.fn();
  const { host, root, render, wait, button } = screen(open);
  try {
    await render();
    await wait("Published");
    await act(async () => button("Edit")?.click());
    await wait("Couldn't open this for editing. Tap Edit to try again.");
    expect(host.textContent).not.toContain("User rejected");
    expect(open).not.toHaveBeenCalled();
    expect(button("Edit")?.disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});

it("says so when the signed list holds no draft, and moves between the tabs with the arrow keys", async () => {
  serve([bonk]);
  wallet.signMessage.mockReset().mockResolvedValue(new Uint8Array(64));
  const { host, root, render, wait, button } = screen();
  try {
    await render();
    await wait("Published");
    await act(async () =>
      button("Published")?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })),
    );
    await wait("You have no drafts");
    expect(host.querySelector(".tokens-empty .tokens-empty-stage")).toBeTruthy();
    expect(host.querySelector(".tokens-empty a.primary")?.textContent).toBe("Set up a token community");
    expect(host.querySelector(".page-options")).toBeNull();
    expect(wallet.signMessage).toHaveBeenCalledTimes(1);
    expect(host.querySelector("[role=tabpanel]")?.getAttribute("aria-labelledby")).toBe("pages-tab-drafts");
  } finally {
    await act(async () => root.unmount());
  }
});
