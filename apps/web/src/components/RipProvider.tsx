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
import { isPaymentStage } from "@/lib/packPayment";
import type { Pack } from "@/lib/packs";
import { coverPage } from "@/lib/pageTransition";
import type { Rect } from "@/lib/rip3d/handover";
import type { PurchaseStage } from "@/lib/rip3d/words";
import { fetchRipFacts } from "@/lib/ripDetails";
import { ripMark } from "@/lib/ripTiming";
import { PackPaymentModal } from "./PackPaymentModal";

/** The rip's layer: its scene, words and price ticker load when a rip starts, so other visits carry none of it. */
const RipOverlay = lazy(() => import("./RipOverlay").then((m) => ({ default: m.RipOverlay })));

const preloadLayer = () => {
  void import("./RipOverlay").catch(() => undefined);
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    void import("./rip3d/Rip3D").then((m) => m.preloadRip3D()).catch(() => undefined);
};

const measured = (el: HTMLElement | undefined): Active["from"] => {
  const r = el?.getBoundingClientRect();
  return el && r ? { el, rect: { left: r.left, top: r.top, width: r.width, height: r.height } } : undefined;
};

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
  /** The pressed pack, measured once the scene opens: it stays on the page while the payment is taken. */
  pressed?: HTMLElement;
  from?: { el: HTMLElement; rect: Rect };
  reveal?: Reveal;
  image?: string;
  facts?: { label: string; value: string }[];
  handedOver?: boolean;
  stayOnPage?: boolean;
  session?: string;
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
    const stage = options.stage ?? "reserving";
    const paying = isPaymentStage(stage);
    if (paying) preloadLayer();
    setActive({
      id,
      pack,
      stage,
      walletName: options.walletName,
      pressed: options.from,
      from: paying ? undefined : measured(options.from),
      stayOnPage: options.stayOnPage,
      session: options.session,
      pouchArt: options.pouchArt,
      sealPath: options.sealPath,
    });
    const mine = (fn: (a: Active) => Active) => setActive((a) => (a?.id === id ? fn(a) : a));
    /** Moves the rip on; the first stage past payment opens the scene from where the pack stands now. */
    const to = (a: Active, stage: PurchaseStage): Active =>
      a.from || stage === "delivered" || !isPaymentStage(stage)
        ? { ...a, stage, from: a.from ?? measured(a.pressed) }
        : { ...a, stage };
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
      setStage: (stage) => mine((a) => to(a, stage)),
      expect: (card) => {
        mine((a) => ({ ...a, image: card.imageUrl }));
        askFacts(card.address);
      },
      deliver: (reveal, open) => {
        mine((a) => ({ ...to(a, "delivered"), reveal }));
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
  // The payment is taken behind its dialog, over the page where Rip was pressed; the scene opens once it is confirmed.
  const paying = active && isPaymentStage(active.stage) ? active.stage : undefined;
  const inert = Boolean(active && !paying && !active.handedOver);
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
      <PackPaymentModal
        payment={paying ? { stage: paying } : undefined}
        walletName={active?.walletName ?? ""}
        onClose={() => undefined}
      />
      {active && !paying ? (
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
