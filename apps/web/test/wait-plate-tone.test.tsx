// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { borrowWords } from "../src/components/borrowWords";
import { CardWait } from "../src/components/CardWait";

vi.mock("../src/components/CardImage", () => ({ CardImage: () => <div className="card-image" /> }));

afterEach(() => {
  document.body.innerHTML = "";
});

function plateOf(label: string) {
  const host = document.createElement("div");
  document.body.append(host);
  const choice = {
    kind: "predict",
    principal: 5_000_000n,
    minDeadline: 0n,
    title: "t",
    pick: { outcomeLabel: label, option: { label } },
  } as never;
  act(() => {
    createRoot(host).render(
      <CardWait
        borrow={borrowWords(
          { at: "done", about: { choice, owed: 5_050_000n }, result: {} },
          { walletName: "Demo wallet", now: 0 },
        )}
        card={{ address: "A", name: "Card" }}
        actions={[]}
      />,
    );
  });
  return document.querySelector(".card-wait-plate");
}

describe("the Bet placed plate", () => {
  it("is green for Up", () => {
    expect(plateOf("Up")?.className).toContain("tone-profit");
  });
  it("is red for Down", () => {
    expect(plateOf("Down")?.className).toContain("tone-loss");
  });
  it("stays brass when the outcome has no colour", () => {
    expect(plateOf("Arsenal")?.className).toContain("tone-neutral");
  });
});
