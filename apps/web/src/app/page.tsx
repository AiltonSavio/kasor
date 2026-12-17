import { permanentRedirect } from "next/navigation";
import { MintPage } from "@/components/tokens/MintPage";
import { legacyMintPath } from "@/lib/routes";
import Discovery from "./tokens/page";

export { metadata } from "./tokens/page";
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const query = await searchParams;
  if (query?.token !== undefined) {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(query)) {
      if (value !== undefined) for (const entry of [value].flat()) params.append(name, entry);
    }
    const target = legacyMintPath(params);
    if (target) permanentRedirect(target);
    return <MintPage query={query} />;
  }
  return <Discovery />;
}
