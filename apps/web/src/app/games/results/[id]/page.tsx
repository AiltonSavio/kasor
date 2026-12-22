import { notFound } from "next/navigation";
import { RoomResult } from "@/components/tokens/RoomResult";
import { NETWORK } from "@/lib/config";
import { gameName, modeAt } from "@/lib/games/rooms";
import { pageTitle } from "@/lib/linkPreview";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
export async function generateMetadata({ searchParams }: Props) {
  return { title: pageTitle(`${gameName[modeAt((await searchParams).mode)]} result`) };
}

export default async function Page({ params, searchParams }: Props) {
  if (NETWORK !== "devnet") notFound();
  const [{ id }, { seat, mode }] = await Promise.all([params, searchParams]);
  if (!/^[a-f0-9]{64}$/.test(id)) notFound();
  return <RoomResult id={id} seat={seat === "0" ? 0 : seat === "1" ? 1 : undefined} mode={modeAt(mode)} />;
}
