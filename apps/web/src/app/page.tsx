import { MintPage } from "@/components/tokens/MintPage";
import Discovery from "./tokens/page";

export { metadata } from "./tokens/page";
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const query = await searchParams;
  if (query?.token !== undefined) return <MintPage query={query} />;
  return <Discovery />;
}
