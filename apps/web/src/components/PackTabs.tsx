"use client";

import { type KeyboardEvent, useState } from "react";
import type { Pack } from "@/lib/packs";
import { CardGrid } from "./CardGrid";
import { WhatsInside } from "./WhatsInside";

const TABS = [
  { key: "inside", label: "What's inside" },
  { key: "pulls", label: "Latest pulls" },
] as const;

/** Under the pack, as on Jupiter: "What's inside" (the rarity chart, then the cards) and "Latest pulls". */
export function PackTabs({ pack }: { pack: Pack }) {
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("inside");
  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = tab === "inside" ? "pulls" : "inside";
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };
  return (
    <section className="pack-tabs">
      <div className="tabs" role="tablist" aria-label="About this pack">
        {TABS.map((t) => (
          <button
            key={t.key}
            id={`tab-${t.key}`}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            aria-controls={`panel-${t.key}`}
            tabIndex={tab === t.key ? 0 : -1}
            className={tab === t.key ? "tab on" : "tab"}
            onClick={() => setTab(t.key)}
            onKeyDown={move}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === "inside" ? (
          <>
            <WhatsInside pack={pack} />
            <CardGrid code={pack.code} view="cards" />
          </>
        ) : (
          <CardGrid code={pack.code} view="pulls" />
        )}
      </div>
    </section>
  );
}
