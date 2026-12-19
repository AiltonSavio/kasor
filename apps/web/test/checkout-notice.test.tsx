// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CheckoutNotice } from "@/components/checkout/CheckoutNotice";
import { ToastProvider } from "@/components/Toasts";
import { TokenAmount } from "@/components/TokenAmount";
import { CHANGED } from "@/lib/checkout/payment";
import { CHECKING_PAYMENT } from "@/lib/checkoutRun/words";
import { toastsShown } from "./helpers/toasts";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const say = (notice: ReactNode) =>
  act(() =>
    root.render(
      <ToastProvider>
        <CheckoutNotice notice={notice} />
      </ToastProvider>,
    ),
  );

it("says a refusal as an error toast and leaves the page alone", () => {
  say("You need $4.20 more USDC.");
  expect(toastsShown()).toEqual([{ kind: "error", text: "You need $4.20 more USDC." }]);
  expect(host.textContent).toBe("");
});

it("says changed terms as a warning toast", () => {
  say(CHANGED);
  expect(toastsShown()).toEqual([{ kind: "warning", text: CHANGED }]);
  expect(host.textContent).toBe("");
});

it("keeps a note on where the checkout is in the page, as a status", () => {
  say(CHECKING_PAYMENT);
  expect(toastsShown()).toEqual([]);
  expect(host.querySelector('[role="status"]')?.textContent).toBe(CHECKING_PAYMENT);
});

it("keeps words with a token amount drawn in them beside the choice, as a warning in the page", () => {
  say(
    <>
      This swap pays about <TokenAmount amount={3_650_000n} decimals={3} token={undefined} />.
    </>,
  );
  expect(toastsShown()).toEqual([]);
  const said = host.querySelector(".in-place");
  expect(said?.getAttribute("data-kind")).toBe("warning");
  expect(said?.textContent).toBe("This swap pays about 3,650.");
});

it("takes its toast away when the notice clears", () => {
  say(CHANGED);
  say(undefined);
  expect(toastsShown()).toEqual([]);
});
