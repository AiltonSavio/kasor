import type { Metadata } from "next";
import { linkWords, previewPictureUrl } from "@/lib/linkPreview";
import { PICTURE, PICTURE_TYPE } from "@/lib/sharePicture";
import { sharePreview } from "@/lib/sharePreview";
import { mintPath } from "@/lib/tokenPack/mintPath";
import { siteUrl } from "../siteUrl";
import { previewDeps } from "./previewDeps";
import { readPreviewFacts } from "./previewFacts";

/**
 * The words of a token page that names no token: an address with a problem, or a page whose reads failed. True for any
 * token, so a preview made from them is never wrong, only plain; Kasor's own picture stands in.
 */
export function plainLinkMetadata(): Metadata {
  const { title, description } = linkWords({});
  return { title, description, ...sharePreview(title, description) };
}

/**
 * A token page's title, description and picture in chats and posts: the token, and the Pack when the link names one on
 * the page. The browser tab's title never names the Pack (the link's Pack is only where the page opens); the preview's
 * does. A store that cannot be read gives the plain words, not an error.
 */
export async function tokenLinkMetadata(mint: string, pack: string | undefined): Promise<Metadata> {
  try {
    const [facts, metadataBase] = await Promise.all([readPreviewFacts(mint, pack, previewDeps), siteUrl()]);
    const { title, previewTitle, description } = linkWords({
      token: facts.token,
      ownerTitle: facts.page?.title || undefined,
      pack: facts.linked ? facts.pack : undefined,
    });
    const url = mintPath(mint);
    const preview = sharePreview(previewTitle, description, {
      url: previewPictureUrl(mint, facts.page, facts.pack),
      ...PICTURE,
      type: PICTURE_TYPE,
    });
    return {
      title,
      description,
      metadataBase,
      alternates: { canonical: url },
      ...preview,
      openGraph: { ...preview.openGraph, url },
    };
  } catch {
    return plainLinkMetadata();
  }
}
