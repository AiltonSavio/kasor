import type { Metadata } from "next";
import { headers } from "next/headers";
import { DeveloperPage } from "@/components/developers/DeveloperPage";
import { GUIDE, siteOf } from "@/lib/developers/checkoutGuide";

export const metadata: Metadata = { title: `${GUIDE.title} for developers · Kasor`, description: GUIDE.lead };

export default async function Page() {
  return <DeveloperPage site={siteOf(await headers())} />;
}
