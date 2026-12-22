// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import NotFound, { metadata } from "@/app/not-found";
import { pageTitle } from "@/lib/linkPreview";
import { HOME, TOKENS } from "@/lib/routes";

vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => <header /> }));

it("a link that leads nowhere says so, and leads to Home and Tokens", () => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<NotFound />);
  expect(host.querySelector("header")).toBeTruthy();
  expect(host.querySelector("h1")?.textContent).toBe("This page isn’t here");
  const links = [...host.querySelectorAll("main a")].map((a) => [a.textContent, a.getAttribute("href")]);
  expect(links).toEqual([
    ["Back to Home", HOME],
    ["See all tokens", TOKENS],
  ]);
  // The slab's label is a picture of the code; the heading is what is read aloud.
  expect(host.querySelector(".missing-code")?.closest("[aria-hidden=true]")).toBeTruthy();
  expect(metadata.title).toBe(pageTitle("Page not found"));
});
