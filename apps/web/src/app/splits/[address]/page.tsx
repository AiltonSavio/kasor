import { SplitPage } from "@/components/SplitPage";

export default async function Page({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return <SplitPage split={decodeURIComponent(address)} />;
}
