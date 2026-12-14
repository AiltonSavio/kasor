// @vitest-environment happy-dom
import { act } from "react";
import { expect, it, vi } from "vitest";
import { Editor } from "@/app/token-pack/preview/Editor";
import type { Pack } from "@/lib/packs";
import home from "./fixtures/home/packs.json";
import { createRoot } from "./helpers/dataRoot";

vi.mock("@/components/tokens/MintStore", () => ({ StudioPage: () => null }));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet: { address: "ben" } }) }));
vi.mock("@/components/rip3d/Rip3D", () => ({ Rip3D: () => null }));

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
it("exposes the editable fields, shows one device, and explains proof at the only main action", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    const render = (approved: boolean) =>
      act(async () =>
        root.render(
          <Editor
            packs={home.packs.slice(0, 2) as Pack[]}
            mint="mint"
            approved={approved}
            fixture
            metadata={{ name: "Bonk" }}
          />,
        ),
      );
    await render(false);
    expect(host.querySelectorAll("iframe")).toHaveLength(1);
    expect(host.querySelector("iframe")?.width).toBe("390");
    expect(host.querySelector("input[type=file],select,.studio-folds")).toBeNull();
    for (const name of ["community", "intro", "accent", "Site", "X", "Telegram"])
      expect(host.querySelector(`label input[name="${name}"]`)).toBeTruthy();
    expect(host.querySelectorAll(".studio-packs input")).toHaveLength(2);
    expect(host.querySelectorAll("button.primary")).toHaveLength(1);
    expect(host.querySelector("button.primary")?.textContent).toBe("Save draft");
    expect(host.textContent).toMatch(/DNS.*repository.*Kasor.*signature/);
    const laptop = host.querySelectorAll<HTMLButtonElement>(".studio-switch button")[1];
    await act(async () => laptop.click());
    expect(host.querySelectorAll("iframe")).toHaveLength(1);
    expect(host.querySelector("iframe")?.width).toBe("1440");
    expect(host.querySelector("iframe")?.height).toBe("900");
    await render(true);
    expect(host.querySelector("button.primary")?.textContent).toBe("Publish");
    expect(host.querySelector(".creator-tools")?.textContent).toContain("Sign each change");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
