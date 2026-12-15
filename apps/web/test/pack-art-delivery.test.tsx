import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PackFace } from "../src/components/PackArt";

it("gives the selected pack priority and lets the browser pick a smaller image for its neighbours", () => {
  const markup = (selected: boolean) =>
    renderToStaticMarkup(<PackFace category="Pokémon" price={25} priority={selected ? "high" : "low"} />);
  expect(markup(true)).toContain('fetchPriority="high"');
  const neighbour = markup(false);
  expect(neighbour).toContain('loading="lazy"');
  expect(neighbour).toContain('width="600"');
  expect(neighbour).toContain('height="1000"');
  expect(neighbour).toContain("/packs/small/token/pokemon-25.webp 300w, /packs/token/pokemon-25.webp 600w");
});
