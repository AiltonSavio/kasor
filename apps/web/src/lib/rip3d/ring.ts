import { tickerText } from "@/lib/ticker";

/**
 * The ticker ring: the product's band of prices as a real ring that circles the card, slightly tilted, passing behind it and
 * in front of it. The numbers here are shared by the 3D rip (WebGL) and the Reveal screen (CSS 3D), so the two agree.
 */
export const RING = {
  /** Radius, in widths of the object it circles (the slab). */
  radius: 0.62,
  /** Where the ring's centre sits down the slab, as a fraction of its height from the top. */
  centreY: 0.58,
  /** Tilt: the top leans toward the viewer (about x), and a little sideways (about z), in radians. */
  tiltX: 0.37,
  tiltZ: 0.1,
  /** How fast it orbits, radians a second. */
  speed: 0.5,
  /** The tape the prices ride on: its height in pixels, and how many panels the CSS ring is cut into. */
  tapePx: 64,
  segments: 36,
} as const;

/** The orbit angle at a moment of a shared clock, so the rip and the Reveal turn together. */
export const ringAngle = (ms: number): number => ((ms / 1000) * RING.speed) % (Math.PI * 2);

/** The band's height, in widths of the object, for a tape `aspect` wide to its height that goes round the ring once. */
export const bandHeight = (aspect: number): number => (2 * Math.PI * RING.radius) / aspect;

/** One lap of the CSS ring in seconds. */
export const RING_PERIOD_S = (2 * Math.PI) / RING.speed;

/** The prices to carry: today a static line (there is no live source yet); a live feed replaces `tickerText` and nothing else. */
export const ringText = (): string => tickerText();

/** Amber outside with dark lettering; plain darker amber on the inside, where the band's back faces the viewer. */
export const RING_COLOURS = { outside: "#fdb52a", ink: "#1c1c1c", inside: "#a8710f" } as const;

export type Tape = { canvas: HTMLCanvasElement; aspect: number };

/** The tape as a canvas: the prices repeated to fill one lap, ending exactly where they begin, so the ring has no seam. */
export function drawTape(
  text: string,
  font: string,
  colours: { outside: string; ink: string } = RING_COLOURS,
): Tape {
  const h = RING.tapePx;
  const probe = document.createElement("canvas").getContext("2d");
  let unit = 900;
  if (probe) {
    probe.font = `800 ${h * 0.44}px ${font}`;
    unit = Math.ceil(probe.measureText(text).width);
  }
  const copies = Math.max(1, Math.round(1500 / unit));
  const canvas = document.createElement("canvas");
  canvas.width = unit * copies;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = colours.outside;
    g.fillRect(0, 0, canvas.width, h);
    g.fillStyle = colours.ink;
    g.font = `800 ${h * 0.44}px ${font}`;
    g.textBaseline = "middle";
    for (let i = 0; i < copies; i++) g.fillText(text, i * unit, h / 2 + 1);
  }
  return { canvas, aspect: canvas.width / h };
}
