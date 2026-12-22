import { notFound } from "next/navigation";
import { RoomLobby } from "@/components/tokens/RoomLobby";
import { NETWORK } from "@/lib/config";
import { gameName, modeAt } from "@/lib/games/rooms";
import { pageTitle } from "@/lib/linkPreview";
import { mintProblem } from "@/lib/tokenPack/mintPath";

type Props = {
  params: Promise<{ mint: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
export async function generateMetadata({ searchParams }: Props) {
  return { title: pageTitle(gameName[modeAt((await searchParams).mode)]) };
}

export default async function Page({ params, searchParams }: Props) {
  if (NETWORK !== "devnet") notFound();
  const [{ mint }, query] = await Promise.all([params, searchParams]);
  if (query.token !== undefined || mintProblem({ ...query, token: mint })) notFound();
  return <RoomLobby mint={mint} />;
}
