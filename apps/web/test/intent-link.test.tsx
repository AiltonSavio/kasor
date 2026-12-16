// @vitest-environment happy-dom

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { TabBar } from "../src/components/Navigation";
import { SiteFooter } from "../src/components/SiteFooter";
import { SiteHeader } from "../src/components/SiteHeader";

const router = vi.hoisted(() => ({ prefetch: vi.fn() }));
const linkProps = vi.hoisted(() => [] as { href: string; prefetch?: boolean | null }[]);
vi.mock("next/navigation", () => ({
  usePathname: () => "/predictions",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({
    href,
    prefetch,
    children,
    ...rest
  }: {
    href: string;
    prefetch?: boolean | null;
    children: React.ReactNode;
  }) => {
    linkProps.push({ href, prefetch });
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  },
}));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ wallet: undefined, restoring: false, openConnect: () => undefined }),
}));

afterEach(() => {
  router.prefetch.mockClear();
  linkProps.length = 0;
  vi.unstubAllGlobals();
});

async function render(ui: React.ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  document.body.append(node);
  await act(async () =>
    createRoot(node).render(
      <AppRouterContext.Provider value={router as never}>{ui}</AppRouterContext.Provider>,
    ),
  );
  return node;
}

it("does not fetch the other screens the tab bar, header and footer point to just because they are on screen", async () => {
  await render(
    <>
      <SiteHeader />
      <TabBar />
      <SiteFooter />
    </>,
  );
  expect(linkProps.length).toBeGreaterThan(3);
  expect(linkProps.filter((l) => l.prefetch !== false)).toEqual([]);
  expect(router.prefetch).not.toHaveBeenCalled();
});

it("fetches a tab's screen when a pointer comes over it, a finger goes down on it or it takes the keyboard's focus", async () => {
  const node = await render(<TabBar />);
  const cards = node.querySelector<HTMLAnchorElement>('a[href="/cards"]');
  const packs = node.querySelector<HTMLAnchorElement>('a[href="/"]');
  expect(node.querySelector('a[href="/predictions"]')).toBeNull();
  act(() => {
    cards?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    packs?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    cards?.focus();
  });
  expect(router.prefetch.mock.calls.map(([href]) => href)).toEqual(["/cards", "/", "/cards"]);
});

it("still draws its link where no router is mounted", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  await act(async () => createRoot(node).render(<TabBar />));
  expect(node.querySelectorAll("a")).toHaveLength(3);
});
