// @vitest-environment happy-dom
// Dan tries the sample rip from his studio with the keyboard. While its scene loads, Try the rip is busy (disabled), so
// the browser drops the focus to the page; when the rip closes, the focus must come back to Try the rip, not the page.
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Pack } from "@/lib/packs";
import { createRoot, type Root } from "./helpers/dataRoot";

vi.mock("@/components/ripPreload", () => ({ preloadScene: async () => {} }));
vi.mock("@/components/RipOverlay", () => ({
  RipOverlay: ({ onDone }: { onDone: () => void }) => (
    <button type="button" className="sample-done" onClick={onDone}>
      Done
    </button>
  ),
}));
vi.mock("@/components/GlowSlab", () => ({ GlowSlab: () => null }));
const { TryRip } = await import("../src/app/token-pack/preview/TryRip");

const PACK = {
  code: "pokemon_25",
  name: "Pokémon Meadow",
  price: 25,
  category: { label: "Pokémon" },
} as Pack;
let host: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("gives the focus back to Try the rip when the sample rip closes", async () => {
  await act(async () => root.render(<TryRip pack={PACK} seal={{}} mint="mint" />));
  const trigger = [...host.querySelectorAll("button")].find((b) => b.textContent === "Try the rip");
  trigger?.focus();
  await act(async () => trigger?.click());
  // What the browser does to a focused button that turns disabled.
  (document.activeElement as HTMLElement | null)?.blur();
  const dialog = host.querySelector("dialog");
  expect(dialog?.open).toBe(true);
  await act(async () => host.querySelector<HTMLButtonElement>(".sample-done")?.click());
  expect(dialog?.open).toBe(false);
  expect(document.activeElement).toBe(trigger);
});
