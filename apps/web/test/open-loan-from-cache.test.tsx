// @vitest-environment happy-dom
import { address } from "@solana/kit";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LoanPortsProvider, useOpenLoan } from "../src/components/useOpenLoan";
import type { CardInfo } from "../src/lib/cardInfo";
import { cardInfoRead, cardLoanRead } from "../src/lib/data/cards";
import { claimRead } from "../src/lib/data/wallet";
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
function Probe() {
  useOpenLoan(CARD, { viewer: PLAYER });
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
