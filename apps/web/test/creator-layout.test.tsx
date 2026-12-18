import { sign } from "node:crypto";
import { address as solanaAddress } from "@solana/kit";
import { Window } from "happy-dom";
import { act } from "react";
import { expect, it, vi } from "vitest";
import Pages from "@/app/token-pack/pages/page";
import { MyPages } from "@/components/tokens/Creator";
import {
  creatorRequest,
  type PageList,
  pageListKey,
  publicPageRead,
  publishedListKey,
  saveLocalDraft,
} from "@/lib/data/community";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import type { Owned } from "@/lib/tokenPack/community";
import home from "./fixtures/home/packs.json";
import { createRoot } from "./helpers/dataRoot";
import { errorsShown } from "./helpers/toasts";
import { address, ben, draft, fixture } from "./helpers/tokenCreator";

const wallet = {
  address: solanaAddress(address(ben)),
  name: "Ben",
  isCurrent: () => true,
  signTransaction: vi.fn(),
  signMessage: vi.fn(async (m: Uint8Array) => sign(null, m, ben.privateKey)),
};
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet }) }));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/tokens/MintStore", () => ({ StudioPage: () => null }));
vi.mock("@/components/rip3d/Rip3D", () => ({ Rip3D: () => null }));
vi.mock("@/lib/data/packs", () => ({
  usePackList: () => ({ packs: home.packs.slice(0, 1) }),
  packListRead: () => ({
    queryFn: async () => home.packs,
    queryKey: ["packs"],
    initialData: home.packs,
    enabled: false,
  }),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(location.search),
  useRouter: () => ({ replace: (url: string) => history.replaceState(null, "", url) }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it.each([
  "cached draft",
  "stale public",
  "new private",
  "same session",
  "reload with stale signed list",
  "another tab",
])("republishes Gallery through Compare to Default (%s)", async (scenario) => {
  const win = new Window({ url: "https://kasor.test" });
  for (const k of [
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "self",
    "window",
    "document",
    "localStorage",
    "sessionStorage",
    "location",
    "history",
    "ResizeObserver",
    "MutationObserver",
    "Event",
  ] as const)
    vi.stubGlobal(k, win[k]);
  const { service, act: write } = fixture(false, undefined, [location.origin]);
  const reads: string[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (!path.startsWith("/api/checkout/pages")) return Response.json({});
    reads.push(path);
    return service.handle(
      new Request(new URL(path, location.origin), { ...init, headers: { origin: location.origin } }),
    );
  });
  const host = document.createElement("div");
  document.body.append(host);
  let root = createRoot(host);
  let client = root.client;
  const render = async () => {
    await act(async () => {
      root.render(<Pages />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  };
  const click = async (label: string) => {
    const button = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === label);
    if (!button) throw Error(`${label} missing in ${host.textContent}`);
    await act(async () => {
      button.click();
      await vi.waitFor(
        () => {
          if (label === "Edit") expect(location.search).toContain("edit=");
          if (label === "Publish changes")
            expect(host.querySelector(".creator-tools [role=status]")?.textContent ?? location.search).toBe(
              "",
            );
        },
        { timeout: 3000 },
      );
    });
    await render();
  };
  try {
    const first = await creatorRequest<Owned>(client, wallet, {
      action: scenario === "cached draft" ? "save" : "publish",
      draft: { ...draft, layout: "Gallery" },
    });
    const signedKey = pageListKey(wallet.address);
    const gallery = client.getQueryData<PageList>(signedKey);
    expect(gallery?.pages[0].owned).toMatchObject({ revision: 1, draft: { layout: "Gallery" } });
    if (scenario === "cached draft") {
      expect(gallery?.pages[0].live).toBe(false);
      await write({ action: "publish", id: first.id, revision: 1, draft: { ...draft, layout: "Compare" } });
      client.setQueryData(mintIdentityRead(draft.mint).queryKey, {
        mint: draft.mint,
        name: "Frog",
        network: "devnet",
        symbol: "FROG",
        decimals: 6,
      });
      const count = wallet.signMessage.mock.calls.length;
      await render();
      await click("Published");
      await click("Edit");
      expect(host.querySelector(".studio-layouts [aria-pressed=true]")?.textContent).toBe("Compare");
      expect(wallet.signMessage.mock.calls.length).toBe(count);
      await click("Default");
      await click("Publish changes");
      expect(await client.fetchQuery(publicPageRead(draft.mint))).toMatchObject({
        revision: 3,
        draft: { layout: "Default" },
      });
      return;
    }
    expect(await client.fetchQuery(publicPageRead(draft.mint))).toMatchObject({
      revision: 1,
      draft: { layout: "Gallery" },
    });
    if (scenario === "another tab") client.clear();
    const identity = () =>
      client.setQueryData(mintIdentityRead(draft.mint).queryKey, {
        mint: draft.mint,
        name: "Frog",
        network: "devnet",
        symbol: "FROG",
        decimals: 6,
      });
    identity();
    saveLocalDraft(wallet.address, first.draft);
    await render();
    if (scenario === "stale public" || scenario === "new private") {
      const privateSave = scenario === "new private";
      const signatures = wallet.signMessage.mock.calls.length;
      expect(
        (
          await write({
            action: privateSave ? "save" : "publish",
            id: first.id,
            revision: 1,
            draft: { ...draft, layout: "Compare", intro: "Changed elsewhere" },
          })
        ).ok,
      ).toBe(true);
      await click("Edit");
      expect(host.querySelector(".studio-layouts [aria-pressed=true]")?.textContent).toBe("Compare");
      expect(wallet.signMessage.mock.calls.length - signatures).toBe(privateSave ? 1 : 0);
      await click("Default");
      await click("Publish changes");
      expect(await client.fetchQuery(publicPageRead(draft.mint))).toMatchObject({
        revision: 3,
        draft: { layout: "Default", intro: "Changed elsewhere" },
      });
      return;
    }
    await click("Edit");
    expect(host.querySelector(".studio-layouts [aria-pressed=true]")?.textContent).toBe("Gallery");
    if (scenario === "another tab") {
      expect(
        (
          await write({
            action: "publish",
            id: first.id,
            revision: first.revision,
            draft: { ...draft, layout: "Compare" },
          })
        ).ok,
      ).toBe(true);
      history.replaceState(null, "", "/token-pack/pages");
      await render();
    } else {
      await click("Compare");
      await click("Publish changes");
    }
    expect(await client.fetchQuery(publicPageRead(draft.mint))).toMatchObject({
      revision: 2,
      draft: { layout: "Compare" },
    });
    if (scenario === "reload with stale signed list") {
      act(() => root.unmount());
      root = createRoot(host);
      client = root.client;
      identity();
      client.setQueryData(signedKey, gallery);
      const opened = vi.fn();
      await act(async () => root.render(<MyPages open={opened} />));
      await act(async () => {
        await vi.waitFor(() =>
          expect(
            client.getQueryData<PageList>(publishedListKey(wallet.address))?.pages[0].published?.revision,
          ).toBe(2),
        );
      });
      await act(async () => {
        Array.from(host.querySelectorAll("button"))
          .find((b) => b.textContent === "Edit")
          ?.click();
        await vi.waitFor(() => expect(opened).toHaveBeenCalled());
      });
      expect(opened.mock.calls[0][0]).toMatchObject({ revision: 2, draft: { layout: "Compare" } });
      await render();
    }
    const signatures = wallet.signMessage.mock.calls.length;
    await click("Edit");
    expect(host.querySelector(".studio-layouts [aria-pressed=true]")?.textContent).toBe("Compare");
    expect(wallet.signMessage).toHaveBeenCalledTimes(signatures);
    await click("Default");
    await click("Publish changes");
    expect(host.querySelector(".creator-tools [role=status]")?.textContent).toBeUndefined();
    expect(await client.fetchQuery(publicPageRead(draft.mint))).toMatchObject({
      revision: 3,
      draft: { layout: "Default" },
    });
    await click("Edit");
    await click("Edit page");
    const current = service.current(draft.mint);
    expect(
      (
        await write({
          action: "publish",
          id: first.id,
          revision: current?.revision,
          draft: { ...draft, layout: "Showcase" },
        })
      ).ok,
    ).toBe(true);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent === "Publish changes")
        ?.click();
    });
    const refusal = () => errorsShown().join(" ");
    await vi.waitFor(async () => {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
      expect(refusal()).toContain("This design changed");
    });
    const stale = warned.mock.calls
      .map(([line]) => JSON.parse(String(line)))
      .find((l) => l.msg === "page-change-stale");
    warned.mockRestore();
    expect(stale).toMatchObject({ level: "warn", page: first.id, action: "publish" });
    expect(stale.stored).toBeGreaterThan(stale.sent);
    await click("Done");
    expect(refusal()).toContain("This design changed");
    expect(reads.filter((p) => p.includes("publishedBy")).length).toBeGreaterThanOrEqual(2);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
