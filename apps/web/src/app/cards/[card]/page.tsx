import { CardScreen } from "@/components/CardScreen";

export default async function Page({ params }: { params: Promise<{ card: string }> }) {
  const { card } = await params;
  return <CardScreen card={decodeURIComponent(card)} />;
}
