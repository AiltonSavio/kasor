import { MintPage } from "@/components/tokens/MintPage";
import { mintProblem } from "@/lib/tokenPack/mintPath";
import { tokenLinkMetadata } from "@/server/tokenPack/linkMetadata";
import { metadata } from "../page";
export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ mint: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function tokenQuery({
  params,
  searchParams,
}: Props): Promise<Record<string, string | string[] | undefined>> {
  const [{ mint }, query] = await Promise.all([params, searchParams]);
  return { ...query, token: query.token === undefined ? mint : [mint, ...[query.token].flat()] };
}

export async function generateMetadata(props: Props) {
  const query = await tokenQuery(props);
  if (typeof query.token !== "string" || mintProblem(query)) return metadata;
  return tokenLinkMetadata(query.token, typeof query.pack === "string" ? query.pack : undefined);
}

export default async function Page(props: Props) {
  return <MintPage query={await tokenQuery(props)} />;
}
