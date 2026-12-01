// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { PositionRow } from "../src/components/PositionRow";

const NOW = 1_000_000;
async function mount(props: Partial<React.ComponentProps<typeof PositionRow>>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("ul");
  await act(async () =>
    createRoot(node).render(
      <PositionRow
        title="Packs bought on 2026-11-30 UTC: more than 280?"
        side="yes"
        now={NOW}
        read={{
          title: "Packs bought on 2026-11-30 UTC: more than 280?",
          amount: 24_390_000,
          worth: 24_390_000,
          winner: 1,
          end: NOW - 60,
        }}
        busy={false}
        canClaim
        onClaim={() => {}}
        {...props}
      />,
    ),
  );
  return node;
}

describe("a position row", () => {
  it("a win shows the shares, what they are worth, Won and a Claim button for the whole balance", async () => {
    const onClaim = vi.fn();
    const node = await mount({ onClaim });
    expect(node.textContent).toContain("Yes · 24.39 shares · worth $24.39");
    expect(node.textContent).toContain("Won");
    const claim = node.querySelector("button");
    expect(claim?.textContent).toBe("Claim $24.39");
    await act(async () => claim?.click());
    expect(onClaim).toHaveBeenCalledTimes(1);
  });
  it("another wallet cannot claim", async () => {
    const node = await mount({ canClaim: false });
    expect(node.querySelector("button")?.disabled).toBe(true);
  });
  it("an open market shows when it closes, a loss shows Lost and no button", async () => {
    const open = await mount({
      side: "no",
      read: { title: "t", amount: 16_950_000, worth: 10_000_000, winner: 0, end: NOW + 7 * 3600 + 12 * 60 },
    });
    expect(open.textContent).toContain("No · 16.95 shares · worth $10");
    expect(open.textContent).toContain("Closes in 7h 12m");
    expect(open.querySelector("button")).toBeNull();
    const lost = await mount({ read: { title: "t", amount: 5_000_000, worth: 0, winner: 2, end: NOW - 60 } });
    expect(lost.textContent).toContain("Lost");
    expect(lost.querySelector("button")).toBeNull();
  });
  it("says it is reading until the chain answers", async () => {
    expect((await mount({ read: undefined })).textContent).toContain("Reading…");
  });
});
