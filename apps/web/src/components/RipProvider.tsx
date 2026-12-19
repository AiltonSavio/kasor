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
import { forgetLandingRip, keepLandingRip, takeLandingRip } from "@/lib/ripLanding";
import { ripMark } from "@/lib/ripTiming";
import { PackPaymentModal } from "./PackPaymentModal";
import { preloadScene } from "./ripPreload";

/** The rip's layer: its scene, words and price ticker load when a rip starts, so other visits carry none of it. */
const RipOverlay = lazy(() => import("./RipOverlay").then((m) => ({ default: m.RipOverlay })));

/** Where the pressed pack stands now; a pack the page has since replaced gives no starting place. */
const measured = (el: HTMLElement | undefined): Active["from"] => {
  if (!el?.isConnected) return undefined;
  const r = el.getBoundingClientRect();
  return { el, rect: { left: r.left, top: r.top, width: r.width, height: r.height } };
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

/** What the tear needs of a delivered Card. */
export type Delivered = Pick<Reveal, "card">;

export type RipController = {
  problem?: (message?: string) => void;
  setStage: (stage: RipStage) => void;
  expect: (card: { address: string; imageUrl?: string }) => void;
  /** The Card is delivered: the tear plays with it, and `open` goes to its screen. */
  deliver: (reveal: Delivered, open: () => void) => void;
  /** Ends the rip. A message shows in the payment dialog when the payment itself failed; the scene just closes. */
  fail: (message?: string) => void;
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
  sealImage?: string;
  sealName?: string;
  /** False plays no scene: the payment's dialog shows its steps, then the page shows the Card itself. */
  scene?: boolean;
  /** False winds no ribbon round the Card. */
  ribbon?: boolean;
  /** The picture on the Card's back; null leaves it plain. Unset, the seal's picture is used. */
  back?: string | null;
};
/** What a delivered rip needs to play its reveal after a full page load of its Card's screen. */
type Landing = {
  pack: Pack;
  card: Delivered["card"];
  options: Omit<BeginOptions, "from" | "stage" | "stayOnPage" | "scene">;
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
  /** Why the payment failed, shown in its dialog until the Player closes it. */
  failed?: string;
  problem?: string;
  reveal?: Delivered;
  image?: string;
  facts?: { label: string; value: string }[];
  handedOver?: boolean;
  stayOnPage?: boolean;
  session?: string;
  destination?: string;
  sealPath?: string;
  sealImage?: string;
  sealName?: string;
  ribbon?: boolean;
  back?: string | null;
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
    if (paying) void preloadScene(pack, options, reduced.current);
    setActive({
      id,
      pack,
      stage,
      walletName: options.walletName,
      pressed: options.from,
      from: paying ? undefined : measured(options.from),
      stayOnPage: options.stayOnPage,
      session: options.session,
      destination: options.destination,
      sealPath: options.sealPath,
      sealImage: options.sealImage,
      sealName: options.sealName,
      ribbon: options.ribbon,
      back: options.back,
    });
    const scene = options.scene !== false;
    const mine = (fn: (a: Active) => Active) => setActive((a) => (a?.id === id ? fn(a) : a));
    /** Moves the rip on; the first stage past payment opens the scene from where the pack stands now. */
    const to = (a: Active, stage: PurchaseStage): Active =>
      isPaymentStage(stage) ? { ...a, stage } : { ...a, stage, from: a.from ?? measured(a.pressed) };
    /** With no scene the rip ends once the payment is taken: the page shows the Card itself. */
    const past = (stage: PurchaseStage) =>
      scene
        ? mine((a) => to(a, stage))
        : setActive((a) => (a?.id !== id ? a : isPaymentStage(stage) ? { ...a, stage } : undefined));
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
      setStage: past,
      problem: (problem) => mine((a) => (a.problem === problem ? a : { ...a, problem })),
      expect: (card) => {
        if (!scene) return;
        mine((a) => ({ ...a, image: card.imageUrl }));
        askFacts(card.address);
      },
      deliver: (reveal, open) => {
        if (!scene) return open();
        if (!options.stayOnPage) {
          const { from: _from, stage: _stage, stayOnPage: _stay, scene: _scene, ...kept } = options;
          const landing: Landing = { pack, card: reveal.card, options: kept };
          keepLandingRip(sessionStorage, reveal.card.address, landing, Date.now());
        }
        mine((a) => ({ ...to(a, "delivered"), reveal }));
        askFacts(reveal.card.address);
        open();
      },
      fail: (message) =>
        setActive((a) =>
          a?.id !== id ? a : message && isPaymentStage(a.stage) ? { ...a, failed: message } : undefined,
        ),
    };
  }, []);

  // The move to the Card's screen became a full page load: the delivered rip plays its reveal here.
  useLayoutEffect(() => {
    const landing = takeLandingRip<Landing>(sessionStorage, window.location.pathname, Date.now());
    if (landing)
      begin(landing.pack, { ...landing.options, stage: "delivered" }).deliver(
        { card: landing.card },
        () => {},
      );
  }, [begin]);
  const done = useCallback(() => {
    forgetLandingRip(sessionStorage);
    setActive(undefined);
  }, []);

  const value = useMemo(() => ({ begin }), [begin]);
  const page = useRef<HTMLDivElement>(null);
  const focusOnLanding = useRef(false);
  const close = useCallback(() => setActive((a) => (a?.failed ? undefined : a)), []);
  const handOver = useCallback(() => {
    forgetLandingRip(sessionStorage);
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
        payment={paying ? { stage: paying, failed: active?.failed, problem: active?.problem } : undefined}
        walletName={active?.walletName ?? ""}
        onClose={close}
      />
      {active && !paying ? (
        <Fragment key={active.id}>
          <PageHeld pressed={active.from?.el} />
          <Suspense fallback={null}>
            <RipOverlay active={active} reduced={reduced.current} onHandOver={handOver} onDone={done} />
          </Suspense>
        </Fragment>
      ) : null}
    </RipContext.Provider>
  );
}
