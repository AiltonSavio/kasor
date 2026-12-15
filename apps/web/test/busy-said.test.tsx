// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Button } from "@/components/Button";
import { BUSY_STATUS_ID } from "@/lib/busyStatus";

let host: HTMLElement;
let line: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  line = document.createElement("div");
  line.id = BUSY_STATUS_ID;
  host = document.createElement("div");
  document.body.append(line, host);
});
afterEach(() => {
  host.remove();
  line.remove();
  vi.unstubAllGlobals();
});

it("a busy button's words go to the page's status line once, and leave it when the button is done", async () => {
  const writes: string[] = [];
  const look = new MutationObserver(() => writes.push(line.textContent ?? ""));
  look.observe(line, { childList: true, characterData: true, subtree: true });
  const root = createRoot(host);
  const draw = (pending: boolean, detail = "about $25.11") =>
    act(async () =>
      root.render(
        <Button pending={pending} pendingLabel="Selling your Card" detail={detail}>
          Sell for 9,078
        </Button>,
      ),
    );
  await draw(false);
  expect(line.textContent).toBe("");
  await draw(true);
  expect(line.textContent).toBe("Selling your Card");
  // The screen draws again while the sale confirms: nothing is said twice.
  await draw(true, "about $25.12");
  await draw(true, "about $25.13");
  expect(writes).toEqual(["Selling your Card"]);
  await draw(false);
  expect(line.textContent).toBe("");
  act(() => root.unmount());
});
