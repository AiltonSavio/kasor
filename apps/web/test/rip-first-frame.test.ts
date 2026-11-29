// Phone test 2026-11-26, defect 6: the first rip of a session asked "Swipe across the top to tear it open" for about seven
// seconds over an empty stage, while the 3D code and the pack's texture loaded. The prompt waits for the pack it talks about,
// the flat pack stands in until then, and the main page loads both ahead of the tap.
import { describe, expect, it } from "vitest";
import { faceKey, ripStage } from "../src/lib/rip3d/stage";

describe("what the rip shows before its 3D scene is up", () => {
  it("the flat pack, and no prompt, until the scene is ready", () => {
    expect(ripStage({ mode: "3d", sceneReady: false, hinting: true })).toMatchObject({
      flatPack: true,
      hint: false,
    });
  });
  it("the 3D pack and the prompt once it is", () => {
    expect(ripStage({ mode: "3d", sceneReady: true, hinting: true })).toMatchObject({
      flatPack: false,
      hint: true,
    });
    expect(ripStage({ mode: "3d", sceneReady: true, hinting: false })).toMatchObject({
      flatPack: false,
      hint: false,
    });
  });
  it("the plain cross-fade keeps its flat pack and has no prompt", () => {
    expect(ripStage({ mode: "fade", sceneReady: false, hinting: true })).toMatchObject({
      flatPack: true,
      hint: false,
    });
  });
});

describe("the pack's texture is drawn once per pack face", () => {
  it("is keyed by its art, price and name, so the main page's warm-up serves the rip", () => {
    expect(faceKey("/packs/pack-25.webp", 25, "Pokémon")).toBe(faceKey("/packs/pack-25.webp", 25, "Pokémon"));
    expect(faceKey("/packs/pack-25.webp", 25, "Pokémon")).not.toBe(
      faceKey("/packs/pack-25.webp", 25, "One Piece"),
    );
  });
});
