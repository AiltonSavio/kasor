// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { YoursList } from "../src/components/YoursList";
import { readOwnedSort, saveOwnedSort } from "../src/lib/ownedSort";
import type { OwnedRow } from "../src/lib/yoursSections";
import { withData } from "./helpers/dataRoot";

const owned = (card: string): OwnedRow => ({ kind: "owned", card, name: card, value: 1_000_000n });

afterEach(() => sessionStorage.clear());

describe("the Owned sort's choice", () => {
  it("is newest first until the Player picks another", () => {
    expect(readOwnedSort()).toBe("newest");
  });

  it("is read back for the rest of the visit once picked", () => {
    saveOwnedSort("time-left");
    expect(readOwnedSort()).toBe("time-left");
  });

  it("falls back to newest first for a stored value it does not know", () => {
    sessionStorage.setItem("kasor:owned-sort", "oldest");
    expect(readOwnedSort()).toBe("newest");
  });
});

describe("the Owned sort control", () => {
  const page = (rows: OwnedRow[]) =>
    new DOMParser().parseFromString(
      renderToStaticMarkup(withData(<YoursList rows={rows} now={0n} />)),
      "text/html",
    );

  it("sits on the Owned heading when there are two Cards or more, with the three orders", () => {
    const select = page([owned("a"), owned("b")]).querySelector(
      'section[aria-labelledby="sec-owned"] select',
    );
    expect([...(select?.querySelectorAll("option") ?? [])].map((o) => o.textContent)).toEqual([
      "Newest first",
      "Value, high to low",
      "Time left to sell back",
    ]);
  });

  it("is not there for a single Card", () => {
    expect(page([owned("a")]).querySelector("select")).toBeNull();
  });
});
