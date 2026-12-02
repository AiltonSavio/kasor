import { WalletPreview } from "@/components/WalletPreview";
import { PRODUCT_NAME } from "@/lib/brand";

export const metadata = { title: `Check a wallet · ${PRODUCT_NAME}` };

export default function Page() {
  return <WalletPreview />;
}
