// @vitest-environment happy-dom
// Dan opens the studio for a mint whose details could not be read: the sample rip's Pack keeps Kasor's seal, as the
// entry does, rather than the plain seal printed for a token known to have no logo.
import { act } from "react";
import { expect, it, vi } from "vitest";
import { Editor } from "@/app/token-pack/preview/Editor";
import type { Pack } from "@/lib/packs";
import type { PackMark } from "@/lib/pouchFace";
import { NEUTRAL_SEAL } from "@/lib/tokenMedallion";
import home from "./fixtures/home/packs.json";
import { createRoot } from "./helpers/dataRoot";

const seals = vi.hoisted(() => [] as PackMark[]);
vi.mock("@/app/token-pack/preview/TryRip", () => ({
  TryRip: ({ seal }: { seal: PackMark }) => {
    seals.push(seal);
    return null;
  },
}));
vi.mock("@/components/tokens/MintStore", () => ({ StudioPage: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet: { address: "ben" } }) }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

it("rips a Pack with Kasor's seal for a token not known, and the plain seal for one known without a logo", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (metadata?: { name?: string; symbol?: string }) =>
    act(async () =>
      root.render(
        <Editor packs={home.packs.slice(0, 2) as Pack[]} mint="mint" approved fixture metadata={metadata} />,
      ),
    );
  try {
    await render();
    expect(seals.at(-1)).toEqual({});
    await render({ name: "Bonk", symbol: "bonk" });
    expect(seals.at(-1)).toMatchObject({ sealPath: NEUTRAL_SEAL, sealName: "bonk" });
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
