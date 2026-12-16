/** What Kasor's checkout window and the package say to each other. Kasor's window imports this file too. */

export const MESSAGE_TYPE = "kasor:checkout";

export type Deposit = { mint: string; amount: string; decimals: number };

/** How a checkout ended, as the app is told: sold (the app still collects the deposit), kept, closed, failed. */
export type CheckoutStatus = "sold" | "kept" | "closed" | "failed";

/**
 * Posted by the window to the page that opened it: `opened` once it has a session (so a closed window still names it),
 * `ended` with the outcome. A hint only: the app's server reads the session with its key before it believes it.
 */
export type WindowMessage = {
  type: typeof MESSAGE_TYPE;
  nonce: string;
  event: "opened" | "ended";
  session: string | null;
  status?: CheckoutStatus;
  /** The sale's USDC in base units (6 decimals), when sold. */
  amount?: string;
  deposit?: Deposit;
  error?: string;
};

/** The query the window adds to the return address after a redirect. */
export const RETURN_PARAMS = {
  session: "kasor_session",
  status: "kasor_status",
  amount: "kasor_amount",
  mint: "kasor_deposit_mint",
  units: "kasor_deposit_amount",
  decimals: "kasor_deposit_decimals",
  error: "kasor_error",
  nonce: "kasor_nonce",
} as const;

export type WindowQuery = { session: string; mode: "popup" | "redirect"; nonce: string };

/** The address of Kasor's checkout window for one session. */
export function windowUrl(kasorUrl: string, query: WindowQuery): string {
  const url = new URL("/checkout", kasorUrl);
  url.searchParams.set("session", query.session);
  url.searchParams.set("mode", query.mode);
  url.searchParams.set("nonce", query.nonce);
  return url.toString();
}

const STATUSES: readonly string[] = ["sold", "kept", "closed", "failed"];
export const isStatus = (v: unknown): v is CheckoutStatus => typeof v === "string" && STATUSES.includes(v);

/** The return address with the outcome added, keeping the app's own query. */
export function returnWith(
  returnUrl: string,
  outcome: {
    session: string | null;
    status: CheckoutStatus;
    amount?: string;
    deposit?: Deposit;
    error?: string;
    nonce: string;
  },
): string {
  const url = new URL(returnUrl);
  for (const name of Object.values(RETURN_PARAMS)) url.searchParams.delete(name);
  if (outcome.session) url.searchParams.set(RETURN_PARAMS.session, outcome.session);
  url.searchParams.set(RETURN_PARAMS.status, outcome.status);
  if (outcome.amount) url.searchParams.set(RETURN_PARAMS.amount, outcome.amount);
  if (outcome.deposit) {
    url.searchParams.set(RETURN_PARAMS.mint, outcome.deposit.mint);
    url.searchParams.set(RETURN_PARAMS.units, outcome.deposit.amount);
    url.searchParams.set(RETURN_PARAMS.decimals, String(outcome.deposit.decimals));
  }
  if (outcome.error) url.searchParams.set(RETURN_PARAMS.error, outcome.error.slice(0, 200));
  url.searchParams.set(RETURN_PARAMS.nonce, outcome.nonce);
  return url.toString();
}

/** The window's three colours, each #rrggbb. */
export type CheckoutColors = { accent: string; background: string; text: string };

/** The values of a look's fields that take a word; the first of each is what the window does without it. */
export const LOOK_VALUES = {
  ribbon: ["show", "hide"],
  reveal: ["rip", "review", "none"],
} as const;

/**
 * How an App's checkout window looks, set by the App's server when it opens a session. Every field is optional; one
 * left out keeps the window as it is without it.
 * - `colors`: any of accent, background and text, as #rrggbb (the rest are the registration's).
 * - `packImage`: the Pack's main mark, with the App's name above it (else Kasor's seal).
 * - `cardBack`: the picture in the circle on the Card's back as it turns (else a plain circle).
 * - `ribbon`: the band that winds round the Card in the rip, shown or hidden.
 * - `reveal`: what plays between the payment and the Card: the rip, a short review of the Card, or nothing.
 * An image is a still PNG, WebP or JPEG as a data URL, at most 64 KiB and 1024 by 1024 pixels.
 */
export type CheckoutLook = {
  colors?: Partial<CheckoutColors>;
  packImage?: string;
  cardBack?: string;
  ribbon?: (typeof LOOK_VALUES.ribbon)[number];
  reveal?: (typeof LOOK_VALUES.reveal)[number];
};

export const LOOK_FIELDS = ["colors", "packImage", "cardBack", "ribbon", "reveal"] as const;
export const COLOR_NAMES = ["accent", "background", "text"] as const;
export const IMAGE_FIELDS = ["packImage", "cardBack"] as const;
export const MAX_IMAGE_BYTES = 64 * 1024;
export const MAX_IMAGE_SIDE = 1024;
/** The least contrast the window's words need against what is under them (WCAG AA for normal text). */
export const MIN_CONTRAST = 4.5;

const COLOR = /^#[0-9a-f]{6}$/i;

const listed = (words: readonly string[]) =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
const either = (values: readonly string[]) =>
  values.length === 2
    ? `"${values[0]}" or "${values[1]}"`
    : `${values
        .slice(0, -1)
        .map((v) => `"${v}"`)
        .join(", ")} or "${values[values.length - 1]}"`;

const IMAGE_URL = /^data:image\/(png|webp|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;
const TYPE_WORDS = { png: "PNG", webp: "WebP", jpeg: "JPEG" } as const;

function bytesOf(base64: string): Uint8Array {
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

const tag = (b: Uint8Array, at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
const u32be = (b: Uint8Array, at: number) =>
  ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const u16be = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u24le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);

type Read = { width: number; height: number; moves: boolean } | undefined;

function png(b: Uint8Array): Read {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 24 || sig.some((v, i) => b[i] !== v) || tag(b, 12) !== "IHDR") return undefined;
  let moves = false;
  for (let at = 8; at + 8 <= b.length; at += 12 + u32be(b, at)) {
    const name = tag(b, at + 4);
    if (name === "acTL") moves = true;
    if (name === "IDAT" || name === "IEND") break;
  }
  return { width: u32be(b, 16), height: u32be(b, 20), moves };
}

function jpeg(b: Uint8Array): Read {
  if (b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  for (let at = 2; at + 9 < b.length; ) {
    if (b[at] !== 0xff) return undefined;
    const marker = b[at + 1];
    // A start-of-frame marker holds the size; 0xC4, 0xC8 and 0xCC share the range but are not frames.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return { height: u16be(b, at + 5), width: u16be(b, at + 7), moves: false };
    at += 2 + u16be(b, at + 2);
  }
  return undefined;
}

function webp(b: Uint8Array): Read {
  if (b.length < 30 || tag(b, 0) !== "RIFF" || tag(b, 8) !== "WEBP") return undefined;
  const chunk = tag(b, 12);
  if (chunk === "VP8X")
    return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1, moves: (b[20] & 0x02) !== 0 };
  if (chunk === "VP8 ")
    return { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff, moves: false };
  if (chunk === "VP8L" && b[20] === 0x2f) {
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, moves: false };
  }
  return undefined;
}

const READERS = { png, webp, jpeg };

/** An image's size read from its own bytes, or why it is not one a look can hold. */
export function imageSize(
  raw: unknown,
  name = "image",
): { ok: true; width: number; height: number } | { ok: false; error: string } {
  const match = typeof raw === "string" ? IMAGE_URL.exec(raw) : null;
  if (!match)
    return { ok: false, error: `${name} must be a PNG, WebP or JPEG data URL (data:image/png;base64,...)` };
  if (match[2].length % 4 !== 0) return { ok: false, error: `${name} is not whole base64` };
  const type = match[1] as keyof typeof READERS;
  const bytes = Math.floor((match[2].length * 3) / 4) - (match[2].match(/=*$/)?.[0].length ?? 0);
  if (bytes > MAX_IMAGE_BYTES)
    return { ok: false, error: `${name} is ${bytes} bytes: at most ${MAX_IMAGE_BYTES}` };
  const read = READERS[type](bytesOf(match[2]));
  if (!read)
    return { ok: false, error: `${name} says it is a ${TYPE_WORDS[type]} but its bytes are not one` };
  if (read.moves) return { ok: false, error: `${name} moves: give a still image` };
  if (read.width > MAX_IMAGE_SIDE || read.height > MAX_IMAGE_SIDE || read.width < 1 || read.height < 1)
    return {
      ok: false,
      error: `${name} is ${read.width} by ${read.height} pixels: at most ${MAX_IMAGE_SIDE} by ${MAX_IMAGE_SIDE}`,
    };
  return { ok: true, width: read.width, height: read.height };
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast between two colours, as WCAG measures it: from 1 (the same) to 21 (black on white). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const ratio = (r: number) => `${Math.floor(r * 10) / 10}:1`;

/**
 * Why a player could not read a window in these colours, or nothing: its words are `text` on `background`, and the
 * accent fills the Sell button under words in the background colour.
 */
export function colorsProblem(colors: CheckoutColors): string | undefined {
  const words = contrast(colors.text, colors.background);
  if (words < MIN_CONTRAST)
    return `text on background is ${ratio(words)}: it needs ${MIN_CONTRAST}:1 to be read`;
  const button = contrast(colors.accent, colors.background);
  if (button < MIN_CONTRAST)
    return `accent against background is ${ratio(button)}: the Sell button's words need ${MIN_CONTRAST}:1`;
  return undefined;
}

/**
 * Reads a look as an App's server sends it: each field checked, an image by its own bytes, and the colours, when all
 * three are given, by how well a player can read them. Kasor's server runs the same check, with the colours a look
 * leaves out taken from the App's registration.
 */
export function readLook(raw: unknown): { ok: true; look: CheckoutLook } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, look: {} };
  if (typeof raw !== "object" || Array.isArray(raw))
    return { ok: false, error: 'look must be an object such as {"reveal": "review"}' };
  const look: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (!(LOOK_FIELDS as readonly string[]).includes(name))
      return { ok: false, error: `"${name}" is not part of a look: its fields are ${listed(LOOK_FIELDS)}` };
    if (name === "colors") {
      if (typeof value !== "object" || value === null || Array.isArray(value))
        return { ok: false, error: 'look.colors must be an object such as {"accent": "#7c5cff"}' };
      for (const [color, hex] of Object.entries(value)) {
        if (!(COLOR_NAMES as readonly string[]).includes(color))
          return {
            ok: false,
            error: `"${color}" is not a colour of a look: they are ${listed(COLOR_NAMES)}`,
          };
        if (typeof hex !== "string" || !COLOR.test(hex))
          return {
            ok: false,
            error: `look.colors.${color} must be a colour as #rrggbb, not ${JSON.stringify(hex)}`,
          };
      }
      const colors = value as Partial<CheckoutColors>;
      if (colors.accent && colors.background && colors.text) {
        const problem = colorsProblem(colors as CheckoutColors);
        if (problem) return { ok: false, error: `look.colors: ${problem}` };
      }
    } else if ((IMAGE_FIELDS as readonly string[]).includes(name)) {
      const size = imageSize(value, `look.${name}`);
      if (!size.ok) return size;
    } else {
      const values = LOOK_VALUES[name as keyof typeof LOOK_VALUES];
      if (typeof value !== "string" || !(values as readonly string[]).includes(value))
        return { ok: false, error: `look.${name} must be ${either(values)}, not ${JSON.stringify(value)}` };
    }
    look[name] = value;
  }
  return { ok: true, look: look as CheckoutLook };
}
