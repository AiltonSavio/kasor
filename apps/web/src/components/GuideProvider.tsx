"use client";

import { usePathname } from "next/navigation";
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { browserStorage, createGuide, type GuideEnd, guideStepper, runWithGuide } from "@/lib/guideState";
import { GUIDE_STEPS, type GuideFigure } from "@/lib/guideSteps";
import { accentFor, categoryOf, type Pack } from "@/lib/packs";
import { showQuietly } from "@/lib/quietFocus";
import { Button } from "./Button";
import { Info } from "./Info";
import { InfoTail } from "./InfoTail";
import { PackArt } from "./PackArt";

type GuideApi = {
  /** Shows the guide now (from "How it works"); resolves when it is finished or skipped. */
  openGuide: () => Promise<GuideEnd>;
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

const EXAMPLE_PACK = {
  code: "example",
  name: "Pokémon Pack",
  category: categoryOf("pokemon_50"),
  price: 50,
} as Pack;

/** A sample Card, marked as one so it never reads as the Player's own. */
function ExampleCard({ check }: { check?: boolean }) {
  return (
    <span className="story-card">
      {/* biome-ignore lint/performance/noImgElement: a static sample slab */}
      <img src="/slab-glimmer-otter.webp" alt="" draggable={false} />
      <span className="story-example">Example</span>
      {check ? (
        <span className="story-card-check" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
          </svg>
        </span>
      ) : null}
    </span>
  );
}

const CHOICE_ICON: Record<"keep" | "sell" | "borrow", string> = {
  keep: "M4 8h16v12H4zM8 8V6a4 4 0 0 1 8 0v2",
  sell: "M12 3v18M17 7.5C17 5.6 14.8 4.5 12 4.5S7 5.6 7 7.5s2 2.7 5 3.3 5 1.6 5 3.6-2.2 3.1-5 3.1-5-1.2-5-3.1",
  borrow: "M3 12h13M12 7l5 5-5 5M20 5v14",
};

/** The one figure of a step, with its numbers big in ivory. Never a button: nothing here is pressed. */
function Figure({ figure }: { figure: GuideFigure }) {
  switch (figure.kind) {
    case "pack":
      return (
        <div className="story-fig fig-pack">
          <div className="fig-row">
            <span className="story-pack">
              <PackArt pack={EXAMPLE_PACK} accent={accentFor(50)} />
            </span>
            <span className="fig-arrow" aria-hidden="true">
              →
            </span>
            <ExampleCard />
          </div>
          <p className="fig-caption">{figure.caption}</p>
        </div>
      );
    case "choices":
      return (
        <ul className="story-fig fig-choices">
          {figure.options.map((o) => (
            <li key={o.label} className="fig-choice">
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d={CHOICE_ICON[o.icon]}
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>{o.label}</span>
            </li>
          ))}
        </ul>
      );
    case "borrow":
      return (
        <div className="story-fig fig-borrow">
          <p className="fig-big">
            {figure.price}
            <span className="fig-big-label">Buyback Price</span>
          </p>
          <div
            className="fig-bar-wrap"
            style={{ "--cap": figure.cap, "--fill": figure.fill } as CSSProperties}
          >
            <span className="fig-mark-label">{figure.upTo}</span>
            <div className="fig-bar capped">
              <span className="fig-fill" />
            </div>
          </div>
          <p className="fig-under">{figure.borrowed}</p>
          <p className="fig-notes">
            <span>{figure.notes[0]}</span>
            <span>{figure.notes[1]}</span>
          </p>
        </div>
      );
    case "repay":
      return (
        <div className="story-fig fig-repay">
          <p className="fig-big">
            {figure.amount}
            <span className="fig-big-label">paid back</span>
          </p>
          <ExampleCard check />
          <p className="fig-caption">The Card stays yours</p>
        </div>
      );
    case "split":
      return (
        <div className="story-fig fig-split">
          <p className="fig-big">
            {figure.price}
            <span className="fig-big-label">Buyback Price</span>
          </p>
          <div className="fig-bar-wrap no-label" style={{ "--fill": figure.fraction } as CSSProperties}>
            <div className="fig-bar split">
              <span className="fig-fill" />
            </div>
          </div>
          <p className="fig-split-labels">
            <span>
              <strong>{figure.loan}</strong> Loan
            </span>
            <span>
              <strong>{figure.rest}</strong> to you
            </span>
          </p>
        </div>
      );
    case "timeline":
      return (
        <div className="story-fig fig-timeline">
          <span className="fig-point">{figure.points[0]}</span>
          <span className="fig-point big">{figure.points[1]}</span>
          <span className="fig-point end">{figure.points[2]}</span>
          <span className="fig-line" aria-hidden="true">
            <span className="fig-line-mid" />
          </span>
        </div>
      );
  }
}

/**
 * "How it works" told as a full-screen story (round 19, B): six progress bars and one X at the top, one figure under the
 * spotlight with a one-line title, Next fixed at the bottom with a quiet Back from step 2, Got it on the last step. Before a
 * first purchase it also offers Skip (go on to the pack); the X cancels. Mounted once in the layout.
 */
export function GuideProvider({ children }: { children: ReactNode }) {
  const guide = useRef(createGuide(browserStorage()));
  const stepper = useRef(guideStepper(GUIDE_STEPS.length));
  const finish = useRef<((end: GuideEnd) => void) | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [, rerender] = useState(0);
  const [purchase, setPurchase] = useState(false);

  const show = useCallback((forPurchase: boolean) => {
    stepper.current = guideStepper(GUIDE_STEPS.length);
    setPurchase(forPurchase);
    setOpen(true);
    return new Promise<GuideEnd>((resolve) => {
      finish.current = resolve;
    });
  }, []);

  const end = (how: GuideEnd) => {
    // Only a step the Player took counts as seen; closing the purchase guide without one cancels the purchase.
    if (how !== "cancelled") guide.current.markSeen();
    setOpen(false);
    finish.current?.(how);
    finish.current = undefined;
  };

  const api = useMemo<GuideApi>(
    () => ({
      openGuide: () => show(false),
      beforePurchase: async () =>
        (
          await runWithGuide(
            guide.current,
            () => show(true),
            async () => "go" as const,
          )
        ).proceeded
          ? "go"
          : "cancel",
    }),
    [show],
  );

  // The browser's Back (or any move to another page) while the guide is open for a purchase cancels it.
  const pathname = usePathname();
  const openedAt = useRef(pathname);
  useEffect(() => {
    if (!open) {
      openedAt.current = pathname;
      return;
    }
    if (purchase && pathname !== openedAt.current) end("cancelled");
    // biome-ignore lint/correctness/useExhaustiveDependencies: only a change of page matters
  }, [pathname, purchase, open, end]);

  const s = stepper.current;
  const step = GUIDE_STEPS[s.index] ?? GUIDE_STEPS[0];
  const last = s.index === GUIDE_STEPS.length - 1;
  const close = () => end(purchase ? "cancelled" : "skipped");

  return (
    <GuideContext.Provider value={api}>
      {children}
      {open && step ? (
        <StoryDialog onCancel={close}>
          <div className="story-top">
            <ol className="story-bars" aria-hidden="true">
              {s.segments.map((seg, i) => (
                <li key={GUIDE_STEPS[i]?.title} className={`story-bar ${seg}`}>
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
                <Button variant="quiet" size="text" className="story-skip" onClick={() => end("skipped")}>
                  Skip
                </Button>
              ) : null}
              <button type="button" className="story-x" aria-label="Close" onClick={close}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="M6 6l12 12M18 6L6 18"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>
          </div>
          <div className="story-beam" aria-hidden="true" />
          <div className="story-body guide" key={s.index}>
            <div className="story-figure">
              <Figure figure={step.figure} />
            </div>
            <h3 className="story-title">{step.title}</h3>
            <p className="story-line">
              {step.detail ? (
                <InfoTail text={step.line ?? ""}>
                  <Info label="the rule">{step.detail}</Info>
                </InfoTail>
              ) : (
                (step.line ?? "\u00a0")
              )}
            </p>
          </div>
          <div className="story-actions guide-actions">
            {s.index > 0 ? (
              <button
                type="button"
                className="story-back"
                aria-label="Back"
                onClick={() => {
                  s.back();
                  rerender((n) => n + 1);
                }}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
                </svg>
              </button>
            ) : (
              <span className="story-back-slot" />
            )}
            <Button
              variant="primary"
              className="story-next"
              onClick={() => {
                if (s.next() === "finished") end("finished");
                else rerender((n) => n + 1);
              }}
            >
              {last ? "Got it" : "Next"}
            </Button>
          </div>
        </StoryDialog>
      ) : null}
    </GuideContext.Provider>
  );
}

/**
 * The full screen the story is told on: a modal dialog (focus stays in it, Escape closes it) over the Vault's dark ground, so
 * the page behind is not seen and does not compete. The page keeps its scroll: it is only locked while the story is open.
 */
function StoryDialog({ onCancel, children }: { onCancel: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d) showQuietly(d);
    document.documentElement.classList.add("dialog-open");
    return () => {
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
    >
      {children}
    </dialog>
  );
}
