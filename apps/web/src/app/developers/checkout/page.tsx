import type { Metadata } from "next";
import { DeveloperPage } from "@/components/developers/DeveloperPage";
import { NETWORK } from "@/lib/config";
import { GUIDE, KASOR_SITE } from "@/lib/developers/checkoutGuide";

export const metadata: Metadata = { title: `${GUIDE.title} for developers · Kasor`, description: GUIDE.lead };

export default function Page() {
  return <DeveloperPage site={KASOR_SITE[NETWORK]} />;
}
