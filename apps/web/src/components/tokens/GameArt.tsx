import { useState } from "react";
import type { PackCardItem } from "@/lib/data/packPages";
import { accentFor, type Pack } from "@/lib/packs";
import type { PackMark } from "@/lib/pouchFace";
import { PackArt } from "../PackArt";
import { Skeleton } from "../Skeletons";
import { GameFx } from "./GameFx";

type PouchProps = { pack: Pack; seal: PackMark };

function Pouch({ pack, seal }: PouchProps) {
  return (
    <PackArt pack={pack} accent={accentFor(pack.price)} {...seal} sizes="(min-width: 900px) 140px, 22vw" />
  );
}

export function RoomArt({ low, high, seal }: { low: Pack; high: Pack; seal: PackMark }) {
  return (
    <div className="game-scene room-scene">
      <div>
        <Pouch pack={low} seal={seal} />
      </div>
      <div>
        <Pouch pack={high} seal={seal} />
      </div>
      <GameFx scene="room" />
    </div>
  );
}

export function SplitArt(props: PouchProps) {
  return (
    <div className="game-scene split-scene">
      {["nw", "ne", "sw", "se"].map((corner) => (
        <div key={corner} className={`game-piece ${corner}`}>
          <Pouch {...props} />
        </div>
      ))}
      <GameFx scene="split" />
    </div>
  );
}

function Slab({ src }: { src?: string }) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  return (
    <div className="game-slab">
      <span className="slab-contact" />
      {state === "loading" && <Skeleton />}
      {state === "failed" && <span className="slab-placeholder" />}
      {src && state !== "failed" && (
        // biome-ignore lint/performance/noImgElement: Collector Crypt's own Card image.
        <img src={src} alt="" onLoad={() => setState("loaded")} onError={() => setState("failed")} />
      )}
    </div>
  );
}

/** The two pulled Cards a Battle shows: the first two with different pictures. */
export function battleSlabs(items: PackCardItem[] = []) {
  const first = items.find((card) => card.image)?.image;
  return [first, items.find((card) => card.image && card.image !== first)?.image ?? first];
}

export function BattleArt({ items, loading }: { items?: PackCardItem[]; loading: boolean }) {
  const [first, second] = battleSlabs(items);
  if (!first && !loading) return null;
  return (
    <div className="game-scene battle-scene">
      <Slab key={`left-${first}`} src={first} />
      <Slab key={`right-${second}`} src={second} />
      <GameFx scene="battle" />
    </div>
  );
}
