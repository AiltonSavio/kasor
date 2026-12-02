// @vitest-environment happy-dom
// Ticket 118: when the move to the Card's screen is lost, the rip says where the Card is and links to its screen. That the link
// is the browser's own (a full page load, not the stuck router) is checked in a real browser: Next's Link does not route here.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Rip3D, type Rip3DProps } from "@/components/rip3d/Rip3D";

const HREF = "/cards/7ZixAQiqezZ88PPvMk8ngFEpXppoUe8AphTKpmCaFy21";
const props = (over: Partial<Rip3DProps> = {}): Rip3DProps => ({
  price: 25,
  card: undefined,
  accent: "#ffab00",
  stage: "delivered",
  forceNoWebgl: true,
  getSlabRect: () => undefined,
  onHandOver: () => {},
  onDone: () => {},
  ...over,
});

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: false }) as unknown as MediaQueryList);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const link = () => [...host.querySelectorAll("a")].find((a) => a.textContent === "See your Card");

it("shows no link while the move to the Card's screen can still arrive", () => {
  act(() => root.render(<Rip3D {...props()} />));
  expect(link()).toBeUndefined();
});

it("says the Card is in Your Cards and links to its screen", () => {
  act(() => root.render(<Rip3D {...props({ cardHref: HREF })} />));
  expect(host.querySelector(".rip3d-line")?.textContent).toBe("Your Card is in Your Cards");
  const a = link();
  expect(a?.getAttribute("href")).toBe(HREF);
});
