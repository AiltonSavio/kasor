// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CardGrid } from "../src/components/CardGrid";
import { createRoot } from "./helpers/dataRoot";

const page = (n: number, next?: string) => ({
  items: Array.from({ length: 2 }, (_, i) => ({
    address: `c${n}-${i}`,
    name: `Card ${n}-${i}`,
    insuredValue: 10,
  })),
  nextCursor: next,
});

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

describe("What's inside loads more Cards only when the Player taps Show more", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("does not load another page when the end of the list comes into view, and does on Show more", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const observers: { cb: IntersectionObserverCallback }[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: IntersectionObserverCallback) {
          observers.push({ cb });
        }
        observe() {}
        disconnect() {}
      },
    );
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url);
      const cursor = new URL(url, "http://x").searchParams.get("cursor");
      return new Response(JSON.stringify(cursor === "p2" ? page(2, "p3") : page(1, "p2")));
    });

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<CardGrid code="eipokemon_25" view="cards" />));
    await flush();
    expect(fetched).toHaveLength(1);

    for (const o of observers)
      o.cb([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    await flush();
    expect(fetched).toHaveLength(1);

    const more = [...host.querySelectorAll("button")].find((b) => b.textContent === "Show more");
    expect(more).toBeDefined();
    await act(async () => more?.click());
    await flush();
    expect(fetched).toHaveLength(2);
    expect(host.querySelectorAll("li.grid-card")).toHaveLength(4);

    act(() => root.unmount());
    host.remove();
  });
});

describe("a machine nobody has pulled from yet", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("says there are no pulls yet, with no skeleton and no retry", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let answer: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    vi.stubGlobal("fetch", async () => {
      await gate;
      return new Response(JSON.stringify({ items: [] }));
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<CardGrid code="eionepiece_250" view="pulls" />));
    expect(host.querySelector(".sk-grid")).not.toBeNull();
    answer();
    await flush();
    expect(host.textContent).toBe("No pulls yet. Be the first to rip this pack.");
    expect(host.querySelector("button")).toBeNull();
    expect(host.querySelector(".sk-grid")).toBeNull();
    expect(host.querySelector("[role=status]")).toBeNull();
    act(() => root.unmount());
    host.remove();
  });
});

it("keeps a readable card preview after retry even if the photo and value are missing", async () => {
  const name = "2023 Pokémon Japanese Scarlet & Violet Special Illustration Rare Charizard EX PSA 10";
  const fetchPage = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({
        items: [
          { address: "a", name, image: "/broken.jpg", tier: "rare" },
          { address: "b", name: "Pikachu", insuredValue: 25.5 },
        ],
      }),
    );
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchPage);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<CardGrid code="eipokemon_25" view="cards" />));
    await flush();
    expect(host.textContent).toContain("Try again");
    await act(async () => host.querySelector("button")?.click());
    await flush();
    act(() => {
      host.querySelector("img")?.dispatchEvent(new Event("error"));
    });
    expect(host.querySelectorAll("img")).toHaveLength(0);
    expect(host.textContent).toContain(name);
    expect(host.textContent).toContain("Value unknown");
    expect(host.textContent).toContain("$25.50");
    expect(host.textContent?.match(/Image unavailable/g)).toHaveLength(2);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
