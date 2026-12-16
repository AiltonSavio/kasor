import { ImageResponse } from "next/og";
import { InviteImage } from "@/components/InviteImage";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { splitInvite } from "@/lib/packSplit/invite";
import { readSplitForInvite } from "@/server/packSplit/inviteRead";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "A Pack Split on Kasor";

export default async function Image({ params }: { params: Promise<{ address: string }> }) {
  if (networkHides(NETWORK, "split")) return new Response(null, { status: 404 });
  const address = decodeURIComponent((await params).address);
  const invite = splitInvite(await readSplitForInvite(address), Math.floor(Date.now() / 1000));
  return new ImageResponse(<InviteImage invite={invite} />, size);
}
