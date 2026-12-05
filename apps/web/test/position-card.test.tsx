// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { PositionCard } from "../src/components/PositionCard";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const NOW = 1_000_000;
const MARKET = "4x4LvrBgN4PWoXWqnmgtMZFSAb8SivsmnoN4S4godmFy";
async function mount(props: Partial<React.ComponentProps<typeof PositionCard>>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("ul");
  await act(async () =>
    createRoot(node).render(
      <PositionCard
        market={MARKET}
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

describe("a position, drawn as a market card", () => {
  it("is a market card that opens its market, with the side, its shares and their worth where the prices go", async () => {
    const node = await mount({});
    expect(node.querySelector(".pos-bar.yes")?.textContent).toBe("Yes24.39 shares · worth $24.39");
    expect(node.querySelector("li.mk.pos-card")).not.toBeNull();
    expect(node.querySelector<HTMLAnchorElement>("a.mk-open")?.getAttribute("href")).toBe(
      `/predictions/${MARKET}`,
    );
    expect(node.querySelector(".pos-card-side")?.textContent).toBe("Yes");
    expect(node.textContent).toContain("24.39 shares · worth $24.39");
  });
  it("a win to claim is the lead card: Won where the chance goes, the side and its shares, and Claim", async () => {
    const onClaim = vi.fn();
    const node = await mount({ onClaim, lead: true });
    expect(node.querySelector("li.mk.lead.pos-card")).not.toBeNull();
    expect(node.querySelector(".pos-card-foot")?.textContent).toBe("Yes24.39 shares");
    expect(node.querySelector(".mk-odds")?.textContent).toBe("Won");
    const claim = node.querySelector("button");
    expect(claim?.textContent).toBe("Claim $24.39");
    await act(async () => claim?.click());
    expect(onClaim).toHaveBeenCalledTimes(1);
  });
  it("another wallet cannot claim", async () => {
    const node = await mount({ canClaim: false, lead: true });
    expect(node.querySelector("button")?.disabled).toBe(true);
  });
  it("an open market's chance is the chance of the side held, with the side named (the hosted run of 2026-12-04)", async () => {
    const open = (side: "yes" | "no", amount: number, worth: number) =>
      mount({ side, read: { title: "t", amount, worth, winner: 0, end: NOW + 3600 } }).then(
        (node) => node.querySelector(".mk-odds")?.textContent,
      );
    expect(await open("no", 9_780_000, 6_360_000)).toBe("65%chance of No");
    expect(await open("no", 235_000_000, 234_990_000)).toBe(">99%chance of No");
    expect(await open("yes", 10_000_000, 4_100_000)).toBe("41%chance of Yes");
  });
  it("an open market shows when it closes and the chance of the side held; a loss shows Lost and no button", async () => {
    const open = await mount({
      side: "no",
      read: { title: "t", amount: 16_950_000, worth: 10_000_000, winner: 0, end: NOW + 7 * 3600 + 12 * 60 },
    });
    expect(open.textContent).toContain("16.95 shares · worth $10");
    expect(open.querySelector(".mk-meta")?.textContent).toBe("Closes in 7h 12m");
    expect(open.querySelector(".mk-odds")?.textContent).toBe("59%chance of No");
    expect(open.querySelector("button")).toBeNull();
    const lost = await mount({ read: { title: "t", amount: 5_000_000, worth: 0, winner: 2, end: NOW - 60 } });
    expect(lost.querySelector(".mk-odds")?.textContent).toBe("Lost");
    expect(lost.querySelector("button")).toBeNull();
  });
  it("names the Loan that bought it, linking to that bet", async () => {
    const node = await mount({ loan: { card: "pikachu", loanNumber: 3n } });
    const link = [...node.querySelectorAll("a")].find((a) => a.textContent === "From a Loan");
    expect(link?.getAttribute("href")).toBe("/bets/pikachu/3");
  });
  it("draws its place until the chain answers", async () => {
    const node = await mount({ read: undefined });
    expect(node.querySelector("[aria-busy=true]")).not.toBeNull();
    expect(node.querySelector("button")).toBeNull();
  });
});
