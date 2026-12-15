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
it("exposes the editable fields, shows one device, and keeps one main action", async () => {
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
    expect(host.querySelector("iframe")).toBeNull();
    await render(true);
    expect(host.querySelectorAll("iframe")).toHaveLength(1);
    expect(host.querySelector("iframe")?.width).toBe("390");
    expect(host.querySelector("input[type=file],select,.studio-folds")).toBeNull();
    for (const name of ["accent", "Site", "X", "Telegram"])
      expect(host.querySelector(`label input[name="${name}"]`)).toBeTruthy();
    expect(host.querySelectorAll(".studio-packs input")).toHaveLength(2);
    expect(host.querySelectorAll("button.primary")).toHaveLength(1);
    expect(host.querySelector("input[name=community],input[name=intro]")).toBeNull();
    expect(host.textContent).not.toMatch(/DNS|repository|Preview only|Save draft/);
    expect(host.querySelector(".studio-heading a")).toBeNull();
    expect(host.querySelectorAll(".studio-packs label .chip-glyph")).toHaveLength(2);
    expect(host.querySelectorAll(".studio-switch fieldset button")).toHaveLength(2);
    expect(host.querySelector(".studio-switch fieldset button[aria-pressed=true]")?.textContent).toBe(
      "Phone",
    );
    expect(host.querySelector(".studio-drawer .studio-switch > button")?.textContent).toBe("Try the rip");
    const laptop = host.querySelectorAll<HTMLButtonElement>(".studio-switch button")[1];
    await act(async () => laptop.click());
    expect(host.querySelectorAll("iframe")).toHaveLength(1);
    expect(host.querySelector("iframe")?.width).toBe("1440");
    expect(host.querySelector("iframe")?.height).toBe("900");
    expect(host.querySelector(".studio-switch fieldset button[aria-pressed=true]")?.textContent).toBe(
      "Laptop",
    );
    await render(true);
    expect(host.querySelector("button.primary")?.textContent).toBe("Publish");
    expect(host.querySelector(".studio-heading")?.textContent).toContain("Draft");
    expect(host.querySelector(".studio-heading")?.textContent).not.toContain("You can publish");
    expect(host.querySelector(".creator-tools")?.textContent).toContain("Publishing is off in this preview");
    expect(host.querySelector(".creator-tools")?.textContent).not.toContain("Sign each change");
    await act(async () => host.querySelector<HTMLButtonElement>(".sheet-toggle")?.click());
    expect(host.querySelector(".studio-heading")?.textContent).toBe("Edit pageDraftDone");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("explains a disabled Publish action without a signature reminder", async () => {
  const { Creator } = await import("@/components/tokens/Creator");
  const host = document.createElement("div");
  const root = createRoot(host);
  const draft = {
    title: "Bonk",
    mint: "mint",
    intro: "",
    logo: "",
    wrapper: "",
    background: "",
    ground: "#111111",
    color: "#aaaaaa",
    packs: [],
    social: "",
    prefer: "",
    finish: "Classic" as const,
  };
  for (const enabled of [true, false]) {
    await act(async () =>
      root.render(
        <Creator
          saved={{ id: "saved", revision: 1, live: enabled, draft }}
          approved
          invalid={false}
          draft={draft}
          onSaved={() => {}}
          canPublish={enabled}
        />,
      ),
    );
    expect(host.textContent).not.toMatch(/Private results|View results/);
    expect(host.querySelector("details")).toBeNull();
    expect(host.textContent).not.toContain("Sign each change");
    if (!enabled) expect(host.textContent).toContain("Choose an available Pack");
    else {
      expect(host.querySelector("#studio-inputs .creator-tools a")).toBeTruthy();
      expect(host.querySelector("#studio-inputs")?.textContent).toContain("Unpublish");
      expect(host.querySelector("#studio-inputs + .creator-tools")?.textContent).toBe("Publish changes");
    }
  }
  await act(async () => root.unmount());
});

it("groups the recorded catalogue and describes unavailable Packs without printing reasons in tiles", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const reason = "Some sale sizes still need a quote. Check again in a moment.";
  const packs = home.packs as Pack[];
  root.client.setQueryData(["token", "mint", "packs"], {
    checkedAt: Date.now(),
    packs: packs.map((p, i) => ({
      code: p.code,
      eligibility: i % 3 ? { state: "unavailable", reason } : { state: "available", reason: "" },
    })),
  });
  try {
    await act(async () => root.render(<Editor mint="mint" approved packs={packs} sheet fixture />));
    const groups = [...host.querySelectorAll(".studio-packs fieldset")];
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual([
      ...new Set(packs.map((p) => p.category.label)),
    ]);
    expect(host.querySelectorAll(".studio-packs label")).toHaveLength(packs.length);
    expect(host.textContent?.split("Some Packs can't be offered right now.")).toHaveLength(2);
    expect(host.textContent).not.toContain(reason);
    for (const [i, p] of packs.entries()) {
      const input = host.querySelector<HTMLInputElement>(`[data-code="${p.code}"]`);
      if (!input) throw Error(p.code);
      expect(input.disabled).toBe(!!(i % 3));
      expect(input.getAttribute("aria-description")).toBe(i % 3 ? reason : null);
      expect(input.closest("label")?.textContent).toContain(p.name);
      expect(input.closest("fieldset")?.getAttribute("aria-label")).toBe(p.category.label);
    }
    expect(host.querySelector("#studio-inputs + .creator-tools button.primary")).toBeTruthy();
  } finally {
    await act(async () => root.unmount());
  }
});
