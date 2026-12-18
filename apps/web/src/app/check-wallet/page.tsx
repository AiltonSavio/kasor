import { WalletPreview } from "@/components/WalletPreview";
import { pageTitle } from "@/lib/linkPreview";

export const metadata = { title: pageTitle("Check a wallet") };

export default function Page() {
  return <WalletPreview />;
}
