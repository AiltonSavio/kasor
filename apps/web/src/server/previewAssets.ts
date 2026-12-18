/** The most of a logo the picture will draw: a logo is a few KB; more is not a logo. */
const MAX_BYTES = 1_000_000;
/** How long the picture waits for an image before it draws without it: chat apps give up on a slow picture. */
const WAIT_MS = 3000;

type Fetcher = (url: string) => Promise<Response>;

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
  fetcher: Fetcher = (url) => fetch(url),
  waitMs = WAIT_MS,
): Promise<string | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = (async () => {
      const response = await fetcher(source);
      if (!response.ok) return undefined;
      const bytes = new Uint8Array(await response.arrayBuffer());
      const mime = bytes.length > 0 && bytes.length <= MAX_BYTES ? mimeOf(bytes) : undefined;
      return mime && `data:${mime};base64,${base64(bytes)}`;
    })();
    const late = new Promise<undefined>((done) => {
      timer = setTimeout(() => done(undefined), waitMs);
    });
    return await Promise.race([read, late]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
