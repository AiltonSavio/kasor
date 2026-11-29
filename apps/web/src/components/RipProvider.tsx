"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Reveal } from "@/lib/flow";
import { accentFor, type Pack } from "@/lib/packs";
import { coverPage } from "@/lib/pageTransition";
import { fetchRipFacts, ripDetails } from "@/lib/ripDetails";
import { ripMark } from "@/lib/ripTiming";
import { tickerLine } from "@/lib/ticker";
import { useMarketPrices } from "@/lib/useMarketPrices";
import { Rip3D, type RipCard } from "./rip3d/Rip3D";

/** What the purchase calls while the pack is being torn. */
export type RipController = {
  /** One plain line while the pack is held ("Approve in your wallet"). */
  setStatus: (line: string) => void;
  /** The Card is known before it is delivered: its facts and its texture are read now, so the rip does not wait for them later. */
  expect: (card: { address: string; imageUrl?: string }) => void;
  /** The Card has arrived: the Card's own screen is opened (`open`), and the rip hands over to it when it is drawn. */
  deliver: (reveal: Reveal, open: () => void) => void;
  /** The purchase failed: the rip ends at once. */
  fail: () => void;
};

type Ctx = { begin: (pack: Pack) => RipController };
const RipContext = createContext<Ctx | undefined>(undefined);

export function useRip(): Ctx {
  const ctx = useContext(RipContext);
  if (!ctx) throw new Error("useRip needs a RipProvider");
  return ctx;
}

type Active = {
  id: number;
  pack: Pack;
  status: string;
  reveal?: Reveal;
  /** The Card's image, known before the Reveal. */
  image?: string;
  facts?: { label: string; value: string }[];
};

/** The slab of the Card's own screen, once it is drawn with its image loaded: the rip lands on exactly this. */
const slabOnScreen = (): HTMLImageElement | undefined => {
  const img = document.querySelector<HTMLImageElement>(".card-page-slab .slab");
  return img?.complete && img.naturalWidth > 0 ? img : undefined;
};

/**
 * Owns the 3D rip so it survives the move to the Card's own screen: it is mounted above the pages, covers the window, and fades
 * away when the slab has landed on the screen's own slab.
 */
export function RipProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<Active>();
  const ids = useRef(0);
  const reduced = useRef(false);

  const begin = useCallback((pack: Pack): RipController => {
    const id = ++ids.current;
    reduced.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setActive({ id, pack, status: "" });
    const mine = (fn: (a: Active) => Active) => setActive((a) => (a?.id === id ? fn(a) : a));
    let asked: string | undefined;
    const askFacts = (card: string) => {
      if (asked === card) return;
      asked = card;
      void fetchRipFacts(card).then((facts) => {
        ripMark("facts");
        mine((a) => ({ ...a, facts }));
      });
    };
    return {
      setStatus: (line) => mine((a) => ({ ...a, status: line })),
      expect: (card) => {
        mine((a) => ({ ...a, image: card.imageUrl }));
        askFacts(card.address);
      },
      deliver: (reveal, open) => {
        mine((a) => ({ ...a, reveal }));
        askFacts(reveal.card.address);
        open();
      },
      fail: () => setActive((a) => (a?.id === id ? undefined : a)),
    };
  }, []);

  const value = useMemo(() => ({ begin }), [begin]);
  return (
    <RipContext.Provider value={value}>
      {children}
      {active ? (
        <Overlay
          key={active.id}
          active={active}
          reduced={reduced.current}
          onDone={() => setActive(undefined)}
        />
      ) : null}
    </RipContext.Provider>
  );
}

function Overlay({ active, reduced, onDone }: { active: Active; reduced: boolean; onDone: () => void }) {
  const quotes = useMarketPrices();
  const line = tickerLine(quotes);
  const [onScreen, setOnScreen] = useState(false);
  // The rip covers the window until it is gone: no page change under it is a page transition. A layout effect, so the cover
  // is in place in the step that draws the rip, before a tap can land.
  useLayoutEffect(() => coverPage(), []);
  // The Card is handed to the rip only when its own screen has drawn the slab, so the rip knows exactly where to land.
  useEffect(() => {
    if (!active.reveal || onScreen) return;
    const t = setInterval(() => {
      if (!slabOnScreen()) return;
      ripMark("slab-shown");
      setOnScreen(true);
    }, 80);
    return () => clearInterval(t);
  }, [active.reveal, onScreen]);
  const factsSettled = active.facts !== undefined;
  const card: RipCard | undefined =
    active.reveal && onScreen && factsSettled
      ? {
          name: active.reveal.card.name,
          imageUrl: active.reveal.card.imageUrl,
          details: ripDetails(active.facts ?? [], active.reveal.card.rarity),
        }
      : undefined;
  return (
    <Rip3D
      price={active.pack.price}
      category={active.pack.category.label}
      accent={accentFor(active.pack.price)}
      card={card}
      expectImage={active.reveal?.card.imageUrl ?? active.image}
      status={active.status}
      reducedMotion={reduced}
      getSlabRect={() => slabOnScreen()?.getBoundingClientRect()}
      getFloorRect={() => undefined}
      getTickerText={() => line}
      onHandOver={() => undefined}
      onDone={onDone}
    />
  );
}
