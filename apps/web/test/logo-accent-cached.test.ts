// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KASOR_GOLD, readLogoAccent } from "@/lib/tokenAccent";

const LOGO = "https://coin-images.coingecko.com/coins/images/52622/large/pengu.png";

beforeEach(() => {
  // The browser holds the logo as a plain <img> cached it: every read of that address for a canvas is refused.
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      crossOrigin = "";
      decode() {
        return this.src.startsWith("blob:") ? Promise.resolve() : Promise.reject(new Error("no CORS"));
      }
    },
  );
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:logo", revokeObjectURL: () => {} }));
  const data = Uint8ClampedArray.from(
    { length: 32 * 32 * 4 },
    (_, i) => [136, 172, 241, 255][i % 4] as number,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: () => {},
    getImageData: () => ({ data }),
  } as unknown as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("reads a logo's colour when the cached copy cannot be read, by asking for it afresh", async () => {
  const fetched = vi.fn(async () => new Response(new Blob(["logo"])));
  vi.stubGlobal("fetch", fetched);
  expect(await readLogoAccent(LOGO)).toMatchObject({ accent: "#88acf1", fromLogo: true });
  expect(fetched).toHaveBeenCalledWith(LOGO, expect.objectContaining({ cache: "reload" }));
});

it("keeps Kasor's gold when the logo's host refuses the fresh read too", async () => {
  vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("Failed to fetch")));
  expect(await readLogoAccent(LOGO)).toMatchObject({ accent: KASOR_GOLD, fromLogo: false });
});
