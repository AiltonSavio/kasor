import { expect, it, vi } from "vitest";

vi.mock("@kasor/checkout", () => ({ readCheckoutReturn: () => ({ session: "s1", status: "closed" }) }));

it("shows an unresolved swap after closing the checkout", async () => {
  const element = () => ({ textContent: "", append: () => {}, addEventListener: () => {} });
  const balance = element();
  const note = element();
  vi.stubGlobal("document", {
    getElementById: (id: string) => (id === "balance" ? balance : id === "note" ? note : element()),
    createElement: element,
  });
  vi.stubGlobal("fetch", async (path: string) =>
    Response.json(
      path === "/api/config"
        ? { balance: "1000000000" }
        : { balance: "1000000000", credited: "0", swapUnverified: true },
    ),
  );
  try {
    await import("../src/main");
    await vi.waitFor(() => expect(note.textContent).not.toBe(""));
    expect(note.textContent).toBe(
      "The swap into SOL could not be confirmed. Check your wallet; no other swap is made for this sale.",
    );
    expect(balance.textContent).toBe("$1,000.00");
  } finally {
    vi.unstubAllGlobals();
  }
});
