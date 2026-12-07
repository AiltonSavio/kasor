// @vitest-environment happy-dom
import { address } from "@solana/kit";
import { dehydrate } from "@tanstack/react-query";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LoanPortsProvider, useOpenLoan } from "../src/components/useOpenLoan";
import type { CardInfo } from "../src/lib/cardInfo";
import { cardInfoRead, cardLoanRead } from "../src/lib/data/cards";
import { newDataClient } from "../src/lib/data/client";
import { claimRead, usdcRead } from "../src/lib/data/wallet";
import { fixturePorts, manualClock } from "../src/lib/loanModel/fixtures";
import type { OpenLoan } from "../src/lib/loans";
import { createRoot, type Root } from "./helpers/dataRoot";

const CARD = "BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z";
const PLAYER = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const NOW = Date.UTC(2026, 11, 7, 12);
const loan: OpenLoan = {
  address: address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs"),
  state: "drawn",
  standard: "core",
  card: address(CARD),
  player: address(PLAYER),
  loanNumber: 1n,
  principal: 20_000_000n,
  fee: 200_000n,
  floor: 0n,
  windowEnd: BigInt(NOW / 1000 + 86_400),
  deadline: BigInt(NOW / 1000 + 86_400),
  depositedAt: BigInt(NOW / 1000 - 600),
  drawnAt: BigInt(NOW / 1000 - 600),
  recoveryAt: 0n,
};
const info: CardInfo = {
  standard: "core",
  borrowable: true,
  address: CARD,
  name: "Shanks",
  imageUrl: undefined,
  owner: undefined,
};

let root: Root;
let ports: ReturnType<typeof fixturePorts>;
let screen: ReturnType<typeof useOpenLoan>["screen"] | undefined;
function Probe() {
  screen = useOpenLoan(CARD, { viewer: PLAYER }).screen;
  return null;
}
const show = () =>
  act(async () =>
    root.render(
      <LoanPortsProvider value={ports}>
        <Probe />
      </LoanPortsProvider>,
    ),
  );

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  ports = fixturePorts({ clock: manualClock(NOW), loan, info, claim: 0n, usdc: 5_000_000n });
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("takes the Loan, the Card and the claim the Card's screen just read, instead of reading them again", async () => {
  root.client.setQueryData(cardLoanRead(CARD).queryKey, loan, { updatedAt: NOW - 300 });
  root.client.setQueryData(cardInfoRead(CARD, PLAYER).queryKey, info, { updatedAt: NOW - 300 });
  root.client.setQueryData(claimRead(PLAYER).queryKey, 0n, { updatedAt: NOW - 300 });
  await show();
  expect(ports.calls.loan).toBe(0);
  expect(ports.calls.card).toBe(0);
  expect(ports.calls.claim).toBe(0);
});

it("reads them itself when the cache has none, or only an old one", async () => {
  root.client.setQueryData(cardLoanRead(CARD).queryKey, loan, { updatedAt: NOW - 60_000 });
  await show();
  expect(ports.calls.loan).toBe(1);
  expect(ports.calls.card).toBe(1);
  expect(ports.calls.claim).toBe(1);
});

it("shows no debt or Deadline from the copy of the last visit saved on the device, however recent", async () => {
  const { restoreSavedVisit, saveVisit } = await import("../src/lib/data/savedVisit");
  const { loansRead } = await import("../src/lib/data/cards");
  // The last visit was a second ago, with this Loan on Your Cards and on its own screen.
  const last = newDataClient();
  const justNow = { updatedAt: NOW - 1000 };
  last.setQueryData(loansRead(PLAYER).queryKey, [loan], justNow);
  last.setQueryData(cardLoanRead(CARD).queryKey, loan, justNow);
  last.setQueryData(cardInfoRead(CARD, PLAYER).queryKey, info, justNow);
  last.setQueryData(claimRead(PLAYER).queryKey, 0n, justNow);
  last.setQueryData(usdcRead(PLAYER).queryKey, 5_000_000n, justNow);
  const device = new Map<string, string>();
  const store = {
    getItem: (k: string) => device.get(k) ?? null,
    setItem: (k: string, v: string) => void device.set(k, v),
    removeItem: (k: string) => void device.delete(k),
  };
  saveVisit(last, store, { version: "v", owner: PLAYER });
  // A hand-made copy holding the Loan's own record is not taken either.
  const forged = JSON.parse(device.get("kasor:saved:wallet") ?? "{}");
  forged.state.queries.push(
    ...dehydrate(last).queries.filter((q) => q.queryKey[0] === "card" && q.queryKey[2] === "loan"),
  );
  device.set(
    "kasor:saved:wallet",
    JSON.stringify(forged, (_, v) => (typeof v === "bigint" ? { $bigint: `${v}` } : v)),
  );
  restoreSavedVisit(root.client, store, { version: "v", owner: PLAYER });

  const chainLoan = ports.hold("loan");
  await show();
  expect(ports.calls.loan).toBe(1);
  expect(ports.calls.claim).toBe(1);
  expect(ports.calls.card).toBe(1);
  expect(screen?.kind).toBe("loading");

  await act(async () => chainLoan.release(loan));
  expect(screen?.kind).toBe("open");
});
