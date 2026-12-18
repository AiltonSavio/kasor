/** The most of a logo the picture will draw: a logo is a few KB; more is not a logo. */
const MAX_BYTES = 1_000_000;
/** How long the picture waits for an image before it draws without it: chat apps give up on a slow picture. */
const WAIT_MS = 3000;

/** Reads an address; `signal` ends the request when the picture stops waiting for it. */
export type Fetcher = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

/** A body's bytes, read no further than the limit: undefined when it is empty or longer. */
async function limitedBytes(response: Response): Promise<Uint8Array | undefined> {
  if (Number(response.headers.get("content-length")) > MAX_BYTES) {
    await response.body?.cancel();
    return undefined;
  }
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return undefined;
    }
    parts.push(value);
  }
  if (size === 0) return undefined;
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

function mimeOf(bytes: Uint8Array): string | undefined {
  const at = (i: number, ...want: number[]) => want.every((b, n) => bytes[i + n] === b);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
}

function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/**
 * An image the picture draws, as a data address its renderer reads without fetching: PNG, JPEG or GIF, told by its
 * bytes and not by what the server says. Anything else (WebP, a page, a refusal, a slow or failed request) is
 * undefined, so the picture draws its own mark where the image would go instead of failing.
 */
export async function pictureAsset(
  source: string,
  fetcher: Fetcher = (url, init) => fetch(url, init),
  waitMs = WAIT_MS,
): Promise<string | undefined> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = (async () => {
      const response = await fetcher(source, { signal: stop.signal });
      if (!response.ok) return undefined;
      const bytes = await limitedBytes(response);
      const mime = bytes && mimeOf(bytes);
      return bytes && mime && `data:${mime};base64,${base64(bytes)}`;
    })();
    // The read goes on after the wait ends until the abort reaches it: its late failure is nobody's to handle.
    read.catch(() => {});
    const late = new Promise<undefined>((done) => {
      timer = setTimeout(() => {
        stop.abort();
        done(undefined);
      }, waitMs);
    });
    return await Promise.race([read, late]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
