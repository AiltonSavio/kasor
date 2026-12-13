// @vitest-environment happy-dom
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { YoursReturn } from "../src/components/YoursReturn";
import { createRoot } from "./helpers/dataRoot";

const cards = ["heron", "otter", "fox"];
const list = (shown: string[]) => (
  <ul>
    {shown.map((c) => (
      <li key={c}>
        <a data-yours-card="" href={`/cards/${c}`}>
          {c}
        </a>
      </li>
    ))}
  </ul>
);

afterEach(() => {
  sessionStorage.clear();
  document.body.innerHTML = "";
});

it("remembers which Card Carla opened and where it stood on her screen", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  flushSync(() => root.render(<YoursReturn wallet="Carla">{list(cards)}</YoursReturn>));
  const otter = host.querySelector<HTMLAnchorElement>('a[href="/cards/otter"]');
  otter?.addEventListener("click", (e) => e.preventDefault());
  otter?.click();
  expect(JSON.parse(sessionStorage.getItem("kasor:collection:Carla") ?? "null")).toMatchObject({
    href: "/cards/otter",
    top: expect.any(Number),
  });
  root.unmount();
});

it("on her way back, focuses that Card and scrolls it to where it stood, once its link is drawn", async () => {
  sessionStorage.setItem("kasor:collection:Carla", JSON.stringify({ href: "/cards/fox", top: 120 }));
  const scroll = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  flushSync(() => root.render(<YoursReturn wallet="Carla">{list(["heron"])}</YoursReturn>));
  await new Promise(requestAnimationFrame);
  expect(scroll).not.toHaveBeenCalled();
  flushSync(() => root.render(<YoursReturn wallet="Carla">{list(cards)}</YoursReturn>));
  await vi.waitFor(() => expect(document.activeElement?.getAttribute("href")).toBe("/cards/fox"));
  expect(scroll).toHaveBeenCalledTimes(1);
  expect(sessionStorage.getItem("kasor:collection:Carla")).toBeNull();
  root.unmount();
});

it("scrolls by where the Card stands on the page, not where its entrance animation has moved it for now", async () => {
  sessionStorage.setItem("kasor:collection:Carla", JSON.stringify({ href: "/cards/fox", top: 120 }));
  const scroll = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  flushSync(() => root.render(<YoursReturn wallet="Carla">{list(cards)}</YoursReturn>));
  const fox = host.querySelector<HTMLAnchorElement>('a[href="/cards/fox"]');
  if (!fox?.parentElement) throw new Error("no fox");
  fox.parentElement.style.transform = "translateY(8px)";
  fox.getBoundingClientRect = () => ({ top: 308 }) as DOMRect;
  await vi.waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
  expect(scroll).toHaveBeenCalledWith({ top: 180, behavior: "instant" });
  root.unmount();
});
