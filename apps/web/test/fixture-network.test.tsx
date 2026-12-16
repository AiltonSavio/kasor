// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import Checkout from "@/app/dev/checkout/[state]/page";
import { CHECKOUT_FIXTURES } from "@/app/dev/checkout/fixtures";
import Forfeit from "@/app/dev/forfeit/[state]/page";

const app = vi.hoisted(() => ({ network: "devnet" }));
vi.mock("@/lib/config", async (actual) => ({
  ...(await actual<typeof import("@/lib/config")>()),
  get NETWORK() {
    return app.network;
  },
}));
vi.mock("@/components/checkout/CheckoutView", () => ({
  CheckoutView: ({ network }: { network: string }) => <div>{network}</div>,
}));
vi.mock("@/components/TokenPaySheet", () => ({ TokenPaySheet: () => null }));
vi.mock("@/app/dev/FixtureLoan", () => ({ FixtureLoan: () => <div>Loan fixture</div> }));

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
afterEach(() => {
  app.network = "devnet";
});

function params(state: string) {
  const value = { state };
  return Object.assign(Promise.resolve(value), { status: "fulfilled", value });
}

it.each(Object.entries(CHECKOUT_FIXTURES))(
  "devnet renders checkout fixture %s on its depicted network",
  (state, fixture) => {
    expect(renderToStaticMarkup(<Checkout params={params(state)} />)).toContain(fixture.network ?? "devnet");
  },
);

it.each(["packs", "packs-token"])("mainnet refuses checkout fixture %s", (state) => {
  app.network = "mainnet";
  expect(() => renderToStaticMarkup(<Checkout params={params(state)} />)).toThrow(
    /NEXT_HTTP_ERROR_FALLBACK;404/,
  );
});

async function loan(state: string) {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Forfeit params={params(state)} />));
    return host.textContent;
  } finally {
    act(() => root.unmount());
  }
}

it("devnet renders phoenix-open", async () => {
  expect(await loan("phoenix-open")).toBe("Loan fixture");
});

it("mainnet refuses phoenix-open", async () => {
  app.network = "mainnet";
  await expect(loan("phoenix-open")).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
});
