// @vitest-environment happy-dom
import { flushSync } from "react-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { YoursCollection } from "../src/components/YoursCollection";
import { SPEC_LIMITS } from "../src/lib/borrow";
import { betRow, longRow, owned, shortRow } from "./fixtures/yours-rows";
import { createRoot, withData } from "./helpers/dataRoot";

const now = 1800000000n;
const eligible = { ...owned, borrowable: true, windowEndsAt: new Date(Number(now + 86400n) * 1000) };
const expired = { ...eligible, card: "expired", windowEndsAt: new Date(Number(now) * 1000) };
const collection = (enabled: boolean) =>
  new DOMParser().parseFromString(
    renderToStaticMarkup(
      withData(
        <YoursCollection
          rows={[
            longRow,
            eligible,
            expired,
            { ...eligible, card: "blocked", borrowable: false },
            { ...eligible, card: "small", value: 1n },
          ]}
          now={now}
          limits={enabled ? SPEC_LIMITS : undefined}
        />,
      ),
    ),
    "text/html",
  );

it("keeps obligations in the fan with Borrow off and lists expired, unsupported and undersized Cards once", () => {
  for (const enabled of [true, false]) {
    const doc = collection(enabled);
    expect(doc.querySelector('[aria-label="Next Card"]') !== null).toBe(enabled);
    expect(doc.querySelector(".collection-fan a")?.getAttribute("href")).toBe(`/cards/${longRow.card}`);
    expect([...doc.querySelectorAll(".yours-section a")].map((a) => a.getAttribute("href")).sort()).toEqual(
      [
        "/cards/expired",
        "/cards/blocked",
        "/cards/small",
        ...(enabled ? [] : [`/cards/${eligible.card}`]),
      ].sort(),
    );
  }
});

it("keeps the selected Card through a delayed reorder and moves it to Owned when time runs out", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const draw = (time: bigint, reverse = false) => {
    const rows = [longRow, eligible];
    flushSync(() =>
      root.render(
        <YoursCollection
          rows={reverse ? rows.reverse() : rows}
          now={time}
          limits={SPEC_LIMITS}
          runs={[{ cards: [longRow.card, eligible.card] }]}
        />,
      ),
    );
  };
  try {
    draw(now);
    flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="Next Card"]')?.click());
    draw(now + 1n, true);
    expect(host.querySelector(".collection-fan a")?.getAttribute("href")).toBe(`/cards/${eligible.card}`);
    expect(host.querySelectorAll(".yours-run a")).toHaveLength(0);
    draw(now + 86400n);
    expect(host.querySelector(".collection-fan a")?.getAttribute("href")).toBe(`/cards/${longRow.card}`);
    expect(host.querySelectorAll(".yours-run a")).toHaveLength(1);
    flushSync(() => root.render(<YoursCollection rows={[expired]} now={now} limits={SPEC_LIMITS} />));
    expect(host.querySelector(".collection-fan")).toBeNull();
    expect(host.querySelectorAll(".yours-row")).toHaveLength(1);
  } finally {
    root.unmount();
  }
});

it("returns to the inspected Card when delayed limits move it from Owned into the fan", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const draw = (loading: boolean) =>
    flushSync(() =>
      root.render(
        <YoursCollection
          wallet="Ana"
          rows={[longRow, eligible]}
          now={now}
          checking={loading}
          limits={loading ? undefined : SPEC_LIMITS}
        />,
      ),
    );
  try {
    sessionStorage.setItem(
      "kasor:collection:Ana",
      JSON.stringify({ href: `/cards/${eligible.card}`, chosen: longRow.card, top: 0 }),
    );
    draw(true);
    await new Promise(requestAnimationFrame);
    draw(false);
    await vi.waitFor(() =>
      expect(document.activeElement?.getAttribute("href")).toBe(`/cards/${eligible.card}`),
    );
    expect(host.querySelector(".collection-fan a")?.getAttribute("href")).toBe(`/cards/${eligible.card}`);
    expect(document.activeElement).toBe(host.querySelector(".collection-fan a"));
  } finally {
    root.unmount();
    host.remove();
  }
});

it("moves a neighboring slab into the center with the arrow keys and keeps a single inspection link", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(
        <YoursCollection
          rows={[
            longRow,
            eligible,
            { ...eligible, card: "fox" },
            { ...eligible, card: "whale" },
            { ...eligible, card: "beetle" },
          ]}
          now={now}
          limits={SPEC_LIMITS}
        />,
      ),
    );
    const link = host.querySelector(".collection-fan a");
    expect(host.querySelectorAll(".collection-fan a")).toHaveLength(1);
    expect(host.querySelectorAll(".collection-fan [data-offset]")).toHaveLength(5);
    flushSync(() => link?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(link?.getAttribute("href")).toBe(`/cards/${eligible.card}`);
    expect(host.querySelector(".collection-fan [data-offset='0'] [data-vt-hero]")).toBeTruthy();
    flushSync(() => link?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    expect(link?.getAttribute("href")).toBe(`/cards/${longRow.card}`);
  } finally {
    root.unmount();
  }
});

it("chooses a Card in a modal and returns to the fan", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(<YoursCollection rows={[longRow, eligible]} now={now} limits={SPEC_LIMITS} />),
    );
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Choose a Card"]');
    expect(trigger?.getAttribute("aria-haspopup")).toBe("dialog");
    flushSync(() => trigger?.click());
    const dialog = host.querySelector<HTMLDialogElement>('dialog[aria-label="Choose a Card"]');
    expect(dialog?.open).toBe(true);
    const options = dialog?.querySelectorAll<HTMLButtonElement>(".fan-choice");
    expect(options).toHaveLength(2);
    expect(options?.[0]?.getAttribute("aria-current")).toBe("true");
    flushSync(() => options?.[1]?.click());
    expect(dialog?.open).toBe(false);
    expect(host.querySelector(".collection-fan a")?.getAttribute("href")).toBe(`/cards/${eligible.card}`);
  } finally {
    root.unmount();
    host.remove();
  }
});

it("shows only passed deadlines and brings the chosen Card forward", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(
        <YoursCollection
          rows={[longRow, shortRow, { ...betRow, deadline: now + 1n }, eligible]}
          now={now}
          limits={SPEC_LIMITS}
        />,
      ),
    );
    const trigger = host.querySelector<HTMLButtonElement>(".collection-shortcuts button");
    expect(trigger?.textContent).toContain("2 deadlines passed");
    flushSync(() => trigger?.click());
    const dialog = host.querySelector<HTMLDialogElement>("dialog[open]");
    expect(dialog?.getAttribute("aria-label")).toBe("Deadlines passed");
    const choices = dialog?.querySelectorAll<HTMLButtonElement>(".fan-choice");
    expect(choices).toHaveLength(2);
    expect(choices?.[0]?.textContent).toContain(longRow.name);
    expect(choices?.[1]?.textContent).toContain(shortRow.name);
    flushSync(() => choices?.[1]?.click());
    expect(dialog?.open).toBe(false);
    expect(host.querySelector(".collection-fan a")?.getAttribute("href")).toBe(`/cards/${shortRow.card}`);
  } finally {
    root.unmount();
    host.remove();
  }
});
