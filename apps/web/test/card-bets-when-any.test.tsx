// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ loaded: 0, bets: [] as { card: string }[] }));
vi.mock("../src/components/WalletContext", () => ({ useWallet: () => ({ wallet: { address: "player" } }) }));
vi.mock("../src/lib/predict/store", () => ({ listBets: () => state.bets }));
vi.mock("../src/lib/looseBets", () => ({ looseBets: (bets: { card: string }[]) => bets }));
vi.mock("../src/components/BetReceipt", () => {
  state.loaded += 1;
  return { CardBets: ({ card }: { card: string }) => <p>bets on {card}</p> };
});

const { CardBetsWhenAny } = await import("../src/components/CardBetsWhenAny");

afterEach(() => vi.unstubAllGlobals());

it("loads a Card's bet list only when this browser placed a bet with that Card", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  state.bets = [{ card: "other" }];
  await act(async () => root.render(<CardBetsWhenAny card="mine" />));
  expect(state.loaded).toBe(0);
  expect(node.textContent).toBe("");
  state.bets = [{ card: "other" }, { card: "mine" }];
  await act(async () => root.render(<CardBetsWhenAny key="again" card="mine" />));
  expect(state.loaded).toBe(1);
  expect(node.textContent).toBe("bets on mine");
  act(() => root.unmount());
});
