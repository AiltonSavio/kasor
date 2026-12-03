export const RING = {
  radius: 0.58,
  centreY: -0.06,
  tiltX: 0.2,
  tiltZ: 0.06,
  speed: 0.5,
  tapePx: 64,
  segments: 36,
} as const;

export const ringAngle = (ms: number): number => ((ms / 1000) * RING.speed) % (Math.PI * 2);

export const bandHeight = (aspect: number): number => (2 * Math.PI * RING.radius) / aspect;

export const RING_PERIOD_S = (2 * Math.PI) / RING.speed;

export const RING_COLOURS = { outside: "#fdb52a", ink: "#1c1c1c", inside: "#a8710f" } as const;

export const TAPE_PX = 2048;
export const TAPE_ASPECT = TAPE_PX / RING.tapePx;

export type Tape = { canvas: HTMLCanvasElement; aspect: number };

export function drawTape(
  text: string,
  font: string,
  canvas: HTMLCanvasElement = document.createElement("canvas"),
  colours: { outside: string; ink: string } = RING_COLOURS,
): Tape {
  const h = RING.tapePx;
  canvas.width = TAPE_PX;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = colours.outside;
    g.fillRect(0, 0, TAPE_PX, h);
    g.fillStyle = colours.ink;
    let size = h * 0.44;
    g.font = `800 ${size}px ${font}`;
    const wide = g.measureText(text).width;
    if (wide > TAPE_PX) {
      size *= TAPE_PX / wide;
      g.font = `800 ${size}px ${font}`;
    }
    g.textBaseline = "middle";
    const unit = g.measureText(text).width || 1;
    const copies = Math.max(1, Math.floor(TAPE_PX / unit));
    for (let i = 0; i < copies; i++) g.fillText(text, (i * TAPE_PX) / copies, h / 2 + 1);
  }
  return { canvas, aspect: TAPE_ASPECT };
}
