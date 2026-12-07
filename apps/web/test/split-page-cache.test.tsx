// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSplit } from "../src/lib/data/splits";
import { createRoot, type Root } from "./helpers/dataRoot";

const SPLIT = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
let root: Root;
let asked = 0;
const seen: { split: unknown }[] = [];
function Probe({ ended }: { ended: boolean }) {
  seen.push(useSplit(SPLIT, { ended: () => ended }));
  return null;
}
const show = (ended: boolean) => act(async () => root.render(<Probe ended={ended} />));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 7, 12) });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  asked = 0;
  seen.length = 0;
  vi.stubGlobal("fetch", async () => {
    asked++;
    return Response.json({ split: { address: SPLIT, state: "Open", answers: [] } });
  });
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("reads a running split every 4 s, through the cache", async () => {
  await show(false);
  await wait(0);
  expect(asked).toBe(1);
  expect(seen.at(-1)?.split).toMatchObject({ address: SPLIT });
  await wait(8_100);
  expect(asked).toBe(3);
});

it("stops reading once the split it read has ended", async () => {
  await show(true);
  await wait(20_000);
  expect(asked).toBe(1);
});
