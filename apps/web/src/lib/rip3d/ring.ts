import { SEAL_EDGE, SEAL_K, SEAL_VIEW } from "../seal";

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

/** A ribbon ready to print: its words, and its mark loaded (a token's picture) or Kasor's seal. */
export type TapeContent = { key: string; text: string; mark?: "kasor" | CanvasImageSource };

const DOT = "·";

/** Kasor's seal in the tape's ink, its K cut in the tape's colour, `size` across with its left edge at `x`. */
function printSeal(g: CanvasRenderingContext2D, x: number, y: number, size: number, colours: TapeColours) {
  g.save();
  g.translate(x, y - size / 2);
  g.scale(size / SEAL_VIEW, size / SEAL_VIEW);
  g.fillStyle = colours.ink;
  g.fill(new Path2D(SEAL_EDGE));
  g.fillStyle = colours.outside;
  g.fill(new Path2D(SEAL_K));
  g.restore();
}

/** A token's picture cut to a disc, `size` across with its left edge at `x`. */
function printMark(
  g: CanvasRenderingContext2D,
  image: CanvasImageSource,
  x: number,
  y: number,
  size: number,
) {
  g.save();
  g.beginPath();
  g.arc(x + size / 2, y, size / 2, 0, Math.PI * 2);
  g.clip();
  g.drawImage(image, x, y - size / 2, size, size);
  g.restore();
}

type TapeColours = { outside: string; ink: string };

/** The yellow tape: `content` printed as often as it fits across, each copy its mark, its words and a dot. */
export function drawTape(
  content: TapeContent | undefined,
  font: string,
  canvas: HTMLCanvasElement = document.createElement("canvas"),
  colours: TapeColours = RING_COLOURS,
): Tape {
  const h = RING.tapePx;
  canvas.width = TAPE_PX;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (!g) return { canvas, aspect: TAPE_ASPECT };
  g.fillStyle = colours.outside;
  g.fillRect(0, 0, TAPE_PX, h);
  if (!content) return { canvas, aspect: TAPE_ASPECT };
  g.fillStyle = colours.ink;
  g.textBaseline = "middle";
  let size = h * 0.44;
  const unitAt = (s: number) => {
    g.font = `800 ${s}px ${font}`;
    const gap = s * 0.5;
    const markSize = content.mark ? s * 1.35 : 0;
    const mark = content.mark ? markSize + gap : 0;
    const words = g.measureText(content.text).width;
    const dot = g.measureText(DOT).width;
    return { gap, markSize, mark, words, width: mark + words + gap + dot + gap };
  };
  let unit = unitAt(size);
  if (unit.width > TAPE_PX) {
    size *= TAPE_PX / unit.width;
    unit = unitAt(size);
  }
  const y = h / 2 + 1;
  const copies = Math.max(1, Math.floor(TAPE_PX / unit.width));
  for (let i = 0; i < copies; i++) {
    const x = (i * TAPE_PX) / copies;
    if (content.mark === "kasor") printSeal(g, x, y, unit.markSize, colours);
    else if (content.mark) printMark(g, content.mark, x, y, unit.markSize);
    g.fillStyle = colours.ink;
    g.fillText(content.text, x + unit.mark, y);
    g.fillText(DOT, x + unit.mark + unit.words + unit.gap, y);
  }
  return { canvas, aspect: TAPE_ASPECT };
}
