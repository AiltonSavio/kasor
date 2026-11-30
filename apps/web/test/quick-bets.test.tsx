// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { QuickBets } from "../src/components/QuickBets";

const usdc = (n: number) => BigInt(n) * 1_000_000n;
async function mount(el: React.ReactElement) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  await act(async () => createRoot(node).render(el));
  return node;
}

describe("the quick-bet buttons", () => {
  it("set the amount on a click and mark the one that is the amount", async () => {
    const onPick = vi.fn();
    const node = await mount(
      <QuickBets range={{ min: usdc(1), max: usdc(12) }} amount={usdc(10)} busy={false} onPick={onPick} />,
    );
    const buttons = [...node.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["$5", "$10", "$15"]);
    expect(buttons.map((b) => b.disabled)).toEqual([false, false, true]);
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
    await act(async () => buttons[0]?.click());
    expect(onPick).toHaveBeenCalledWith(usdc(5));
  });
  it("are all off while busy", async () => {
    const node = await mount(
      <QuickBets range={{ min: usdc(1), max: usdc(20) }} amount={undefined} busy onPick={vi.fn()} />,
    );
    expect([...node.querySelectorAll("button")].every((b) => b.disabled)).toBe(true);
  });
});
