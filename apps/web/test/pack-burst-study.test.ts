import * as T from "three";
import { expect, it } from "vitest";
import { openings, pose } from "@/app/dev/rip3d/choreography";
import { direct } from "@/app/dev/rip3d/direction";
import { FoilBurst } from "@/components/rip3d/foil-burst";
import { sheetMesh } from "@/components/rip3d/rip-scene";
import { CAMERA } from "@/lib/rip3d/handover";
import { buildGrid, POUCH, restState, writeSheet } from "@/lib/rip3d/pouch";
import { PACK_REST } from "@/lib/rip3d/stage";
import { BURST_MS, FIRST_DETAIL_MS, SETTLE_MS } from "@/lib/rip3d/timeline";

it.each(openings)("%s follows the swipe, holds the Card, then hands off at the original pose", (mode) => {
  const at = (ms: number) => pose(mode, ms, 1, 1);
  expect(pose(mode, 0, 0, 1).roll).toBe(0);
  expect(pose(mode, 0, 0.6, -1).roll).toBeCloseTo(-pose(mode, 0, 0.6, 1).roll);
  expect(Math.abs(pose(mode, 0, 0.6, 1).roll)).toBeGreaterThan(0.04);
  expect(at(BURST_MS - 1).release).toBe(0);
  expect(at(BURST_MS + 320).release).toBeGreaterThan(0.2);
  expect(at(SETTLE_MS).card).toEqual({ x: 0, y: -0.2, z: 0.5, width: 0.88, pitch: 0, yaw: 0, roll: 0 });
  expect(at(FIRST_DETAIL_MS).effects).toBe(0);
});

it("changes the Pack's motion through the wind-up, before anything flies away", () => {
  for (const ms of [350, 900, 1500, 2050]) {
    const poses = openings.map((mode) => pose(mode, ms, 1, 1));
    for (const [i, a] of poses.entries())
      for (const b of poses.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z, a.yaw - b.yaw, a.roll - b.roll)).toBeGreaterThan(
          0.2,
        );
      }
  }
});

it("keeps the Helix Card behind the spiralling foil as it breaks apart", () => {
  // Keep the glass behind the point of impact until the spinning fragments clear.
  for (const side of [-1, 1]) {
    for (let ms = BURST_MS; ms <= BURST_MS + 420; ms += 30) {
      const { card, z } = pose("helix", ms, 1, side);
      const nearest =
        card.z +
        card.width * (0.5 * Math.abs(Math.sin(card.yaw)) + 0.8 * Math.abs(Math.sin(card.pitch)) + 0.06);
      expect(nearest).toBeLessThan(z - 0.15);
    }
  }
});

function fixture(mode: (typeof openings)[number]) {
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(CAMERA.fov, 1440 / 900, 0.1, 120);
  camera.position.z = CAMERA.z;
  camera.updateMatrixWorld();
  const pack = new T.Group();
  scene.add(pack);
  pack.scale.setScalar(PACK_REST.scale);
  const sheet = (face: 1 | -1) => {
    const grid = buildGrid(28, 44, 0, POUCH.tearV, face === -1);
    const { mesh, positions } = sheetMesh(grid, new T.MeshStandardMaterial());
    writeSheet(grid, face, { ...restState(), front: 1 }, positions);
    pack.add(mesh);
    return mesh;
  };
  const fragments = new FoilBurst(new T.MeshStandardMaterial(), new T.Texture());
  pack.add(fragments.group);
  const frame = direct(mode)({
    fragments,
    scene,
    camera,
    pack,
    front: sheet(1),
    back: sheet(-1),
    accent: new T.Color(),
  });
  return { scene, frame, camera, pack, fragments };
}

it.each(openings)("%s explodes from the charged Pack only when the Card is available", (mode) => {
  const { frame, fragments, pack } = fixture(mode);
  const pieces = fragments.group;
  frame(BURST_MS - 1, 1, 1, 2);
  expect(pieces.visible).toBe(false);
  const origin = pack.position.clone();
  frame(BURST_MS + 100, 1, 1, 2.1);
  expect(pieces.visible).toBe(true);
  expect(pieces.position.distanceTo(origin)).toBeLessThan(0.005);
  expect(pieces.children.length).toBeGreaterThanOrEqual(10);
  for (const anchor of pieces.children) {
    expect(anchor.children[0]?.position.length()).toBeGreaterThan(0.28);
  }
  frame(SETTLE_MS, 1, 1, 3);
  expect(pieces.visible).toBe(false);
});

it("clears both Bloom halves before hiding the Pack on a wide screen", () => {
  const { frame, pack, camera } = fixture("bloom");
  frame(BURST_MS + 620, 1, 1, 3);
  pack.updateMatrixWorld();
  const halves = pack.children.filter((part): part is T.Mesh => part instanceof T.Mesh && part.visible);
  expect(halves).toHaveLength(4);
  for (const { geometry, matrixWorld } of halves) {
    const point = new T.Vector3();
    let nearest = Infinity;
    for (const i of geometry.getIndex()?.array ?? []) {
      point
        .fromBufferAttribute(geometry.getAttribute("position"), i)
        .applyMatrix4(matrixWorld)
        .project(camera);
      nearest = Math.min(nearest, Math.abs(point.x));
    }
    expect(nearest).toBeGreaterThan(1);
    expect(Number.isFinite(nearest)).toBe(true);
  }
});
