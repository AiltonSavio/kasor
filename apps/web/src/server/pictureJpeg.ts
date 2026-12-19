import { encode } from "jpeg-js";

/**
 * The JPEG quality a link preview's picture is sent at. At 85 the text and the Pouch art match the PNG at 100%, and
 * the picture is about a quarter of WhatsApp's reported 300 KB limit (ticket 371).
 */
export const PICTURE_QUALITY = 85;

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const RGBA = 6;

/** A PNG's pixels as 8-bit RGBA, the only kind the picture's renderer writes: non-interlaced, 8 bits, RGBA. */
async function rgbaOf(
  png: Uint8Array<ArrayBuffer>,
): Promise<{ width: number; height: number; data: Uint8Array }> {
  if (!SIGNATURE.every((byte, at) => png[at] === byte)) throw new Error("Not a PNG");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let width = 0;
  let height = 0;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let at = 8; at + 8 <= png.length; ) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      const [depth, colour, , , interlace] = body.subarray(8, 13);
      if (depth !== 8 || colour !== RGBA || interlace !== 0)
        throw new Error(`Unsupported PNG: depth ${depth}, colour ${colour}, interlace ${interlace}`);
    } else if (type === "IDAT") parts.push(body);
    else if (type === "IEND") break;
    at += 12 + length;
  }
  const filtered = new Uint8Array(
    await new Response(
      new Blob(parts).stream().pipeThrough(new DecompressionStream("deflate")),
    ).arrayBuffer(),
  );
  const stride = width * 4;
  if (filtered.length < height * (stride + 1)) throw new Error("PNG data is short");
  const data = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = filtered[y * (stride + 1)];
    const from = y * (stride + 1) + 1;
    const row = y * stride;
    const up = row - stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? (data[row + x - 4] as number) : 0;
      const b = y > 0 ? (data[up + x] as number) : 0;
      const c = x >= 4 && y > 0 ? (data[up + x - 4] as number) : 0;
      let predicted = 0;
      if (filter === 1) predicted = a;
      else if (filter === 2) predicted = b;
      else if (filter === 3) predicted = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        predicted = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`Unknown PNG filter ${filter}`);
      data[row + x] = ((filtered[from + x] as number) + predicted) & 0xff;
    }
  }
  return { width, height, data };
}

/** An opaque PNG as a JPEG of the same size. A transparent pixel loses its transparency, so the PNG must be opaque. */
export async function pngToJpeg(
  png: Uint8Array<ArrayBuffer>,
  quality = PICTURE_QUALITY,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(encode(await rgbaOf(png), quality).data);
}
