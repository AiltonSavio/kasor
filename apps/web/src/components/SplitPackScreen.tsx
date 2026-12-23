"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { hexToRgb } from "@/lib/carousel";
import { usePackList } from "@/lib/data/packs";
import { useFillingSplits, useTokenSplit } from "@/lib/data/splits";
import { publicSplits } from "@/lib/packSplit/offer";
import type { QuestionPrices, SplitSummary } from "@/lib/packSplit/types";
import { formatWait } from "@/lib/packSplit/view";
import { accentFor, type Pack } from "@/lib/packs";
import { packPath, splitPath } from "@/lib/routes";
import type { SplitContext } from "@/lib/tokenPack/community";
import { splitReturn } from "@/lib/tokenPack/mintPath";
import { Button } from "./Button";
import { InPlace } from "./InPlace";
import { IntentLink } from "./IntentLink";
import { PackArt } from "./PackArt";
import { PackFacts } from "./PackFacts";
import { SplitPanelSkeleton } from "./PackSkeletons";
import { useOffersOnScreen } from "./PageOffers";
import { SiteHeader } from "./SiteHeader";
import { Skeleton, SkLine } from "./Skeletons";
import { SplitPanel, type SplitPayFixture } from "./SplitPanel";
import { useTokenSeal } from "./useTokenSeal";
import { useViewer } from "./useViewer";
import { VaultStage } from "./VaultStage";

export function SplitPackScreen({ code, context }: { code: string; context: SplitContext }) {
  useOffersOnScreen({ split: true, borrow: false, ripAgain: false });
  const { packs, failed } = usePackList();
  const pack = packs ? (packs.find((p) => p.code === code) ?? null) : failed ? null : undefined;
  const { data: questions, isError } = useTokenSplit(context, code, useViewer());
  const back = splitReturn(context, code);
  const { filling, now } = useFillingSplits(code);

  return (
    <SplitPackFrame code={code} back={back}>
      {isError ? (
        <InPlace because="screen">
          Could not verify Pack Split. {questions?.length ? "Your last prices may have changed. " : ""}Waiting
          for a fresh check…
        </InPlace>
      ) : pack === null || questions?.length === 0 ? (
        <>
          <p className="packs-empty">This pack can't be split right now.</p>
          <Button href={back}>Back to the pack</Button>
        </>
      ) : (
        <SplitPackView
          context={context}
          pack={pack}
          questions={questions}
          filling={publicSplits(filling, context)}
          now={now}
        />
      )}
    </SplitPackFrame>
  );
}

export function SplitPackFrame({
  code,
  back,
  children,
}: {
  back?: string;
  code: string;
  children: ReactNode;
}) {
  return (
    <div className="page pack-page split-pack-page">
      <SiteHeader />
      <div className="pack-page-bar">
        <IntentLink href={back ?? packPath(code)} className="back-arrow" aria-label="Back to the pack">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </IntentLink>
      </div>
      <main className="pack-page-main">{children}</main>
    </div>
  );
}

export function SplitPackView({
  pack,
  questions,
  filling,
  now,
  payFixture,
  context,
}: {
  pack: Pack | undefined;
  questions: QuestionPrices[] | undefined;
  filling: SplitSummary[];
  now: number;
  payFixture?: SplitPayFixture;
  context?: SplitContext;
}) {
  const { seal } = useTokenSeal(context?.mint);
  return (
    <>
      <div className="split-pack-side">
        <h1 className="pack-title">Pack Split</h1>
        <p className="split-pack-name">{pack?.name ?? <SkLine width="6em" />} · Choose a seat</p>
        <div className="split-pack-facts">
          {pack ? (
            <PackFacts pack={pack} />
          ) : (
            <p className="pack-facts">
              <SkLine width="10em" />
            </p>
          )}
        </div>
        <VaultStage
          className="split-pack-stage"
          spotlight={false}
          glow={pack ? hexToRgb(accentFor(pack.price)) : undefined}
        >
          <div className="split-pack-stage-art">
            {pack ? (
              <PackArt pack={pack} accent={accentFor(pack.price)} {...seal} />
            ) : (
              <Skeleton className="sk-pack" />
            )}
          </div>
        </VaultStage>
        <FillingRows splits={filling} now={now} token={context?.mint} />
      </div>
      {pack && questions ? (
        <SplitPanel
          context={context}
          pack={pack}
          questions={questions}
          filling={filling}
          now={now}
          payFixture={payFixture}
        />
      ) : (
        <SplitPanelSkeleton />
      )}
    </>
  );
}

function FillingRows({ splits, now, token }: { splits: SplitSummary[]; now: number; token?: string }) {
  const open = splits.filter((s) => s.state === "Open" && s.joinDeadline > now);
  if (open.length === 0) return null;
  return (
    <section className="split-filling" aria-label="Splits filling">
      <h2 className="split-filling-title">Splits filling</h2>
      {open.map((s) => (
        <Link key={s.address} href={splitPath(s.address, token)} className="split-filling-row">
          <span className="split-filling-question">{s.title}</span>
          <span>
            {s.answers.filter((a) => a.holder !== undefined).length} of {s.answers.length} taken
          </span>
          <span>{formatWait(s.joinDeadline - now)} left</span>
        </Link>
      ))}
    </section>
  );
}
