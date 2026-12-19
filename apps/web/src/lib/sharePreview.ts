import type { Metadata } from "next";
import { PRODUCT_LINE, PRODUCT_NAME } from "./brand";

/** The address relative preview pictures resolve against. Every Kasor site serves the same picture, so kasor.app's does for a build with no address of its own. */
export const SITE_ORIGIN = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "https://kasor.app");

/** Kasor's picture for a shared link whose page has none of its own: Kasor's seal, its line and three Pouches. */
export const SHARE_IMAGE = {
  url: "/brand/kasor-share.jpg",
  width: 1200,
  height: 630,
  alt: `${PRODUCT_NAME} · ${PRODUCT_LINE}`,
};

type Picture = string | { url: string; width: number; height: number; type?: string; alt?: string };

/** A page's preview in chats and posts (WhatsApp, Telegram, X, Discord): a large picture card with its title and description. */
export function sharePreview(
  title: string,
  description: string,
  image: Picture = SHARE_IMAGE,
): Pick<Metadata, "openGraph" | "twitter"> {
  return {
    openGraph: { siteName: PRODUCT_NAME, type: "website", title, description, images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}
