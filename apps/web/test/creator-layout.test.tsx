import { sign } from "node:crypto";
import { address as solanaAddress } from "@solana/kit";
import { Window } from "happy-dom";
import { act } from "react";
import { expect, it, vi } from "vitest";
import Pages from "@/app/token-pack/pages/page";
import { creatorRequest, publicPageRead, saveLocalDraft } from "@/lib/data/community";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import type { Owned } from "@/lib/tokenPack/community";
import home from "./fixtures/home/packs.json";
import { createRoot } from "./helpers/dataRoot";
import { address, ben, draft, fixture } from "./helpers/tokenCreator";

const wallet = {
  address: solanaAddress(address(ben)),
  name: "Ben",
  isCurrent: () => true,
  signTransaction: vi.fn(),
  signMessage: async (m: Uint8Array) => sign(null, m, ben.privateKey),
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
it.each([false, true])(
  "republishes Gallery through Compare to Default (another tab publishes Compare: %s)",
  async (other) => {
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
    const root = createRoot(host);
    const client = root.client;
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
        action: "publish",
        draft: { ...draft, layout: "Gallery" },
      });
      client.clear();
      client.setQueryData(mintIdentityRead(draft.mint).queryKey, {
        mint: draft.mint,
        name: "Frog",
        network: "devnet",
        symbol: "FROG",
        decimals: 6,
      });
      saveLocalDraft(wallet.address, first.draft);
      await render();
      await click("Edit");
      if (other) {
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
      expect((await client.fetchQuery(publicPageRead(draft.mint)))?.draft.layout).toBe("Compare");
      await click("Edit");
      expect(host.querySelector(".studio-layouts [aria-pressed=true]")?.textContent).toBe("Compare");
      await click("Default");
      await click("Publish changes");
      expect(host.querySelector(".creator-tools [role=status]")?.textContent).toBeUndefined();
      expect((await client.fetchQuery(publicPageRead(draft.mint)))?.draft.layout).toBe("Default");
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
      await act(async () => {
        Array.from(host.querySelectorAll("button"))
          .find((b) => b.textContent === "Publish changes")
          ?.click();
      });
      const refusal = () => host.querySelector(".creator-tools [role=status]")?.textContent;
      await vi.waitFor(async () => {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 10));
        });
        expect(refusal()).toContain("This design changed");
      });
      await click("Done");
      expect(refusal()).toContain("This design changed");
      expect(reads.filter((p) => p.includes("publishedBy")).length).toBeGreaterThanOrEqual(2);
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  },
);
