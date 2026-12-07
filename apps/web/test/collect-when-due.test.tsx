// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => ({ count: 0 }));
vi.mock("../src/components/WalletCollect", () => {
  loaded.count += 1;
  return { WalletCollect: ({ balance }: { balance: bigint }) => <p>share {String(balance)}</p> };
});

const { CollectWhenDue } = await import("../src/components/CollectWhenDue");

const wallet = { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR" } as never;
afterEach(() => vi.unstubAllGlobals());

it("loads the Collect band's code only once a share is waiting, and keeps it after the share is collected", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  const draw = (balance: bigint) =>
    act(async () =>
      root.render(<CollectWhenDue wallet={wallet} balance={balance} refresh={async () => {}} />),
    );
  await draw(0n);
  expect(loaded.count).toBe(0);
  expect(node.textContent).toBe("");
  await draw(5_000_000n);
  expect(loaded.count).toBe(1);
  expect(node.textContent).toBe("share 5000000");
  await draw(0n);
  expect(node.textContent).toBe("share 0");
  act(() => root.unmount());
});
