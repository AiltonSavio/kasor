import { headers } from "next/headers";
/** The address the preview image is served from: the site's own, else the host this request came to. */
export async function siteUrl(): Promise<URL | undefined> {
  if (process.env.NEXT_PUBLIC_SITE_URL) return new URL(process.env.NEXT_PUBLIC_SITE_URL);
  const head = await headers();
  const host = head.get("x-forwarded-host") ?? head.get("host");
  return host ? new URL(`${head.get("x-forwarded-proto") ?? "https"}://${host}`) : undefined;
}
