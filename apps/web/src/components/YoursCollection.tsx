"use client";

import { drawDeadline } from "@kasor/sdk";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { drawLimit, type Limits } from "@/lib/borrow";
import { WINDOW_SECS } from "@/lib/config";
import { cardPath } from "@/lib/routes";
import type { Run } from "@/lib/yoursRuns";
import { type OwnedRow, sortOwned, type YoursRow } from "@/lib/yoursSections";
import { Button } from "./Button";
import { CardFan } from "./CardFan";
import { type CardRow, YoursList } from "./YoursList";
import "./yoursCollection.css";

function inFan(row: CardRow, now: bigint, limits?: Limits) {
  if (row.owed !== undefined) return true;
  if (row.kind !== "owned" || !limits || !row.borrowable || !row.windowEndsAt) return false;
  const end = Math.floor(row.windowEndsAt.getTime() / 1000);
  return (
    Number.isFinite(end) &&
    drawDeadline({ limits, now, windowEnd: BigInt(end) }).ok &&
    !!drawLimit(row.value, limits).range
  );
}

function useCollectionReturn(
  wallet: string | undefined,
  selected: string | undefined,
  choose: (card: string) => void,
  members: ReadonlySet<string>,
  checking: boolean,
) {
  const root = useRef<HTMLDivElement>(null);
  const key = `kasor:collection:${wallet}`;
  const pending = useRef<{ href: string; top: number }>(undefined);
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
      if (typeof saved?.href === "string" && Number.isFinite(saved.top)) {
        if (typeof saved.chosen === "string") choose(saved.chosen);
        pending.current = saved;
        sessionStorage.removeItem(key);
      }
    } catch {}
  }, [key, choose]);
  useEffect(() => {
    const target = pending.current;
    if (!target || checking) return;
    const inspected = [...members].find((card) => cardPath(card) === target.href);
    if (inspected && inspected !== selected) {
      choose(inspected);
      return;
    }
    const frame = requestAnimationFrame(() => {
      const link = Array.from(root.current?.querySelectorAll<HTMLAnchorElement>("a.yours-row") ?? []).find(
        (a) => a.getAttribute("href") === target.href,
      );
      if (!link) return;
      link.focus({ preventScroll: true });
      window.scrollBy({ top: link.getBoundingClientRect().top - target.top, behavior: "instant" });
      pending.current = undefined;
    });
    return () => cancelAnimationFrame(frame);
  });
  function remember(event: MouseEvent<HTMLDivElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element).closest("a.yours-row");
    if (!link) return;
    try {
      sessionStorage.setItem(
        key,
        JSON.stringify({
          chosen: selected,
          href: link.getAttribute("href"),
          top: link.getBoundingClientRect().top,
        }),
      );
    } catch {}
  }
  return { root, remember };
}

type Props = {
  rows: YoursRow[];
  now: bigint;
  limits?: Limits;
  runs?: Run[];
  latest?: { card: string; pulledAt: number };
  checking?: boolean;
  wallet?: string;
};

export function YoursCollection({ rows, now, limits, runs, latest, wallet, checking = false }: Props) {
  const [chosen, choose] = useState<string>();
  const cards = rows.filter((r): r is CardRow => r.kind !== "loose-bet");
  const fan = cards
    .filter((r) => inFan(r, now, limits))
    .sort((a, b) => {
      if (a.deadline === undefined && b.deadline === undefined) return 0;
      if (a.deadline === undefined) return 1;
      if (b.deadline === undefined) return -1;
      return Number(a.deadline - b.deadline);
    });
  const members = new Set(fan.map((r) => r.card));
  const index = Math.max(
    0,
    fan.findIndex((r) => r.card === chosen),
  );
  const active = fan[index];
  const newest = sortOwned(
    cards.filter((r): r is OwnedRow => r.kind === "owned" && !!r.windowEndsAt),
    "newest",
  )[0];
  const last =
    latest && latest.pulledAt >= (newest?.windowEndsAt?.getTime() ?? 0) - WINDOW_SECS * 1000
      ? latest.card
      : newest?.card;
  const passed = fan.filter((r) => r.deadline !== undefined && r.deadline <= now);
  const { root, remember } = useCollectionReturn(wallet, active?.card, choose, members, checking);
  function reveal(card: string) {
    if (members.has(card)) choose(card);
    requestAnimationFrame(() => {
      const link = root.current?.querySelector<HTMLAnchorElement>(
        members.has(card) ? ".collection-fan a" : `a[href="${cardPath(card)}"]`,
      );
      link?.focus({ preventScroll: true });
      link?.scrollIntoView({ block: "center", behavior: "instant" });
    });
  }
  const move = (step: number) =>
    choose((current) => {
      const from = Math.max(
        0,
        fan.findIndex((r) => r.card === current),
      );
      return fan[(from + step + fan.length) % fan.length]?.card;
    });
  return (
    <div ref={root} className="collection" onClickCapture={remember}>
      <div className="collection-shortcuts">
        {last && passed.length === 0 && (
          <Button variant="quiet" size="compact" onClick={() => reveal(last)}>
            Last pull
          </Button>
        )}
        {passed.length > 0 && (
          <Button
            variant="quiet"
            size="compact"
            onClick={() =>
              reveal(
                passed[(passed.findIndex((r) => r.card === active?.card) + 1) % passed.length]?.card ?? "",
              )
            }
          >
            {passed.length} {passed.length === 1 ? "deadline" : "deadlines"} passed →
          </Button>
        )}
      </div>
      {active && <CardFan cards={fan} index={index} choose={choose} move={move} now={now} />}
      {last && passed.length > 0 && (
        <Button className="fan-last" variant="quiet" size="compact" onClick={() => reveal(last)}>
          Last pull
        </Button>
      )}
      <YoursList rows={rows} runs={runs} now={now} fan={{ members, select: reveal }} />
    </div>
  );
}
