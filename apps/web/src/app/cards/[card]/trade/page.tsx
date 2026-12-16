import { redirect } from "next/navigation";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { HOME } from "@/lib/routes";
import CardPage from "../page";

export default function Page() {
  if (networkHides(NETWORK, "perps") || networkHides(NETWORK, "borrow")) redirect(HOME);
  return <CardPage />;
}
