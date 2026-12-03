// @vitest-environment happy-dom
import { act } from "react";
import type { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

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
  it("drops Predictions once the app has read the mark; the server's HTML still holds it for the CSS to hide", async () => {
    document.documentElement.setAttribute("data-hide", "predictions");
    const { server, shown } = await labels();
    expect(server).toContain("Predictions");
    expect(shown).toEqual(["Packs", "Your Cards"]);
  });

  it("keeps Predictions on a page with no mark", async () => {
    expect((await labels()).shown).toEqual(["Packs", "Predictions", "Your Cards"]);
  });
});

describe("the stylesheet", () => {
  it("hides the marked page's links to Predictions and its markets before the app has run", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(`${process.cwd()}/src/app/globals.css`, "utf8");
    expect(css).toMatch(
      /html\[data-hide~="predictions"\] a\[href="\/predictions"\],\s*html\[data-hide~="predictions"\] \[data-offer="predictions"\],\s*html\[data-hide~="predictions"\] \.home-markets \{\s*display: none;/,
    );
  });
});
