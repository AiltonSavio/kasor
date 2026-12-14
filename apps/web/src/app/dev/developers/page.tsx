import { DeveloperPage } from "@/components/developers/DeveloperPage";

/** The Developers page with a fixed site in its code, so ui-baseline compares the same page from any server's address. */
export default function Page() {
  return <DeveloperPage site="https://devnet.kasor.app" />;
}
