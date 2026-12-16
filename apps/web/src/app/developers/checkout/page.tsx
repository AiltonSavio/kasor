import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { DeveloperPage } from "@/components/developers/DeveloperPage";
import { NETWORK } from "@/lib/config";
import { GUIDE, siteOf } from "@/lib/developers/checkoutGuide";
import { networkHides } from "@/lib/hidden";
import { HOME } from "@/lib/routes";

export const metadata: Metadata = { title: `${GUIDE.title} for developers · Kasor`, description: GUIDE.lead };

export default async function Page() {
  if (networkHides(NETWORK, "checkout")) redirect(HOME);
  return <DeveloperPage site={siteOf(await headers())} />;
}
