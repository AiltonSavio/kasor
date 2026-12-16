import { redirect } from "next/navigation";
import { DeveloperPage } from "@/components/developers/DeveloperPage";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { HOME } from "@/lib/routes";

/** The Developers page with a fixed site in its code, so ui-baseline compares the same page from any server's address. */
export default function Page() {
  if (networkHides(NETWORK, "checkout")) redirect(HOME);
  return <DeveloperPage site="https://devnet.kasor.app" />;
}
