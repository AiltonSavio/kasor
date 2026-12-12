// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HeldCard } from "../src/components/HeldCard";
import type { Reveal } from "../src/lib/flow";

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

const page = (busy = false, message?: string) =>
  new DOMParser().parseFromString(
    renderToStaticMarkup(
      <HeldCard reveal={reveal} busy={busy} message={message} onBorrow={() => {}} onTakeBack={() => {}} />,
    ),
    "text/html",
  );

describe("a Card held by the program with nothing borrowed", () => {
  it("says what happened in the Player's words", () => {
    const screen = page();
    expect(screen.querySelector(".treasury .has-ring")).toBeTruthy();
    expect(screen.querySelector("h1")?.textContent).toBe("Your Card is held");
    expect(screen.querySelector(".subtitle")?.textContent).toBe(
      "Nothing is borrowed yet, so you owe nothing. Borrow against it now, or take it back to your wallet.",
    );
    expect(screen.body.textContent).not.toMatch(/custody|deposited/i);
  });

  it("offers to borrow against it or take it back", () => {
    const names = [...page().querySelectorAll("button")].map((b) => b.textContent);
    expect(names).toEqual(["Borrow against it", "Take it back"]);
  });

  it("names the return while it runs, and shows a refusal", () => {
    const screen = page(true, "Borrowing is not available right now.");
    expect([...screen.querySelectorAll("button")].map((b) => b.textContent)).toContain("Taking it back");
    expect(screen.querySelector('[role="alert"]')?.textContent).toBe("Borrowing is not available right now.");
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
