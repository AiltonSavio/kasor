import type { Metadata } from "next";
import { linkWords, previewPictureUrl } from "@/lib/linkPreview";
import { sharePreview } from "@/lib/sharePreview";
import { mintPath } from "@/lib/tokenPack/mintPath";
import { siteUrl } from "../siteUrl";
import { previewDeps } from "./previewDeps";
import { readPreviewFacts } from "./previewFacts";

/** A token page's title, description and picture in chats and posts: the token, and the Pack when the link names one on the page. */
export async function tokenLinkMetadata(mint: string, pack: string | undefined): Promise<Metadata> {
  const [facts, metadataBase] = await Promise.all([readPreviewFacts(mint, pack, previewDeps), siteUrl()]);
  const { title, description } = linkWords({
    token: facts.token,
    pageTitle: facts.page?.title || undefined,
    pack: facts.linked ? facts.pack : undefined,
  });
  const url = mintPath(mint);
  const preview = sharePreview(title, description, previewPictureUrl(mint, facts.page, facts.pack));
  return {
    title,
    description,
    metadataBase,
    alternates: { canonical: url },
    ...preview,
    openGraph: { ...preview.openGraph, url },
  };
}
