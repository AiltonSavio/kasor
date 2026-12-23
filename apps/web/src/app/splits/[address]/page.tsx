import { isAddress } from "@solana/kit";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SplitPage } from "@/components/SplitPage";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { pageTitle } from "@/lib/linkPreview";
import { splitInvite } from "@/lib/packSplit/invite";
import { HOME } from "@/lib/routes";
import { readSplitForInvite } from "@/server/packSplit/inviteRead";
import { siteUrl } from "@/server/siteUrl";

type Props = {
  params: Promise<{ address: string }>;
  searchParams: Promise<{ token?: string | string[] }>;
};

/** The shared link's preview: a large image card in chats and posts (the invite is the link itself, no Blink). */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  if (networkHides(NETWORK, "split")) redirect(HOME);
  const address = decodeURIComponent((await params).address);
  const invite = splitInvite(await readSplitForInvite(address), Math.floor(Date.now() / 1000));
  const title = pageTitle(invite.title);
  return {
    metadataBase: await siteUrl(),
    title,
    description: invite.description,
    openGraph: { title, description: invite.description, type: "website" },
    twitter: { card: "summary_large_image", title, description: invite.description },
  };
}

export default async function Page({ params, searchParams }: Props) {
  if (networkHides(NETWORK, "split")) redirect(HOME);
  const { address } = await params;
  const { token } = await searchParams;
  const from = typeof token === "string" && isAddress(token) ? token : undefined;
  return <SplitPage split={decodeURIComponent(address)} from={from} />;
}
