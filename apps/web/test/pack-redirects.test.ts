import { expect, it, vi } from "vitest";
import Pump from "@/app/packs/[code]/pack-or-pump/page";
import Pack from "@/app/packs/[code]/page";
import Split from "@/app/packs/[code]/split/page";

vi.mock("@/components/SplitPackScreen", () => ({ SplitPackScreen: () => null }));
vi.mock("@/server/tokenPack/published", () => ({ canonicalPage: vi.fn() }));

it.each([
  ["/packs/pokemon_25", Pack],
  ["/packs/pokemon_25/pack-or-pump", Pump],
  ["/packs/pokemon_25/split", Split],
] as const)("redirects %s without a token context to Discovery", async (_, page) => {
  const open = async () =>
    page({ params: Promise.resolve({ code: "pokemon_25" }), searchParams: Promise.resolve({}) });
  await expect(open()).rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_REDIRECT;[^;]+;\/;/) });
});

it("redirects a bet link to its Card's Loan", async () => {
  const { default: Bet } = await import("@/app/bets/[card]/[loan]/page");
  await expect(Bet({ params: Promise.resolve({ card: "otter", loan: "7" }) })).rejects.toMatchObject({
    digest: expect.stringMatching(/^NEXT_REDIRECT;[^;]+;\/cards\/otter;/),
  });
});

it("redirects an old Loan link to its Card on devnet", async () => {
  const { default: Loan } = await import("@/app/loan/[card]/page");
  await expect(Loan({ params: Promise.resolve({ card: "otter" }) })).rejects.toMatchObject({
    digest: expect.stringMatching(/^NEXT_REDIRECT;[^;]+;\/cards\/otter;/),
  });
});
