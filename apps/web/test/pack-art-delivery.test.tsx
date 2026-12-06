import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PackFace } from "../src/components/PackArt";

it("gives the selected pack priority and lets the browser pick a smaller image for its neighbours", () => {
  const src = "/packs/scene/pokemon-25.webp";
  const markup = (selected: boolean) =>
    renderToStaticMarkup(<PackFace src={src} price={25} priority={selected ? "high" : "low"} />);
  expect(markup(true)).toContain('fetchPriority="high"');
  const neighbour = markup(false);
  expect(neighbour).toContain('loading="lazy"');
  expect(neighbour).toContain('width="600"');
  expect(neighbour).toContain('height="1000"');
  expect(neighbour).toContain("300w");
});
