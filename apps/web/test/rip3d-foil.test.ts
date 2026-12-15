import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { foilMaterial } from "@/components/rip3d/pack-mesh";
import { RipScene } from "@/components/rip3d/rip-scene";

import { printedFoil } from "@/lib/rip3d/foil";

function print(...colours: number[]) {
  const pixels = colours.flatMap((rgb) => [rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255]);
  return new THREE.DataTexture(new Uint8Array(pixels), colours.length, 1);
}

describe("one glossy finish across the printed Pouch", () => {
  it("one channel step across either brightness or saturation boundary cannot split the finish", () => {
    const reference = printedFoil(print(0));
    for (const colour of [0x6e0000, 0x6f0000, 0xc86464, 0xc86364]) {
      const sheet = printedFoil(print(colour));
      expect(sheet.roughness).toBe(reference.roughness);
      expect(sheet.metalness).toBe(reference.metalness);
    }
  });

  it("keeps the rainbow, gold on black, teal, and arbitrary logo ink glossy without a mirror finish", () => {
    const rainbow = print(0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff);
    for (const art of [rainbow, print(0, 0xffd700), print(0x008080, 0xfaffff), print(0xff00aa, 0xfbf6e6)]) {
      for (const fades of [false, true]) {
        const sheet = foilMaterial(art, fades);
        expect(sheet.map).toBe(art);
        expect(sheet.emissiveMap).toBe(art);
        expect(sheet.roughnessMap).toBeNull();
        expect(sheet.metalnessMap).toBeNull();
        expect(sheet.roughness).toBeGreaterThanOrEqual(0.35);
        expect(sheet.roughness).toBeLessThanOrEqual(0.48);
        expect(sheet.metalness).toBeGreaterThanOrEqual(0.15);
        expect(sheet.metalness).toBeLessThanOrEqual(0.35);
        expect(sheet.envMapIntensity).toBeGreaterThanOrEqual(0.25);
      }
    }
  });
});

it("the scene keeps the same finish on the front, back and peeling strip", () => {
  const art = print(0xff0000, 0x00ff00, 0x0000ff);
  const studio = new THREE.WebGLCubeRenderTarget(1);
  const pmrem = vi.spyOn(THREE.PMREMGenerator.prototype, "fromScene").mockReturnValue(studio);
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
  const sheets: THREE.MeshStandardMaterial[] = [];
  const renderer = {
    getScissorTest: () => false,
    setScissorTest: vi.fn(),
    setScissor: vi.fn(),
    render(scene: THREE.Scene) {
      scene.traverse((object) => {
        if (
          object instanceof THREE.Mesh &&
          object.material.emissiveMap === art &&
          object.geometry.getAttribute("position").usage === THREE.DynamicDrawUsage
        )
          sheets.push(object.material);
      });
    },
    setClearColor: vi.fn(),
    getPixelRatio: () => 1,
  } as unknown as THREE.WebGLRenderer;
  let scene: RipScene | undefined;
  try {
    scene = new RipScene({
      renderer,
      width: 390,
      height: 844,
      accent: "#ffffff",
      textures: { packFront: art, packBack: art },
    });
    const finish = foilMaterial(art);
    expect(sheets).toHaveLength(3);
    for (const sheet of sheets) {
      expect(sheet.metalnessMap).toBeNull();
      expect(sheet.roughnessMap).toBeNull();
      expect(sheet.metalness).toBe(finish.metalness);
      expect(sheet.roughness).toBe(finish.roughness);
      expect(sheet.envMap).toBe(studio.texture);
      expect(sheet.bumpMap).toBeTruthy();
    }
  } finally {
    scene?.dispose();
    pmrem.mockRestore();
    vi.unstubAllGlobals();
  }
});
