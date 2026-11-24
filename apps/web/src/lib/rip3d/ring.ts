import type { Phase } from "./timeline";

/**
 * The ticker ring: the product's band of prices as a real ring that circles the card, slightly tilted, passing behind it and
 * in front of it on the face-up Reveal.
 */
export const RING = {
  /** Radius, in widths of the object it circles (the slab). */
  radius: 0.58,
  /** Where the ring's centre sits, as a fraction of the slab's height down from its top: negative is above it, so the ring is
   * a crown round the label end, its near arc across the very top edge and never over the art. */
  centreY: -0.06,
  /** Tilt: the top leans a little toward the viewer (about x), and a little sideways (about z), in radians. */
  tiltX: 0.2,
  tiltZ: 0.06,
  /** How fast it orbits, radians a second. */
  speed: 0.5,
  /** The tape the prices ride on: its height in pixels, and how many panels the CSS ring is cut into. */
  tapePx: 64,
  segments: 36,
} as const;

/** The live tape winds once around the rising slab. Its ends meet as the card turns face up. */
export function slabOrbit(phase: Phase, t: number) {
  const ease = (value: number) => {
    const k = Math.max(0, Math.min(1, value));
    return k * k * (3 - 2 * k);
  };
  const visible = phase === "rise" || phase === "details" || phase === "flip" || phase === "done";
  const sweep = phase === "rise" ? ease((t - 0.03) / 0.66) : Number(visible);
  const lift = phase === "done" ? 1 : phase === "flip" ? ease((t - 0.5) / 0.5) : 0;
  return { sweep, centreY: RING.centreY + (0.43 - RING.centreY) * (1 - lift), span: 0.28 * (1 - lift) };
}

/** The orbit angle at a moment of a shared clock, so the rip and the Reveal turn together. */
export const ringAngle = (ms: number): number => ((ms / 1000) * RING.speed) % (Math.PI * 2);

/** The band's height, in widths of the object, for a tape `aspect` wide to its height that goes round the ring once. */
export const bandHeight = (aspect: number): number => (2 * Math.PI * RING.radius) / aspect;

/** One lap of the CSS ring in seconds. */
export const RING_PERIOD_S = (2 * Math.PI) / RING.speed;

/** Amber outside with dark lettering; plain darker amber on the inside, where the band's back faces the viewer. */
export const RING_COLOURS = { outside: "#fdb52a", ink: "#1c1c1c", inside: "#a8710f" } as const;

/** The tape is always this wide, so the band's proportions never change when the prices do. */
export const TAPE_PX = 2048;
export const TAPE_ASPECT = TAPE_PX / RING.tapePx;

export type Tape = { canvas: HTMLCanvasElement; aspect: number };

/**
 * Draws the tape: the line repeated to fill one lap, the copies spaced evenly so the last ends where the first begins and the
 * ring has no seam. Into `canvas` when given (so a texture can be redrawn in place when the prices change).
 */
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
