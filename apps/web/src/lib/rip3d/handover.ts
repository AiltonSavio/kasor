export const CAMERA = { fov: 35, z: 5.2 } as const;

export type Viewport = { width: number; height: number };
export type Rect = { left: number; top: number; width: number; height: number };
export type Point = { x: number; y: number; z: number };

const halfTan = () => Math.tan((CAMERA.fov * Math.PI) / 360);

export const visibleHeight = (): number => 2 * CAMERA.z * halfTan();

/**
 * Where the Card lands while its screen has no picture to land on: across a phone's width, and never taller than
 * three quarters of the window, so a wide window shows the whole Card.
 */
export function restingRect(viewport: Viewport, aspect: number): Rect {
  const height = Math.min((viewport.width * 0.8) / aspect, viewport.height * 0.76);
  const width = height * aspect;
  return { left: (viewport.width - width) / 2, top: viewport.height * 0.08, width, height };
}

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

export function project(p: Point, viewport: Viewport): { x: number; y: number } {
  const perUnit = viewport.height / (2 * (CAMERA.z - p.z) * halfTan());
  return { x: viewport.width / 2 + p.x * perUnit, y: viewport.height / 2 - p.y * perUnit };
}
