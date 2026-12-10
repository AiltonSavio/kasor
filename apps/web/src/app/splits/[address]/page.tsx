import type { Metadata } from "next";
import { headers } from "next/headers";
import { SplitPage } from "@/components/SplitPage";
import { splitInvite } from "@/lib/packSplit/invite";
import { readSplitForInvite } from "@/server/packSplit/inviteRead";

type Props = { params: Promise<{ address: string }> };

/** The shared link's preview: a large image card in chats and posts (the invite is the link itself, no Blink). */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const address = decodeURIComponent((await params).address);
  const invite = splitInvite(await readSplitForInvite(address), Math.floor(Date.now() / 1000));
  const head = await headers();
  const host = head.get("x-forwarded-host") ?? head.get("host");
  const proto = head.get("x-forwarded-proto") ?? "https";
  return {
    ...(host ? { metadataBase: new URL(`${proto}://${host}`) } : {}),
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
