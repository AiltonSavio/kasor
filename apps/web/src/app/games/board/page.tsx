import { notFound } from "next/navigation";
import { Standings } from "@/components/tokens/Board";
import { NETWORK } from "@/lib/config";
import { pageTitle } from "@/lib/linkPreview";
export const metadata = { title: pageTitle("Weekly board") };
export default function Page() {
  if (NETWORK !== "devnet") notFound();
  return <Standings />;
}
