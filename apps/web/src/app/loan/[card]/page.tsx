import { LoanView } from "@/components/LoanView";

export default async function Page({ params }: { params: Promise<{ card: string }> }) {
  const { card } = await params;
  return <LoanView card={card} />;
}
