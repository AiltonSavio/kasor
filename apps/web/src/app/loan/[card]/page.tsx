import { redirect } from "next/navigation";
import { cardPath } from "@/lib/routes";

/** The old address of a Loan: a Card has one address now. */
export default async function Page({ params }: { params: Promise<{ card: string }> }) {
  const { card } = await params;
  redirect(cardPath(decodeURIComponent(card)));
}
