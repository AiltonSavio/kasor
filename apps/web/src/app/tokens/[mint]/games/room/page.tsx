import { notFound } from "next/navigation";
import { RoomLobby } from "@/components/tokens/RoomLobby";
import { NETWORK } from "@/lib/config";
import { pageTitle } from "@/lib/linkPreview";
import { mintProblem } from "@/lib/tokenPack/mintPath";
export const metadata = { title: pageTitle("Mystery Pack Rooms") };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ mint: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (NETWORK !== "devnet") notFound();
  const [{ mint }, query] = await Promise.all([params, searchParams]);
  if (query.token !== undefined || mintProblem({ ...query, token: mint })) notFound();
  return <RoomLobby mint={mint} />;
}
