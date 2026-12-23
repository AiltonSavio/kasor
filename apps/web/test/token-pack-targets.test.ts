import { expect, it } from "vitest";
import { packTargets } from "../scripts/token-pack-targets.mjs";

const packs = [
  { code: "pokemon_25", price: 25 },
  { code: "onepiece_50", price: 50 },
  { code: "eionepiece_25", price: 25 },
];

it("targets Pack details from the shelf and buys only a listed $25 Pack", () => {
  const paths = packTargets("mint", packs, null);
  expect(paths.shelf).toBe("/tokens/mint?pack=pokemon_25");
  expect(paths.details).toBe("/tokens/mint?pack=pokemon_25&details=1");
  expect(paths.purchase).toBe("/tokens/mint?pack=eionepiece_25");
  expect(paths.split).toBeUndefined();
});

it("uses the published selection and revision for Split without substituting a higher-priced purchase", () => {
  const page = { id: "id", revision: 7, draft: { packs: ["onepiece_50"] } };
  const paths = packTargets("mint", packs, page, true);
  expect(paths.details).toBe("/tokens/mint?pack=onepiece_50&details=1");
  expect(paths.split).toBe("/packs/onepiece_50/split?token=mint&design=id.7&source=page");
  expect(paths.purchase).toBeUndefined();
  expect(packTargets("mint", packs, null, true).split).toBe(
    "/packs/pokemon_25/split?token=mint&design=none&source=page",
  );
  expect(packTargets("mint", packs, page).split).toBeUndefined();
});
