import { notFound } from "next/navigation";
import { RoomResult } from "@/components/tokens/RoomResult";
import { NETWORK } from "@/lib/config";
import { pageTitle } from "@/lib/linkPreview";

export const metadata = { title: pageTitle("Mystery Pack Rooms result") };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (NETWORK !== "devnet") notFound();
  const [{ id }, { seat }] = await Promise.all([params, searchParams]);
  if (!/^[a-f0-9]{64}$/.test(id)) notFound();
  return <RoomResult id={id} seat={seat === "0" ? 0 : seat === "1" ? 1 : undefined} />;
}
