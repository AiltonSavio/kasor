import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { pageTitle } from "@/lib/linkPreview";
import { HOME } from "@/lib/routes";
import CardPage from "../page";

export const metadata: Metadata = { title: pageTitle("Card") };

export default function Page() {
  if (networkHides(NETWORK, "perps") || networkHides(NETWORK, "borrow")) redirect(HOME);
  return <CardPage />;
}
