// @vitest-environment happy-dom
import { act, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { preloadable } from "@/components/preloadable";

let host: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  host.remove();
  vi.unstubAllGlobals();
});

const Sold = ({ name }: { name: string }) => <p>Sold {name}</p>;
/** Every text the host showed, commit by commit. */
const watch = () => {
  const seen: string[] = [];
  const look = new MutationObserver(() => seen.push(host.textContent ?? ""));
  look.observe(host, { subtree: true, childList: true, characterData: true });
  return seen;
};

it("loaded ahead, draws at once and never shows the fallback", async () => {
  const Screen = preloadable(async () => Sold);
  await Screen.load();
  const seen = watch();
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <Suspense fallback="Opening">
        <Screen name="Otter" />
      </Suspense>,
    ),
  );
  expect(seen).toEqual(["Sold Otter"]);
  act(() => root.unmount());
});

it("not loaded ahead, waits behind the fallback as a lazy component does, then stays mounted", async () => {
  const Screen = preloadable(async () => Sold);
  const seen = watch();
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <Suspense fallback="Opening">
        <Screen name="Otter" />
      </Suspense>,
    ),
  );
  expect(seen[0]).toBe("Opening");
  expect(host.textContent).toBe("Sold Otter");
  act(() => root.unmount());
});

it("a failed load is asked again", async () => {
  let fail = true;
  const Screen = preloadable(async () => {
    if (fail) throw new Error("offline");
    return Sold;
  });
  await expect(Screen.load()).rejects.toThrow("offline");
  fail = false;
  await expect(Screen.load()).resolves.toBe(Sold);
});
