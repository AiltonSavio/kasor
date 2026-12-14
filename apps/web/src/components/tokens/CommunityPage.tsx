"use client";
import { useEffect, useRef } from "react";
import { ink } from "@/app/token-pack/preview/theme";
import { countVisit } from "@/lib/data/community";
import { formatOdds, formatPrice, type Pack } from "@/lib/packs";
import type { Layout, Published, Source } from "@/lib/tokenPack/community";
import { Button } from "../Button";
import { PackArt, PackFace } from "../PackArt";

import "./community.css";

export function CommunityHeader({
  page,
  source,
  preview,
}: {
  page: Published;
  source: Source;
  preview?: boolean;
}) {
  const { draft } = page;
  const seen = useRef("");
  useEffect(() => {
    if (preview || seen.current === page.id) return;
    seen.current = page.id;
    void countVisit(page.id, source).catch(() => undefined);
  }, [page.id, source, preview]);
  return (
    <header
      className="community-head"
      style={{ borderColor: draft.color, backgroundColor: draft.ground, color: ink(draft.ground) }}
    >
      <strong>Kasor · Unofficial community Pack</strong>
      {draft.logo && (
        // biome-ignore lint/performance/noImgElement: re-encoded community artwork, separate from the token identity
        <img alt="Community artwork" width={48} height={48} src={draft.logo} />
      )}
      <h2>{draft.title}</h2>
      {draft.intro && <p>{draft.intro}</p>}
      <div>
        {[...new Set(draft.social.split(/\s+/).filter(Boolean))].map((url) => (
          <a key={url} href={url} target="_blank" rel="noreferrer nofollow ugc">
            {new URL(url).hostname}
          </a>
        ))}
      </div>
    </header>
  );
}

export function PackChoices({
  layout,
  packs,
  chosen,
  choose,
  accent,
}: {
  layout: Layout;
  packs: Pack[];
  chosen: string;
  choose: (code: string) => void;
  accent: string;
}) {
  return (
    <div className="community-choices" data-layout={layout}>
      {packs.map((pack) => (
        <Button
          size="small"
          key={pack.code}
          selected={chosen === pack.code}
          onClick={() => choose(pack.code)}
          style={{ borderColor: chosen === pack.code ? accent : undefined }}
        >
          {layout === "Gallery" && <PackArt pack={pack} accent={accent} />}
          <strong>{pack.name}</strong> {formatPrice(pack.price)}
          {layout === "Compare" && (
            <span>{pack.tiers.map((t) => `${t.key} ${formatOdds(t.odds)}`).join(" · ")}</span>
          )}
        </Button>
      ))}
    </div>
  );
}

export function DesignedPack({ page, pack, art }: { page: Published; pack: Pack; art?: string }) {
  return (
    <div className="community-face" data-layout={page.draft.layout}>
      {art ? (
        <PackFace src={art} price={pack.price} category={pack.category.label} />
      ) : (
        <PackArt pack={pack} accent={page.draft.color} />
      )}
    </div>
  );
}
