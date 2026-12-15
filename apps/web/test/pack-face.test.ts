import { expect, it, vi } from "vitest";
import { POUCH_PRICES } from "@/lib/pouches";
import { pouchFace } from "@/lib/pouchFace";

it("prints every price on its Pouch, including thousands separators", () => {
  for (const price of POUCH_PRICES)
    expect(pouchFace({ price }).price.text).toBe(`$${price.toLocaleString("en-US")} PACK`);
});
it.each([
  [10, 25],
  [25, 25],
  [2500, 2500],
  [4000, 2500],
  [9999, 5000],
])("puts $%i on the $%i Pouch instead of a CSS ticket", (price, tier) => {
  const face = pouchFace({ price });
  expect(face.art).toBe(`/packs/token/mixed-${tier}.webp`);
  expect(face.plate.ink).toBe(pouchFace({ price: tier }).plate.ink);
  expect(face.price.text).toBe(`$${price.toLocaleString("en-US")} PACK`);
});

it("rejects a missing Pouch and lets the next rip retry that face", async () => {
  const { packFaceUrl } = await import("@/lib/packFace");
  const paths: string[] = [];
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      async decode() {
        paths.push(this.src);
        throw new Error("Missing Pouch");
      }
    },
  );
  try {
    const options = { price: 25, category: "Pokémon" };
    await expect(packFaceUrl(options)).rejects.toThrow("Missing Pouch");
    await expect(packFaceUrl(options)).rejects.toThrow("Missing Pouch");
    expect(paths).toEqual(["/packs/token/pokemon-25.webp", "/packs/token/pokemon-25.webp"]);
  } finally {
    vi.unstubAllGlobals();
  }
});
