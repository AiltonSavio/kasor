"use client";

import { usePathname } from "next/navigation";
import {
  type CSSProperties,
  createContext,
  type PointerEvent,
  type ReactNode,
  type TouchEvent,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { preload } from "react-dom";
import type { LoanTerms } from "@/lib/borrow";
import {
  browserStorage,
  createGuide,
  type GuideEnd,
  guideStepper,
  guideSwipe,
  guideTap,
  isTap,
  runWithGuide,
  type StoryId,
  sidewaysMove,
} from "@/lib/guideState";
import type { GuideCoin, GuideFigure } from "@/lib/guideSteps";
import { storySteps, storyToOffer } from "@/lib/guideStories";
import { packArtFor, packInkFor } from "@/lib/packArt";
import { categoryOf, formatPrice } from "@/lib/packs";
import { showQuietly } from "@/lib/quietFocus";
import { SEAL_KNOCKOUT, SEAL_VIEW } from "@/lib/seal";
import { useLoanLimits } from "@/lib/useLoanLimits";
import { Button } from "./Button";
import { Info } from "./Info";
import { InfoTail } from "./InfoTail";
import { PackFace } from "./PackArt";
import { useFullScreenFlow } from "./useNav";

type GuideApi = {
  /** Shows a story now (from "How it works", Borrow by default); resolves when it is finished or skipped. */
  openGuide: (story?: StoryId) => Promise<GuideEnd>;
  /**
   * Before a purchase: shows the first-time guide when it has not been seen. "go" only after a step that says so (the last
   * step or "Skip and continue"); "cancel" when the Player closed it any other way, and nothing may be spent. Call it before
   * any wallet approval.
   */
  beforePurchase: () => Promise<"go" | "cancel">;
};

const GuideContext = createContext<GuideApi>({
  openGuide: async () => "skipped",
  beforePurchase: async () => "go",
});

export const useGuide = () => useContext(GuideContext);

const SLAB = "/slab-glimmer-otter.webp";
const TORN_PACK = "/guide/pack-torn.webp";
const SEAL = "/guide/seal.webp";
const K_SEAL = "/guide/seal-k.webp";
const NODE = "/guide/node.webp";
const COIN = { yes: "/guide/coin-yes.webp", no: "/guide/coin-no.webp" };
const KEY = { gold: "/guide/key-gold.webp", brass: "/guide/key-brass.webp" };
/** The sample pack of the Pack Split story: the $25 Pokémon pouch. */
const SPLIT_POUCH = packArtFor({ name: "", price: 25, category: "Pokémon" });

/** The art each step shows: the next step's is fetched while this one is read. */
const ART: Record<GuideFigure["kind"], string[]> = {
  pack: [TORN_PACK, SLAB],
  choices: [SLAB],
  borrow: [SLAB, SEAL],
  repay: [SLAB, SEAL],
  split: [K_SEAL],
  timeline: [NODE],
  coins: [COIN.yes, COIN.no],
  claim: [COIN.yes, SEAL],
  seats: [SPLIT_POUCH, KEY.gold, KEY.brass],
  answers: [KEY.gold],
  won: [SLAB, SEAL],
};

/** The sample Card in its slab, on the vault's floor; marked Example where it could read as the Player's own. */
function Slab({
  example,
  reflect,
  children,
}: {
  example?: boolean;
  reflect?: boolean;
  children?: ReactNode;
}) {
  return (
    <span className="g-slab">
      {/* biome-ignore lint/performance/noImgElement: a static sample slab */}
      <img className={reflect ? "g-reflect" : undefined} src={SLAB} alt="" draggable={false} />
      {example ? <span className="story-example">Example</span> : null}
      {children}
    </span>
  );
}

/** The torn pack's lettering, set over its art as the pack screen sets it: the seal, the franchise and the price. */
function TornPackFace({ price }: { price: number }) {
  const { ink, shadow } = packInkFor(price);
  const seal = 74;
  return (
    <svg viewBox="0 0 520 900" aria-hidden="true" style={{ filter: `drop-shadow(0 1px 1.5px ${shadow})` }}>
      <path
        fill={ink}
        fillRule="evenodd"
        d={SEAL_KNOCKOUT}
        transform={`translate(${260 - seal / 2} 196) scale(${seal / SEAL_VIEW})`}
      />
      <text x="260" y="318" textAnchor="middle" fill={ink} className="pack-face-sans g-pack-category">
        {categoryOf("pokemon_50").label.toUpperCase()}
      </text>
      <text x="260" y="760" textAnchor="middle" fill={ink} className="pack-face-sans g-pack-price">
        {formatPrice(price)}
      </text>
    </svg>
  );
}

/** A brass check seal: what is done. */
function Check() {
  return (
    <span className="g-check" aria-hidden="true">
      {/* biome-ignore lint/performance/noImgElement: static seal art */}
      <img src={SEAL} alt="" draggable={false} />
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M6 12.5l4 4L18 8" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
      </svg>
    </span>
  );
}

/** A Yes or No coin with its word (and a price) engraved on its blank enamel face by code, and a figure under it. */
function Coin({ side, coin, children }: { side: "yes" | "no"; coin: GuideCoin; children?: ReactNode }) {
  const said = coin.price ? `${coin.face} ${coin.price}` : coin.face;
  return (
    <span className={`g-coin g-coin-${side}${coin.dim ? " dim" : ""}`}>
      <span className="g-coin-face" role="img" aria-label={said}>
        {/* biome-ignore lint/performance/noImgElement: static coin art */}
        <img className="g-coin-art" src={COIN[side]} alt="" draggable={false} />
        <svg className="g-coin-text" viewBox="0 0 100 100" aria-hidden="true">
          <text x="50" y={coin.price ? 50 : 61} textAnchor="middle" className="g-coin-word">
            {coin.face}
          </text>
          {coin.price ? (
            <text x="50" y="72" textAnchor="middle" className="g-coin-price">
              {coin.price}
            </text>
          ) : null}
        </svg>
        {children}
      </span>
      {coin.under ? <span className="g-coin-under">{coin.under}</span> : null}
    </span>
  );
}

/** A brass seal with words engraved on it by code (the art is blank), in the seal's own units so they scale with it. */
function Seal({ children }: { children?: ReactNode }) {
  return (
    <span className="g-seal">
      {/* biome-ignore lint/performance/noImgElement: static seal art */}
      <img src={SEAL} alt="" draggable={false} />
      <svg viewBox="0 0 100 100" aria-hidden="true">
        {children}
      </svg>
    </span>
  );
}

/** The one object of a step under the spotlight, with its numbers. Never a button: nothing here is pressed. */
function Figure({ figure }: { figure: GuideFigure }) {
  switch (figure.kind) {
    case "pack":
      return (
        <div className="story-fig g-pack">
          <div className="g-rise">
            {/* biome-ignore lint/performance/noImgElement: static pack art */}
            <img className="g-pack-back" src={TORN_PACK} alt="" draggable={false} />
            <Slab example />
            <span className="g-pack-front">
              {/* biome-ignore lint/performance/noImgElement: static pack art */}
              <img src={TORN_PACK} alt="" draggable={false} />
              <TornPackFace price={figure.price} />
            </span>
          </div>
          <p className="g-caption">{figure.caption}</p>
        </div>
      );
    case "choices":
      return (
        <div className="story-fig g-choices">
          <Slab reflect />
          <ul className="g-labels">
            {figure.options.map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        </div>
      );
    case "borrow":
      return (
        <div className="story-fig g-borrow">
          <Slab reflect>
            <Seal>
              <text x="50" y="55" textAnchor="middle" className="g-seal-price">
                {figure.price}
              </text>
              <text x="50" y="72" textAnchor="middle" className="g-seal-label">
                Buyback Price
              </text>
            </Seal>
          </Slab>
          <div className="g-gauge" style={{ "--cap": figure.cap, "--fill": figure.fill } as CSSProperties}>
            <span className="g-gauge-mark">{figure.upTo}</span>
            <span className="g-gauge-bar">
              <span className="g-gauge-fill" />
            </span>
          </div>
          <p className="g-under">{figure.borrowed}</p>
          <p className="g-notes">
            <span>{figure.notes[0]}</span>
            <span>{figure.notes[1]}</span>
          </p>
        </div>
      );
    case "repay":
      return (
        <div className="story-fig g-repay">
          <Slab example>
            <span className="g-plaque">
              <Check />
              {figure.caption}
            </span>
          </Slab>
          <p className="g-big g-paid">
            {figure.amount}
            <span className="g-big-label">paid back</span>
          </p>
        </div>
      );
    case "split":
      return (
        <div className="story-fig g-split" style={{ "--cut": figure.fraction } as CSSProperties}>
          <p className="g-big g-price">
            {figure.price}
            <span className="g-big-label">Buyback Price</span>
          </p>
          <span className="g-kseal" aria-hidden="true">
            {/* biome-ignore lint/performance/noImgElement: static seal art */}
            <img className="g-kseal-loan" src={K_SEAL} alt="" draggable={false} />
            {/* biome-ignore lint/performance/noImgElement: static seal art */}
            <img className="g-kseal-rest" src={K_SEAL} alt="" draggable={false} />
          </span>
          <p className="g-split-labels">
            <span className="g-split-part">
              <strong>{figure.loan}</strong> Loan
            </span>
            <span className="g-split-part">
              <strong>{figure.rest}</strong> to you
            </span>
          </p>
        </div>
      );
    case "timeline":
      return (
        <ol className="story-fig g-timeline">
          {figure.points.map((point, i) => (
            <li key={point} className={i === 1 ? "g-point big" : "g-point"}>
              {/* biome-ignore lint/performance/noImgElement: static node art */}
              <img src={NODE} alt="" draggable={false} />
              <span>{point}</span>
            </li>
          ))}
        </ol>
      );
    case "coins":
      return (
        <div className="story-fig g-coins">
          <div className="g-coin-pair">
            <Coin side="yes" coin={figure.yes} />
            <Coin side="no" coin={figure.no} />
          </div>
          {figure.caption ? <p className="g-caption">{figure.caption}</p> : null}
        </div>
      );
    case "claim":
      return (
        <div className="story-fig g-claim">
          <Coin side="yes" coin={{ face: "Yes" }}>
            <Check />
          </Coin>
          <p className="g-big g-paid">
            {figure.amount}
            <span className="g-big-label">{figure.caption}</span>
          </p>
        </div>
      );
    case "seats":
      return (
        <div className="story-fig g-seats">
          <div className="g-seats-stage">
            <PackFace
              className="g-seats-pack"
              src={SPLIT_POUCH}
              price={figure.price}
              category={figure.category}
            />
            {Array.from({ length: figure.of }, (_, i) => (
              // biome-ignore lint/performance/noImgElement: static key art
              <img
                // biome-ignore lint/suspicious/noArrayIndexKey: the keys are places around the pack, fixed in number
                key={i}
                className={`g-key g-key-${i + 1}${i < figure.taken ? " gold" : ""}`}
                src={i < figure.taken ? KEY.gold : KEY.brass}
                alt=""
                draggable={false}
              />
            ))}
          </div>
          <p className="g-caption">{figure.caption}</p>
        </div>
      );
    case "answers":
      return (
        <div className="story-fig g-answers">
          <p className="g-question">{figure.question}</p>
          <ul className="g-answer-list">
            {figure.answers.map((a, i) => (
              <li key={a.label} className={i === figure.picked ? "g-answer picked" : "g-answer"}>
                {i === figure.picked ? (
                  // biome-ignore lint/performance/noImgElement: static key art
                  <img className="g-answer-key" src={KEY.gold} alt="Your answer:" draggable={false} />
                ) : null}
                <span className="g-answer-label">{a.label}</span>
                <strong>{a.price}</strong>
              </li>
            ))}
          </ul>
        </div>
      );
    case "won":
      return (
        <div className="story-fig g-repay g-won">
          <Slab example>
            <span className="g-plaque">
              <Check />
              {figure.caption}
            </span>
          </Slab>
        </div>
      );
  }
}

/** What a tap lands on that is its own control, not the screen's tap to move. */
const CONTROLS = "button, a, input, select, textarea, label, summary, [role='button']";

/**
 * "How it works" (round 31, G1 · Spotlit object): one progress bar per step, "How it works", Skip (before a purchase) and one X
 * at the top; one real object under the spotlight with its numbers, the title and at most one line, centred between the bars
 * and Next; Next fixed at the bottom with a quiet Back from step 2, Got it on the last. A sideways swipe is Next or Back, and
 * on a touch screen a tap on the left third is Back and anywhere else Next, as in stories apps (ticket 103).
 */
export function GuideStory({
  story = "borrow",
  purchase,
  startAt = 0,
  limits: fixed,
  onEnd,
}: {
  /** Which feature's story to tell. */
  story?: StoryId;
  /** Before a first purchase: Skip goes on to it, the X cancels it. */
  purchase: boolean;
  /** The step to open on, from 0 (the dev screens open each step). */
  startAt?: number;
  /** Terms to state instead of the Config's (the dev screens' fixed figures). */
  limits?: LoanTerms;
  onEnd: (how: GuideEnd) => void;
}) {
  // the network's declared terms until its Config is read, then the Config's: the same read the borrow screens use
  const live = useLoanLimits();
  const limits = fixed ?? live;
  const steps = useMemo(() => storySteps(story)(limits), [story, limits]);
  const stepper = useRef<ReturnType<typeof guideStepper> | undefined>(undefined);
  if (!stepper.current) {
    stepper.current = guideStepper(steps.length);
    for (let i = 0; i < startAt; i++) stepper.current.next();
  }
  const [, rerender] = useState(0);
  const touch = useRef<{ x: number; y: number; at: number } | undefined>(undefined);
  // an (i) open when the finger went down: that tap closes it and does nothing else
  const infoWasOpen = useRef(false);
  // when the step last scrolled: a finger that stops a scroll is not a tap. Read at the finger's lift, so the last frame of
  // the scroll it stopped, which can arrive just after it went down, counts too
  const scrolledAt = useRef(Number.NEGATIVE_INFINITY);

  const s = stepper.current;
  const step = steps[s.index] ?? steps[0];
  // A step taller than the screen scrolls inside the body (a small phone, large text). The body then takes focus itself, so
  // a keyboard can scroll it; a step that fits adds no stop between the X and Next.
  const body = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  const shown = s.index;
  // biome-ignore lint/correctness/useExhaustiveDependencies: each step is measured when it is shown
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => setScrolls(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // the step's art arrives after its words, and the window can turn or resize
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    if (el.firstElementChild) sizes.observe(el.firstElementChild);
    return () => sizes.disconnect();
  }, [shown]);
  const last = s.index === steps.length - 1;
  const coming = steps[s.index + 1];
  if (coming) for (const src of ART[coming.figure.kind]) preload(src, { as: "image" });
  const close = () => onEnd(purchase ? "cancelled" : "skipped");
  const next = () => {
    if (s.next() === "finished") onEnd("finished");
    else rerender((n) => n + 1);
  };
  const back = () => {
    s.back();
    rerender((n) => n + 1);
  };
  // a swipe or a tap never finishes the guide: on the last step only Got it does, since it may go on to a purchase
  const go = (move: "next" | "back") => {
    if (s.go(move)) rerender((n) => n + 1);
  };
  if (!step) return null;

  return (
    <StoryDialog
      onCancel={close}
      onPointerDownCapture={(e) => {
        // before the (i)'s own outside-tap listener closes it
        infoWasOpen.current = !!e.currentTarget.querySelector('[aria-expanded="true"]');
      }}
      onTouchStart={(e) => {
        const t = e.touches[0];
        touch.current =
          e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY, at: e.timeStamp } : undefined;
      }}
      onTouchEnd={(e) => {
        const from = touch.current;
        const t = e.changedTouches[0];
        touch.current = undefined;
        if (!from || !t) return;
        const dx = t.clientX - from.x;
        const dy = t.clientY - from.y;
        const swipe = guideSwipe(dx, dy);
        if (swipe) return go(swipe);
        const tap = isTap({
          dx,
          dy,
          heldMs: e.timeStamp - from.at,
          sinceScrollMs: from.at - scrolledAt.current,
        });
        if (!tap || infoWasOpen.current || (e.target as Element).closest(CONTROLS)) return;
        // the click the browser would send next would land on whatever the new step puts under the finger
        e.preventDefault();
        const screen = e.currentTarget.getBoundingClientRect();
        go(guideTap(t.clientX - screen.left, screen.width));
      }}
    >
      <div className="story-top">
        <ol className="story-bars" aria-hidden="true">
          {s.segments.map((seg, i) => (
            <li key={steps[i]?.title} className={`story-bar ${seg}`}>
              <span className="story-bar-fill" />
            </li>
          ))}
        </ol>
        <div className="story-head">
          <h2 className="story-name">How it works</h2>
          <span className="visually-hidden" aria-live="polite">
            {s.counter}: {step.title}
          </span>
          {purchase ? (
            <Button variant="quiet" size="text" className="story-skip" onClick={() => onEnd("skipped")}>
              Skip
            </Button>
          ) : null}
          <button type="button" className="story-x" aria-label="Close" onClick={close}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>
      <div className="story-beam" aria-hidden="true" />
      <div
        ref={body}
        className="story-body guide"
        onScroll={(e) => {
          scrolledAt.current = e.timeStamp;
        }}
        {...(scrolls ? { tabIndex: 0, role: "group", "aria-label": `${s.counter}: ${step.title}` } : {})}
      >
        <div className={`story-block g-step-${s.index + 1}`} key={s.index}>
          <div className="story-figure">
            <Figure figure={step.figure} />
          </div>
          <h3 className="story-title">{step.title}</h3>
          {step.line ? (
            <p className="story-line">
              {step.detail ? (
                <InfoTail text={step.line}>
                  <Info label="the rule">{step.detail}</Info>
                </InfoTail>
              ) : (
                step.line
              )}
            </p>
          ) : null}
        </div>
      </div>
      <div className="story-actions guide-actions">
        {/* on step 1 Back keeps its place, unseen and out of reach, so Next has the same box on every step */}
        <Button variant="quiet" className="story-back" aria-label="Back" onClick={back} inert={s.index === 0}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </Button>
        <Button variant="primary" className="story-next" onClick={next}>
          {last ? "Got it" : "Next"}
        </Button>
      </div>
    </StoryDialog>
  );
}

/**
 * Mounted once in the layout: opens a story from "How it works", the Borrow story before a first purchase, and the Predictions
 * and Pack Split stories the first time their screens are opened.
 */
export function GuideProvider({ children }: { children: ReactNode }) {
  // each story's first-time offer is remembered on its own
  const guides = useRef<Partial<Record<StoryId, ReturnType<typeof createGuide>>>>({});
  const guideFor = useCallback(
    (id: StoryId) => (guides.current[id] ??= createGuide(browserStorage(), id)),
    [],
  );
  const finish = useRef<((end: GuideEnd) => void) | undefined>(undefined);
  const [open, setOpen] = useState(0);
  const [story, setStory] = useState<StoryId>("borrow");
  const [purchase, setPurchase] = useState(false);

  const show = useCallback((id: StoryId, forPurchase: boolean) => {
    setStory(id);
    setPurchase(forPurchase);
    setOpen((n) => n + 1);
    return new Promise<GuideEnd>((resolve) => {
      finish.current = resolve;
    });
  }, []);

  const end = (how: GuideEnd) => {
    // Only a step the Player took counts as seen; closing the purchase guide without one cancels the purchase.
    if (how !== "cancelled") guideFor(story).markSeen();
    setOpen(0);
    finish.current?.(how);
    finish.current = undefined;
  };

  const api = useMemo<GuideApi>(
    () => ({
      openGuide: (id = "borrow") => show(id, false),
      beforePurchase: async () =>
        (
          await runWithGuide(
            guideFor("borrow"),
            () => show("borrow", true),
            async () => "go" as const,
          )
        ).proceeded
          ? "go"
          : "cancel",
    }),
    [show, guideFor],
  );

  // The browser's Back (or any move to another page) while the guide is open for a purchase cancels it.
  const pathname = usePathname();
  // The first time the Player opens Predictions or Pack Split, that feature's story is offered once (ticket 104).
  useEffect(() => {
    if (open) return;
    const offer = storyToOffer(pathname, (id) => !guideFor(id).shouldShow());
    if (offer) void show(offer, false);
  }, [pathname, open, guideFor, show]);
  const openedAt = useRef(pathname);
  useEffect(() => {
    if (!open) {
      openedAt.current = pathname;
      return;
    }
    if (purchase && pathname !== openedAt.current) end("cancelled");
    // biome-ignore lint/correctness/useExhaustiveDependencies: only a change of page matters
  }, [pathname, purchase, open, end]);

  return (
    <GuideContext.Provider value={api}>
      {children}
      {open ? <GuideStory key={open} story={story} purchase={purchase} onEnd={end} /> : null}
    </GuideContext.Provider>
  );
}

/**
 * The full screen the story is told on: a modal dialog (focus stays in it, Escape closes it) over the Vault's dark ground, so
 * the page behind is not seen and does not compete. The page keeps its scroll: it is only locked while the story is open.
 */
function StoryDialog({
  onCancel,
  onPointerDownCapture,
  onTouchStart,
  onTouchEnd,
  children,
}: {
  onCancel: () => void;
  onPointerDownCapture: (e: PointerEvent<HTMLDialogElement>) => void;
  onTouchStart: (e: TouchEvent) => void;
  onTouchEnd: (e: TouchEvent) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useFullScreenFlow("guide");
  useEffect(() => {
    const d = ref.current;
    if (d) showQuietly(d);
    document.documentElement.classList.add("dialog-open");
    // a sideways move is the guide's swipe: the browser must not treat it as its own gesture (React's touch handlers are
    // passive, so this one is added by hand)
    let from: { x: number; y: number } | undefined;
    const start = (e: globalThis.TouchEvent) => {
      const t = e.touches[0];
      from = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : undefined;
    };
    const move = (e: globalThis.TouchEvent) => {
      const t = e.touches[0];
      if (from && t && e.cancelable && sidewaysMove(t.clientX - from.x, t.clientY - from.y))
        e.preventDefault();
    };
    d?.addEventListener("touchstart", start, { passive: true });
    d?.addEventListener("touchmove", move, { passive: false });
    return () => {
      d?.removeEventListener("touchstart", start);
      d?.removeEventListener("touchmove", move);
      document.documentElement.classList.remove("dialog-open");
      if (d?.open) d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="story"
      aria-label="How it works"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onPointerDownCapture={onPointerDownCapture}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {children}
    </dialog>
  );
}
