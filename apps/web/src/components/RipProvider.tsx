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
import { Rip3D, type RipCard } from "./rip3d/Rip3D";

/** What the purchase calls while the pack is being torn. */
export type RipController = {
  /** Where the purchase is: while it is paying, the pack cannot be torn. */
  setStage: (stage: RipStage) => void;
  /** The Card is known before it is delivered: its facts and its texture are read now, so the rip does not wait for them later. */
  expect: (card: { address: string; imageUrl?: string }) => void;
  /** The Card has arrived: the Card's own screen is opened (`open`), and the rip hands over to it when it is drawn. */
  deliver: (reveal: Reveal, open: () => void) => void;
  /** The purchase failed: the rip ends at once. */
  fail: () => void;
};

type BeginOptions = {
  /** The paying wallet: a real one asks the Player to approve. */
  walletName?: string;
  /** The pack the Player pressed: the rip's pack travels from it, and it is hidden underneath while the rip is up. */
  from?: HTMLElement;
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
  /** The Card's image, known before the Reveal. */
  image?: string;
  facts?: { label: string; value: string }[];
  /** The Card's screen under the rip is the Player's: the page is no longer inert. */
  handedOver?: boolean;
};

/**
 * How long after delivery the rip waits to land. Ticket 118: on a phone the router's move to the Card's screen never committed, and
 * Next's router queues every later move behind one that never commits, so the move cannot be retried through the router.
 */
export const LANDING_WAIT_MS = 10_000;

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

  const begin = useCallback((pack: Pack, options: BeginOptions = {}): RipController => {
    const id = ++ids.current;
    reduced.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const r = options.from?.getBoundingClientRect();
    const from =
      options.from && r
        ? { el: options.from, rect: { left: r.left, top: r.top, width: r.width, height: r.height } }
        : undefined;
    setActive({ id, pack, stage: "reserving", walletName: options.walletName, from });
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
  // While the rip covers the window the page behind takes no focus and no keys (Enter must not press its Rip button), until the
  // rip hands over to the Card's screen. The wrapper takes no box of its own.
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
  // The rip covers the window until it is gone: no page change under it is a page transition. A layout effect, so the cover
  // is in place in the step that draws the rip, before a tap can land.
  useLayoutEffect(() => coverPage(), []);
  // The pressed pack is hidden while its copy travels and the rip is up, and shows again if the rip ends on its page.
  const pressed = active.from?.el;
  useLayoutEffect(() => {
    if (!pressed) return;
    const was = pressed.style.visibility;
    pressed.style.visibility = "hidden";
    return () => {
      pressed.style.visibility = was;
    };
  }, [pressed]);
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
  // The move to the Card's screen is the router's, and the rip waits for that screen's slab. Neither wait is open-ended: if the
  // address is still not the Card's LANDING_WAIT_MS after delivery, the move is lost, and the rip says where the Card is and has
  // the browser load the Card's screen as a page. If the address is the Card's but its slab is not drawn (its picture failed),
  // the rip lands without it, on the Card's screen under it.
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
  // The page load starts once the words that say where the Card is have been committed, so they show while it loads.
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
  );
}
