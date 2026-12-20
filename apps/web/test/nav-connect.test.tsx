// @vitest-environment happy-dom
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HeaderLinks, TabBar } from "../src/components/Navigation";
import { SiteFooter } from "../src/components/SiteFooter";
import { createRoot } from "./helpers/dataRoot";

const state = vi.hoisted(() => ({
  path: "/cards",
  wallet: undefined as { address: string } | undefined,
  restoring: false,
  openConnect: undefined as unknown as () => void,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => state.path,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ wallet: state.wallet, restoring: state.restoring, openConnect: state.openConnect }),
}));
vi.mock("../src/components/GuideProvider", () => ({
  useGuide: () => ({ openGuide: async () => "finished" }),
}));

const push = vi.fn();
const router = { push, prefetch: vi.fn() } as never;
let node: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
type Nav = "bar" | "header" | "footer";
const NAV: Record<Nav, () => React.JSX.Element> = { bar: TabBar, header: HeaderLinks, footer: SiteFooter };
const draw = (nav: Nav) => {
  const Links = NAV[nav];
  return act(async () =>
    root.render(
      <AppRouterContext.Provider value={router}>
        <Links />
      </AppRouterContext.Provider>,
    ),
  );
};
/** True when the link's own navigation went ahead (nothing stopped the click). */
const tap = (label: string) => {
  // The tab bar writes Your communities as Communities, where four tabs share the width.
  const link = [...node.querySelectorAll("a")].find(
    (a) => a.textContent === label || (label === "Your communities" && a.textContent === "Communities"),
  );
  if (!link) throw new Error(`no ${label}`);
  let went = false;
  act(() => {
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    link.addEventListener("click", (e) => e.preventDefault(), { once: true });
    const stopped = vi.spyOn(click, "preventDefault");
    link.dispatchEvent(click);
    // The listener above always stops the browser's own navigation: one call is ours, a second is the link's.
    went = stopped.mock.calls.length < 2;
  });
  return went;
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.path = "/cards";
  state.wallet = undefined;
  state.restoring = false;
  state.openConnect = vi.fn();
  push.mockClear();
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  node.remove();
  vi.unstubAllGlobals();
});

it.each(["bar", "header", "footer"] as const)(
  "with no wallet, Your communities in the %s opens the connect dialog and goes on once she connects",
  async (nav) => {
    await draw(nav);
    expect(tap("Your communities")).toBe(false);
    expect(state.openConnect).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    state.wallet = { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR" };
    await draw(nav);
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/token-pack/pages");
    await draw(nav);
    expect(push).toHaveBeenCalledTimes(1);
  },
);

it("does not take her to Your communities when she left the screen before connecting", async () => {
  await draw("bar");
  tap("Your communities");
  state.path = "/";
  await draw("bar");
  state.wallet = { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR" };
  await draw("bar");
  expect(push).not.toHaveBeenCalled();
});

it("a connected wallet goes straight there; the other tabs never ask for a wallet, even while one is restored", async () => {
  state.path = "/terms";
  state.restoring = true;
  await draw("bar");
  expect(tap("Your Cards")).toBe(true);
  expect(tap("Home")).toBe(true);
  state.restoring = false;
  state.wallet = { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR" };
  await draw("bar");
  expect(tap("Your communities")).toBe(true);
  expect(state.openConnect).not.toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
});

describe.each(["bar", "header", "footer"] as const)(
  "Your communities in the %s, tapped while the remembered wallet is still being restored",
  (nav) => {
    beforeEach(async () => {
      state.path = "/";
      state.restoring = true;
      await draw(nav);
      expect(tap("Your communities")).toBe(false);
      expect(state.openConnect).not.toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
    });

    it("goes there once the wallet comes back", async () => {
      state.restoring = false;
      state.wallet = { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR" };
      await draw(nav);
      expect(push).toHaveBeenCalledTimes(1);
      expect(push).toHaveBeenCalledWith("/token-pack/pages");
      expect(state.openConnect).not.toHaveBeenCalled();
    });

    it("opens the connect dialog when it does not come back, and goes on once she connects", async () => {
      state.restoring = false;
      await draw(nav);
      expect(state.openConnect).toHaveBeenCalledTimes(1);
      expect(push).not.toHaveBeenCalled();
      await draw(nav);
      expect(state.openConnect).toHaveBeenCalledTimes(1);
      state.wallet = { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR" };
      await draw(nav);
      expect(push).toHaveBeenCalledTimes(1);
      expect(push).toHaveBeenCalledWith("/token-pack/pages");
    });

    it("asks for nothing when she left the screen before the restore ended", async () => {
      state.path = "/cards";
      await draw(nav);
      state.restoring = false;
      await draw(nav);
      expect(state.openConnect).not.toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
    });
  },
);

it("with the bar, the header and the footer all drawn, as on every screen, one tap asks once and goes once", async () => {
  await act(async () =>
    root.render(
      <AppRouterContext.Provider value={router}>
        <HeaderLinks />
        <TabBar />
        <SiteFooter />
      </AppRouterContext.Provider>,
    ),
  );
  const footerLink = [...node.querySelectorAll("footer a")].find((a) => a.textContent === "Your communities");
  act(() =>
    footerLink?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })),
  );
  expect(state.openConnect).toHaveBeenCalledTimes(1);
  state.wallet = { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR" };
  await act(async () =>
    root.render(
      <AppRouterContext.Provider value={router}>
        <HeaderLinks />
        <TabBar />
        <SiteFooter />
      </AppRouterContext.Provider>,
    ),
  );
  expect(push).toHaveBeenCalledTimes(1);
  expect(push).toHaveBeenCalledWith("/token-pack/pages");
  expect(state.openConnect).toHaveBeenCalledTimes(1);
});

it("the footer's link to the screen she is on takes her to its top, as the tab does", async () => {
  const scrollTo = vi.fn();
  vi.stubGlobal("scrollTo", scrollTo);
  await draw("footer");
  expect(tap("Your Cards")).toBe(false);
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(tap("Home")).toBe(true);
});
