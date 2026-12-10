import type { Metadata } from "next";
import { headers } from "next/headers";
import { SplitPage } from "@/components/SplitPage";
import { splitInvite } from "@/lib/packSplit/invite";
import { readSplitForInvite } from "@/server/packSplit/inviteRead";

type Props = { params: Promise<{ address: string }> };

/** The address the preview image is served from: the site's own, else the host this request came to. */
async function siteUrl(): Promise<URL | undefined> {
  if (process.env.NEXT_PUBLIC_SITE_URL) return new URL(process.env.NEXT_PUBLIC_SITE_URL);
  const head = await headers();
  const host = head.get("x-forwarded-host") ?? head.get("host");
  return host ? new URL(`${head.get("x-forwarded-proto") ?? "https"}://${host}`) : undefined;
}

/** The shared link's preview: a large image card in chats and posts (the invite is the link itself, no Blink). */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const address = decodeURIComponent((await params).address);
  const invite = splitInvite(await readSplitForInvite(address), Math.floor(Date.now() / 1000));
  return {
    metadataBase: await siteUrl(),
    title: invite.title,
    description: invite.description,
    openGraph: { title: invite.title, description: invite.description, type: "website" },
    twitter: { card: "summary_large_image", title: invite.title, description: invite.description },
  };
}

export default async function Page({ params }: Props) {
  const { address } = await params;
  return <SplitPage split={decodeURIComponent(address)} />;
}
