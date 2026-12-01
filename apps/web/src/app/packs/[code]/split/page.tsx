import { SplitPackScreen } from "@/components/SplitPackScreen";

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <SplitPackScreen code={decodeURIComponent(code)} />;
}
