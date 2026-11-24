/** The camera and the one conversion the hand-over needs: the Reveal's slab, in pixels, to the slab's place in the scene. */
export const CAMERA = { fov: 35, z: 5.2 } as const;

export type Viewport = { width: number; height: number };
export type Rect = { left: number; top: number; width: number; height: number };
export type Point = { x: number; y: number; z: number };

const halfTan = () => Math.tan((CAMERA.fov * Math.PI) / 360);

/** The scene's height, in its own units, at the plane z = 0 (the plane the slab rests on). */
export const visibleHeight = (): number => 2 * CAMERA.z * halfTan();

/** The slab's centre and size, in scene units, that fills `rect` (pixels, from the top left) at z = 0. */
export function slabTarget(
  rect: Rect,
  viewport: Viewport,
): { x: number; y: number; width: number; height: number } {
  const unit = visibleHeight() / viewport.height;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  return {
    x: (cx - viewport.width / 2) * unit,
    y: (viewport.height / 2 - cy) * unit,
    width: rect.width * unit,
    height: rect.height * unit,
  };
}

/** Where a scene point lands on the screen, in pixels from the top left. The inverse of `slabTarget` at z = 0. */
export function project(p: Point, viewport: Viewport): { x: number; y: number } {
  const perUnit = viewport.height / (2 * (CAMERA.z - p.z) * halfTan());
  return { x: viewport.width / 2 + p.x * perUnit, y: viewport.height / 2 - p.y * perUnit };
}
