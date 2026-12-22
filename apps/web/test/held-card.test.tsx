// @vitest-environment happy-dom
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HeldCard } from "../src/components/HeldCard";
import type { Reveal } from "../src/lib/flow";
import { TIERS } from "../src/lib/rarity";
import { createRoot } from "./helpers/dataRoot";
import { errorsShown } from "./helpers/toasts";

const reveal: Reveal = {
  packType: "pokemon_25",
  buyback: 23_800_000n,
  buybackEndsAt: undefined,
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Litwick",
    imageUrl: "",
    insuredValue: 28,
    rarity: "Common",
  },
};

const page = (busy = false, reason?: string) =>
  new DOMParser().parseFromString(
    renderToStaticMarkup(
      <HeldCard reveal={reveal} busy={busy} reason={reason} onBorrow={() => {}} onTakeBack={() => {}} />,
    ),
    "text/html",
  );

describe("a Card held by the program with nothing borrowed", () => {
  it("says what happened in the Player's words", () => {
    const screen = page();
    expect(screen.querySelector(".treasury .has-ring")).toBeTruthy();
    expect(screen.querySelector("h1")?.textContent).toBe("Litwick");
    expect(screen.querySelector(".held-state")?.textContent).toBe("Common · Your Card is held");
    expect(screen.querySelector(".subtitle")?.textContent).toBe(
      "Nothing is borrowed yet, so you owe nothing.",
    );
  });

  it("stands in its rarity's own light", () => {
    const screen = page();
    expect(screen.querySelector(".card-lit")?.getAttribute("style")).toContain(TIERS.common.colour);
    expect(screen.body.textContent).not.toMatch(/custody|deposited/i);
  });

  it("offers to borrow against it or take it back", () => {
    const names = [...page().querySelectorAll("button")].map((b) => b.textContent);
    expect(names).toEqual(["Borrow against it", "Take it back"]);
  });

  it("names the return while it runs, and shows a refusal", () => {
    const screen = page(true);
    expect([...screen.querySelectorAll("button")].map((b) => b.textContent)).toContain("Taking it back");
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    act(() =>
      root.render(
        <HeldCard
          reveal={reveal}
          busy
          refusal="Borrowing is not available right now."
          onBorrow={() => {}}
          onTakeBack={() => {}}
        />,
      ),
    );
    expect(errorsShown()).toEqual(["Borrowing is not available right now."]);
    act(() => root.unmount());
  });

  it("keeps the reason Borrow is not offered in the page, beside the buttons", () => {
    const why = page(false, "Borrowing is unavailable. You can take your Card back.").querySelector(
      '.action-bar .in-place[data-because="disabled"]',
    );
    expect(why?.textContent).toBe("Borrowing is unavailable. You can take your Card back.");
  });
});

it("names a held Card without artwork and preserves Take back when its offer has expired", () => {
  const markup = renderToStaticMarkup(
    <HeldCard
      reveal={{ ...reveal, buybackEndsAt: new Date(0) }}
      busy={false}
      onBorrow={() => {}}
      onTakeBack={() => {}}
    />,
  );
  const view = new DOMParser().parseFromString(markup, "text/html");
  expect(view.body.textContent).toContain("Litwick");
  expect(view.body.textContent).toContain("Window closed");
  expect([...view.querySelectorAll("button:not(:disabled)")].map((b) => b.textContent)).toEqual([
    "Take it back",
  ]);
});
