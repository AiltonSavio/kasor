import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { WalletChoices } from "@/components/WalletChoices";
import { parseEntrance } from "@/lib/entrance";
import { openTitle } from "@/lib/linkPreview";
import { pouchArtPath } from "@/lib/pouchArt";
import { pageAccent } from "@/lib/tokenAccent";
import { mintPath, mintProblem } from "@/lib/tokenPack/mintPath";
import { isPhone } from "@/lib/walletLink";
import { previewDeps } from "@/server/tokenPack/previewDeps";
import { readPreviewFacts } from "@/server/tokenPack/previewFacts";

import { WalletRedirect } from "./WalletRedirect";

type Props = {
  params: Promise<{ mint: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** What the buyer is opening: the token, the linked Pack and the owner's page look. A read that fails leaves the chooser plain, never missing. */
const opening = cache(async (mint: string, pack: string | undefined) => {
  const facts = await readPreviewFacts(mint, pack, previewDeps).catch(() => undefined);
  return {
    token: facts?.token,
    ownerTitle: facts?.page?.title || undefined,
    pack:
      facts?.linked && facts.pack
        ? { ...facts.pack, art: pouchArtPath(facts.pack.price, facts.pack.category) }
        : undefined,
    accent: facts?.page?.color ? pageAccent(facts.page.color) : undefined,
  };
});

/** Only a phone is shown the chooser; any other browser is sent on, so nothing is read for it. */
const showsChooser = (userAgent: string | null) => !userAgent || isPhone(userAgent);

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const [{ mint }, query] = await Promise.all([params, searchParams]);
  const valid = query.token === undefined && !mintProblem({ ...query, token: mint });
  const facts =
    valid && showsChooser((await headers()).get("user-agent"))
      ? await opening(mint, typeof query.pack === "string" ? query.pack : undefined)
      : {};
  return { title: openTitle(facts), robots: { index: false } };
}

export default async function Page({ params, searchParams }: Props) {
  const [{ mint }, query] = await Promise.all([params, searchParams]);
  if (query.token !== undefined || mintProblem({ ...query, token: mint })) notFound();

  const pack = typeof query.pack === "string" ? query.pack : undefined;
  const path = mintPath(mint, pack, {
    entrance: parseEntrance(query.entrance),
    details: Boolean(pack),
    ref: typeof query.ref === "string" ? query.ref : undefined,
  });
  const head = await headers();
  const userAgent = head.get("user-agent");
  if (!showsChooser(userAgent)) redirect(path);
  const opens = await opening(mint, pack);

  const origin = walletOrigin(head.get("x-forwarded-host") ?? head.get("host"));
  return (
    <>
      {userAgent && <WalletRedirect path={path} />}
      <WalletChoices
        origin={origin}
        path={path}
        token={opens.token}
        ownerTitle={opens.ownerTitle}
        pack={opens.pack}
        accent={opens.accent}
      />
    </>
  );
}

const hosts = new Set(["kasor.app", "www.kasor.app", "beta.kasor.app", "devnet.kasor.app"]);

function walletOrigin(host: string | null) {
  if (process.env.NEXT_PUBLIC_SITE_URL) return new URL(process.env.NEXT_PUBLIC_SITE_URL).origin;
  if (host && hosts.has(host)) return `https://${host}`;
  if (process.env.NODE_ENV === "development" && host && /^localhost(:[0-9]{1,5})?$/.test(host))
    return `https://${host}`;
  return "https://kasor.app";
}
