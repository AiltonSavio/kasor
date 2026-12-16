import { redirect } from "next/navigation";
import { cardPath } from "@/lib/routes";

export default async function Page({ params }: { params: Promise<{ card: string; loan: string }> }) {
  const { card } = await params;
  redirect(cardPath(decodeURIComponent(card)));
}
