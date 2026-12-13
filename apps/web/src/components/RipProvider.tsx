"use client";

import {
  createContext,
  Fragment,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Reveal, RipStage } from "@/lib/flow";
import type { Pack } from "@/lib/packs";
import { coverPage } from "@/lib/pageTransition";
import type { Rect } from "@/lib/rip3d/handover";
import type { PurchaseStage } from "@/lib/rip3d/words";
import { fetchRipFacts } from "@/lib/ripDetails";
import { ripMark } from "@/lib/ripTiming";

/** The rip's layer: its scene, words and price ticker load when a rip starts, so other visits carry none of it. */
const RipOverlay = lazy(() => import("./RipOverlay").then((m) => ({ default: m.RipOverlay })));

/** Holds the page and hides the pressed pack from the first frame of a rip, before its layer has loaded. */
function PageHeld({ pressed }: { pressed: HTMLElement | undefined }) {
  useLayoutEffect(() => coverPage(), []);
  useLayoutEffect(() => {
    if (!pressed) return;
    const was = pressed.style.visibility;
    pressed.style.visibility = "hidden";
    return () => {
      pressed.style.visibility = was;
    };
  }, [pressed]);
  return null;
}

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
  /** The Card lands on this page's own slab (another app's checkout window), never on Kasor's Card screen. */
  stayOnPage?: boolean;
  /** The token checkout the Pack was paid through: it rides in the Card's address. */
  session?: string;
  /** The Destination token the Pack is ripped for: the ribbon carries its price. None prints Kasor's wordmark. */
  destination?: string;
  sealPath?: string;
  pouchArt?: string;
};
type Ctx = { begin: (pack: Pack, options?: BeginOptions) => RipController };
const RipContext = createContext<Ctx | undefined>(undefined);

export function useRip(): Ctx {
  const ctx = useContext(RipContext);
  if (!ctx) throw new Error("useRip needs a RipProvider");
  return ctx;
}

export type Active = {
  id: number;
  pack: Pack;
  stage: PurchaseStage;
  walletName?: string;
  from?: { el: HTMLElement; rect: Rect };
  reveal?: Reveal;
  image?: string;
  facts?: { label: string; value: string }[];
  handedOver?: boolean;
  stayOnPage?: boolean;
  session?: string;
  destination?: string;
  sealPath?: string;
  pouchArt?: string;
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
    setActive({
      id,
      pack,
      stage: options.stage ?? "reserving",
      walletName: options.walletName,
      from,
      stayOnPage: options.stayOnPage,
      session: options.session,
      destination: options.destination,
      pouchArt: options.pouchArt,
      sealPath: options.sealPath,
    });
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
  const page = useRef<HTMLDivElement>(null);
  const focusOnLanding = useRef(false);
  const handOver = useCallback(() => {
    focusOnLanding.current = true;
    setActive((a) => (a ? { ...a, handedOver: true } : a));
  }, []);
  const inert = Boolean(active && !active.handedOver);
  useLayoutEffect(() => {
    if (inert || !focusOnLanding.current) return;
    focusOnLanding.current = false;
    page.current?.querySelector<HTMLElement>(".inspection h1")?.focus({ preventScroll: true });
  }, [inert]);
  return (
    <RipContext.Provider value={value}>
      <div ref={page} className="rip-page" inert={inert}>
        {children}
      </div>
      {active ? (
        <Fragment key={active.id}>
          <PageHeld pressed={active.from?.el} />
          <Suspense fallback={null}>
            <RipOverlay
              active={active}
              reduced={reduced.current}
              onHandOver={handOver}
              onDone={() => setActive(undefined)}
            />
          </Suspense>
        </Fragment>
      ) : null}
    </RipContext.Provider>
  );
}
