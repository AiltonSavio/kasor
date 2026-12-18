// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { MintStore } from "@/components/tokens/MintStore";
import { createRoot } from "./helpers/dataRoot";

const ANA = "D5NeN4JMo5V626KzVop1qZ66HQnCEGVCdt7rCvJ6AKzD";
const PAYMENT = `${"5".repeat(87)}1`;
const MINT = "4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet: { address: ANA } }) }));
vi.mock("@/lib/data/community", () => ({ usePublicPage: () => ({ data: null }) }));
vi.mock("@/lib/data/packs", () => ({ usePackList: () => ({ packs: [] }) }));

let unmount = () => {};
afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
});

it("still shows Ana her paid, unopened Pack when the token's own details cannot be read", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const paidAt = Date.now() - 3 * 3_600_000;
  vi.stubGlobal("fetch", async (url: string) =>
    String(url).startsWith("/api/purchases?")
      ? Response.json({
          network: "devnet",
          wallet: ANA,
          seq: 7,
          purchases: [
            {
              id: "p1",
              revision: 4,
              network: "devnet",
              wallet: ANA,
              packType: "pokemon_25",
              createdAt: paidAt,
              updatedAt: paidAt,
              payment: "paid",
              signature: PAYMENT,
              chain: { seen: "finalized", error: false },
              locksWallet: false,
              overdue: true,
              stuck: { kind: "not-opened", tryUntil: paidAt + 7_200_000, refundBy: paidAt + 11_400_000 },
            },
          ],
        })
      : Response.json(
          { code: "TOKEN_READ_FAILED", error: "Kasor could not read this token." },
          { status: 500 },
        ),
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<MintStore mint={MINT} />));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  unmount = () => act(() => root.unmount());

  expect(host.querySelector(".mint-unavailable")).toBeTruthy();
  const recovery = host.querySelector(".shelf-recovery");
  expect(recovery?.textContent).toContain("could not be opened in time");
  expect(recovery?.querySelector("a")?.getAttribute("href")).toContain(PAYMENT);
  expect(recovery?.querySelector("button")).toBeNull();
});
