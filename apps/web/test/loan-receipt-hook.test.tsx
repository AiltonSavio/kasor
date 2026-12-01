// @vitest-environment happy-dom
// Ticket 46, fourth review: a Loan's borrow receipt can be saved after its screen opened (a lost answer that landed, settled here
// or in another tab). The screen reads it again then, so the borrow's Explorer link appears.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useLoanReceipt } from "../src/components/useReceipt";
import { saveLoanReceipt } from "../src/lib/receipts";

const SIG = "5pE4eF9rhgbi17Kzm2epEG7B89F1vFovQ5nBXU8ddhSf1NpHyP6CouHx4Q8PxmQFMfAWCSrijzN9uJW8paiBtMnN";
const ref = { card: "card", loanNumber: 237n };
let root: Root;
let host: HTMLDivElement;
let seen: string | undefined;
function Probe({ version }: { version?: string }) {
  seen = useLoanReceipt(ref, "borrow", version)?.signature;
  return null;
}
beforeEach(() => {
  localStorage.clear();
  seen = undefined;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("a Loan's borrow receipt on its open screen", () => {
  it("is read again when the bet it came with settles here", () => {
    act(() => root.render(<Probe />));
    expect(seen).toBeUndefined();
    saveLoanReceipt(ref, "borrow", SIG);
    act(() => root.render(<Probe version={SIG} />));
    expect(seen).toBe(SIG);
  });

  it("is read again when another tab saves it", () => {
    act(() => root.render(<Probe />));
    saveLoanReceipt(ref, "borrow", SIG);
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "card-margin:tx-borrow:card:237" }));
    });
    expect(seen).toBe(SIG);
  });
});
