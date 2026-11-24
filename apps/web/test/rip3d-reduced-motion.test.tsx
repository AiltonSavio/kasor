import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { Rip3D } from "@/components/rip3d/Rip3D";

afterEach(() => vi.unstubAllGlobals());

it("starts in the plain fade when the device requests reduced motion", () => {
  vi.stubGlobal("window", {
    matchMedia: (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }),
  });
  const html = renderToStaticMarkup(
    <Rip3D
      price={50}
      card={undefined}
      accent="#ffab00"
      tickerText=""
      getSlabRect={() => undefined}
      getFloorRect={() => undefined}
      onHandOver={() => {}}
      onDone={() => {}}
    />,
  );
  expect(html).toContain('data-mode="fade"');
  expect(html).not.toContain("<canvas");
});
