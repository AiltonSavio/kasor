"use client";

import {
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Reveal, RipStage } from "@/lib/flow";
import { accentFor, type Pack } from "@/lib/packs";
import { coverPage } from "@/lib/pageTransition";
import type { Rect } from "@/lib/rip3d/handover";
import type { PurchaseStage } from "@/lib/rip3d/words";
import { fetchRipFacts, ripDetails } from "@/lib/ripDetails";
import { ripMark } from "@/lib/ripTiming";
import { cardPath } from "@/lib/routes";
import { tickerLine } from "@/lib/ticker";
import { useMarketPrices } from "@/lib/useMarketPrices";
import type { RipCard } from "./rip3d/Rip3D";

// Only the home and pack screens start a rip, and they import the scene themselves; other screens never load it.
const Rip3D = lazy(() => import("./rip3d/Rip3D").then((m) => ({ default: m.Rip3D })));

export type RipController = {
  setStage: (stage: RipStage) => void;
  expect: (card: { address: string; imageUrl?: string }) => void;
  deliver: (reveal: Reveal, open: () => void) => void;
  fail: () => void;
};

type BeginOptions = {
  walletName?: string;
  from?: HTMLElement;
  stage?: PurchaseStage;
};
type Ctx = { begin: (pack: Pack, options?: BeginOptions) => RipController };
const RipContext = createContext<Ctx | undefined>(undefined);

export function useRip(): Ctx {
  const ctx = useContext(RipContext);
  if (!ctx) throw new Error("useRip needs a RipProvider");
  return ctx;
}

type Active = {
  id: number;
  pack: Pack;
  stage: PurchaseStage;
  walletName?: string;
  from?: { el: HTMLElement; rect: Rect };
  reveal?: Reveal;
  image?: string;
  facts?: { label: string; value: string }[];
  handedOver?: boolean;
};

export const LANDING_WAIT_MS = 10_000;

const slabOnScreen = (): HTMLImageElement | undefined => {
  const img = document.querySelector<HTMLImageElement>(".card-page-slab .slab");
  return img?.complete && img.naturalWidth > 0 ? img : undefined;
};

export function RipProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<Active>();
  const ids = useRef(0);
  const reduced = useRef(false);

  const begin = useCallback((pack: Pack, options: BeginOptions = {}): RipController => {
    const id = ++ids.current;
    reduced.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const r = options.from?.getBoundingClientRect();
    const from =
      options.from && r
        ? { el: options.from, rect: { left: r.left, top: r.top, width: r.width, height: r.height } }
        : undefined;
    setActive({ id, pack, stage: options.stage ?? "reserving", walletName: options.walletName, from });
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
      setStage: (stage) => mine((a) => ({ ...a, stage })),
      expect: (card) => {
        mine((a) => ({ ...a, image: card.imageUrl }));
        askFacts(card.address);
      },
      deliver: (reveal, open) => {
        mine((a) => ({ ...a, reveal, stage: "delivered" }));
        askFacts(reveal.card.address);
        open();
      },
      fail: () => setActive((a) => (a?.id === id ? undefined : a)),
    };
  }, []);

  const value = useMemo(() => ({ begin }), [begin]);
  const handOver = useCallback(() => setActive((a) => (a ? { ...a, handedOver: true } : a)), []);
  const inert = Boolean(active && !active.handedOver);
  return (
    <RipContext.Provider value={value}>
      <div className="rip-page" inert={inert}>
        {children}
      </div>
      {active ? (
        <Overlay
          key={active.id}
          active={active}
          reduced={reduced.current}
          onHandOver={handOver}
          onDone={() => setActive(undefined)}
        />
      ) : null}
    </RipContext.Provider>
  );
}

function Overlay({
  active,
  reduced,
  onHandOver,
  onDone,
}: {
  active: Active;
  reduced: boolean;
  onHandOver: () => void;
  onDone: () => void;
}) {
  const quotes = useMarketPrices();
  const line = tickerLine(quotes);
  const [onScreen, setOnScreen] = useState(false);
  const [cardHref, setCardHref] = useState<string>();
  useLayoutEffect(() => coverPage(), []);
  const pressed = active.from?.el;
  useLayoutEffect(() => {
    if (!pressed) return;
    const was = pressed.style.visibility;
    pressed.style.visibility = "hidden";
    return () => {
      pressed.style.visibility = was;
    };
  }, [pressed]);
  useEffect(() => {
    if (!active.reveal || onScreen) return;
    const t = setInterval(() => {
      if (!slabOnScreen()) return;
      ripMark("slab-shown");
      setOnScreen(true);
    }, 80);
    return () => clearInterval(t);
  }, [active.reveal, onScreen]);
  const deliveredCard = active.reveal?.card.address;
  useEffect(() => {
    if (!deliveredCard) return;
    const href = cardPath(deliveredCard);
    const t = setTimeout(() => {
      if (window.location.pathname === href) setOnScreen(true);
      else setCardHref(href);
    }, LANDING_WAIT_MS);
    return () => clearTimeout(t);
  }, [deliveredCard]);
  useEffect(() => {
    if (cardHref) window.location.assign(cardHref);
  }, [cardHref]);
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
    <Suspense fallback={null}>
      <Rip3D
        price={active.pack.price}
        name={active.pack.name}
        category={active.pack.category.label}
        accent={accentFor(active.pack.price)}
        card={card}
        expectImage={active.reveal?.card.imageUrl ?? active.image}
        stage={active.stage}
        walletName={active.walletName}
        from={active.from?.rect}
        reducedMotion={reduced}
        cardHref={cardHref}
        getSlabRect={() => slabOnScreen()?.getBoundingClientRect()}
        getTickerText={() => line}
        onHandOver={onHandOver}
        onDone={onDone}
      />
    </Suspense>
  );
}
