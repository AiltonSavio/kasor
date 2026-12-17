// @vitest-environment happy-dom
import { act } from "react";
import type { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  document.documentElement.removeAttribute("data-hide");
  vi.resetModules();
});

function Nav({ useItems }: { useItems: () => { tab: string; label: string }[] }) {
  return (
    <ul>
      {useItems().map((item) => (
        <li key={item.tab}>{item.label}</li>
      ))}
    </ul>
  );
}

async function labels() {
  const { useNavItems } = await import("../src/components/useNav");
  const server = renderToString(<Nav useItems={useNavItems} />);
  const host = document.createElement("div");
  host.innerHTML = server;
  let root: ReturnType<typeof createRoot> | undefined;
  await act(async () => {
    const { hydrateRoot } = await import("react-dom/client");
    root = hydrateRoot(host, <Nav useItems={useNavItems} />);
  });
  const shown = [...host.querySelectorAll("li")].map((li) => li.textContent);
  act(() => root?.unmount());
  return { server, shown };
}

describe("the navigation on a page the Worker marked", () => {
  it("keeps the same destinations before and after hydration when perps are hidden", async () => {
    document.documentElement.setAttribute("data-hide", "perps");
    const { server, shown } = await labels();
    expect(server).toContain("Your Cards");
    expect(shown).toEqual(["Packs", "Tokens", "Your Cards", "Your communities"]);
  });

  it("has the same destinations on a page with no mark", async () => {
    expect((await labels()).shown).toEqual(["Packs", "Tokens", "Your Cards", "Your communities"]);
  });
});

function Choices({ useHidden }: { useHidden: () => string[] }) {
  return <span>{useHidden().join(" ")}</span>;
}

it("a mainnet fixture hides the same choices in its guide and footer", async () => {
  const { fixtureNetwork } = await import("../src/app/dev/devScreens");
  const { navState } = await import("../src/lib/navigation");
  const { useHidden } = await import("../src/components/useHidden");
  const { createRoot } = await import("react-dom/client");
  const host = document.createElement("div");
  const root = createRoot(host);
  const leave = navState.standFor("/", fixtureNetwork("/dev/screens/owned-mainnet"));
  try {
    await act(async () => root.render(<Choices useHidden={useHidden} />));
    expect(host.textContent).toBe("perps predictions borrow split checkout");
  } finally {
    act(() => root.unmount());
    leave();
  }
});
