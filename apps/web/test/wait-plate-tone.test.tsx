// @vitest-environment happy-dom
// QA P9: the "Bet placed" plate carries the outcome's colour, Up green and Down red, as the pills do.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CardWait } from "../src/components/CardWait";

vi.mock("../src/components/CardImage", () => ({ CardImage: () => <div className="card-image" /> }));

afterEach(() => {
  document.body.innerHTML = "";
});

function plateOf(plate: string, plateTone?: "profit" | "loss" | "neutral") {
  const host = document.createElement("div");
  document.body.append(host);
  act(() => {
    createRoot(host).render(
      <CardWait
        state={{ phase: "done" } as never}
        kind="bet"
        amount="$5"
        walletName="Demo wallet"
        card={{ address: "A", name: "Card" }}
        plate={plate}
        plateTone={plateTone}
        actions={[]}
      />,
    );
  });
  return document.querySelector(".card-wait-plate");
}

describe("the Bet placed plate", () => {
  it("is green for Up", () => {
    expect(plateOf("Up · $5", "profit")?.className).toContain("tone-profit");
  });
  it("is red for Down", () => {
    expect(plateOf("Down · $5", "loss")?.className).toContain("tone-loss");
  });
  it("stays brass when the outcome has no colour", () => {
    expect(plateOf("Arsenal · $5")?.className).toContain("tone-neutral");
  });
});
