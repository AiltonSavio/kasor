// @vitest-environment happy-dom
// Ticket 122: the footer is drawn for the network the screen shows, so a `/dev` fixture can show it as on mainnet from a
// devnet server. A mainnet footer leaves the Terms out until the operator has approved them, as the layout did.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/operator", () => ({
  TERMS_AVAILABLE_NOW: {
    network: "devnet",
    operatorName: "Operator",
    operatorEmail: "hello@example.com",
    approved: false,
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

const { SiteFooter } = await import("../src/components/SiteFooter");
const { navState } = await import("../src/lib/navigation");

let leave: (() => void) | undefined;
afterEach(() => {
  leave?.();
  leave = undefined;
  document.body.innerHTML = "";
});

function footerWords(): string {
  const host = document.createElement("div");
  document.body.append(host);
  act(() => createRoot(host).render(<SiteFooter />));
  return host.textContent ?? "";
}

describe("the footer", () => {
  it("links the Terms on devnet, whatever the operator has approved", () => {
    expect(footerWords()).toContain("Terms");
  });

  it("drawn as on mainnet, leaves the Terms out until the operator approves them", () => {
    leave = navState.standFor("/", "mainnet");
    const words = footerWords();
    expect(words).toContain("How it works");
    expect(words).not.toContain("Terms");
  });
});
