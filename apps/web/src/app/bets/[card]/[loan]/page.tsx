import { notFound } from "next/navigation";
import { BetScreen } from "@/components/BetScreen";

export default async function Page({ params }: { params: Promise<{ card: string; loan: string }> }) {
  const { card, loan } = await params;
  if (!/^\d{1,20}$/.test(loan)) notFound();
  return <BetScreen card={decodeURIComponent(card)} loanNumber={loan} />;
}
