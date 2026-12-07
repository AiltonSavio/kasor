// @vitest-environment happy-dom
import { QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newDataClient } from "../src/lib/data/client";
import { usePackList } from "../src/lib/data/packs";
import type { Pack } from "../src/lib/packs";

const pack = (code: string) => ({ code, name: code, price: 25 }) as unknown as Pack;
const answer = (codes: string[]) => new Response(JSON.stringify({ packs: codes.map(pack) }));

const seen: (string[] | undefined)[] = [];
function Probe() {
  seen.push(usePackList(undefined, { live: true }).packs?.map((p) => p.code));
  return null;
}

let client: ReturnType<typeof newDataClient>;
let roots: { root: Root; host: HTMLElement }[] = [];
const mount = async (count = 1) => {
  for (let i = 0; i < count; i++) {
    const host = document.createElement("div");
    const root = createRoot(host);
    roots.push({ root, host });
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Probe />
        </QueryClientProvider>,
      ),
    );
  }
};
const unmountAll = () => {
  for (const { root } of roots) act(() => root.unmount());
  roots = [];
};
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-07T12:00:00Z") });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  client = newDataClient();
  seen.length = 0;
});
afterEach(() => {
  unmountAll();
  client.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shows a held answer at once when a screen comes back, then refreshes it once it is past its lifetime", async () => {
  const fetch = vi.fn(async () => answer(["a"]));
  vi.stubGlobal("fetch", fetch);
  await mount();
  await settle();
  expect(seen.at(-1)).toEqual(["a"]);
  unmountAll();

  await act(async () => void vi.setSystemTime(Date.now() + 61_000));
  let land: (r: Response) => void = () => undefined;
  fetch.mockImplementationOnce(() => new Promise((resolve) => (land = resolve)));
  seen.length = 0;
  await mount();
  expect(seen[0]).toEqual(["a"]);
  expect(fetch).toHaveBeenCalledTimes(2);
  await act(async () => land(answer(["a", "b"])));
  await settle();
  expect(seen.at(-1)).toEqual(["a", "b"]);
});

it("does not ask again for an answer still within its lifetime", async () => {
  const fetch = vi.fn(async () => answer(["a"]));
  vi.stubGlobal("fetch", fetch);
  await mount();
  await settle();
  unmountAll();
  await act(async () => void vi.setSystemTime(Date.now() + 30_000));
  await mount();
  await settle();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("makes one request for two parts of a screen asking for the same thing", async () => {
  const fetch = vi.fn(async () => answer(["a"]));
  vi.stubGlobal("fetch", fetch);
  await mount(2);
  await settle();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(seen.at(-1)).toEqual(["a"]);
});

it("keeps the held answer when a refresh fails", async () => {
  const fetch = vi.fn(async () => answer(["a"]));
  vi.stubGlobal("fetch", fetch);
  await mount();
  await settle();
  fetch.mockRejectedValue(new TypeError("Failed to fetch"));
  await act(async () => void (await vi.advanceTimersByTimeAsync(61_000)));
  // The pack list asks three times, a second and then three seconds apart, before it gives up.
  await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
  expect(fetch.mock.calls.length).toBeGreaterThan(1);
  expect(seen.at(-1)).toEqual(["a"]);
});
