import { describe, expect, it } from "vitest";
import { faceKey } from "../src/lib/packFace";
import { ripStage } from "../src/lib/rip3d/stage";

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
  it("keys the warm-up by every input to the face", () => {
    const pack = { price: 25, category: "Pokémon", sealPath: "path", sealImage: "logo", sealName: "Bonk" };
    expect(faceKey(pack)).toBe(faceKey({ ...pack }));
    for (const field of [
      { price: 50 },
      { category: "Mixed" },
      { sealPath: "other" },
      { sealImage: "other" },
      { sealName: "other" },
    ])
      expect(faceKey({ ...pack, ...field })).not.toBe(faceKey(pack));
  });
});
