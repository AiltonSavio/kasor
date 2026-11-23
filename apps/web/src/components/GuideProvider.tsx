"use client";

import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";
import { browserStorage, createGuide, type GuideEnd, guideStepper, runWithGuide } from "@/lib/guideState";
import { GUIDE_STEPS } from "@/lib/guideSteps";
import { Dialog } from "./Dialog";
import { Meter } from "./Meter";
import { Pill } from "./Pill";

type GuideApi = {
  /** Shows the guide now (from "How it works"); resolves when it is finished or skipped. */
  openGuide: () => Promise<GuideEnd>;
  /**
   * Runs a purchase after the first-time guide: shows it when it has not been seen, then always carries on. Call it
   * before any wallet approval.
   */
  beforePurchase: <T>(purchase: () => Promise<T>) => Promise<T>;
};

const GuideContext = createContext<GuideApi>({
  openGuide: async () => "skipped",
  beforePurchase: (purchase) => purchase(),
});

export const useGuide = () => useContext(GuideContext);

function Figure({ figure }: { figure: (typeof GUIDE_STEPS)[number]["figure"] }) {
  if (figure.kind === "choices") {
    return (
      <div className="guide-figure guide-choices" aria-hidden="true">
        {figure.options.map((o) => (
          <span key={o} className="b-pill on">
            {o}
          </span>
        ))}
      </div>
    );
  }
  if (figure.kind === "owed") {
    return (
      <div className="guide-figure" aria-hidden="true">
        <p className="owed-line">
          Owed <strong>{figure.owed}</strong> of <strong>{figure.of}</strong> Buyback Price
        </p>
        <Meter fraction={figure.fraction} />
        <span className="b-chip">{figure.chip}</span>
      </div>
    );
  }
  return (
    <div className="guide-figure" aria-hidden="true">
      <span className="guide-big">{figure.big}</span>
      <span className="muted">{figure.caption}</span>
    </div>
  );
}

/** The first-time guide in the app's dialog: six steps, Skip on each, Back and Next, a counter. Mounted once in the layout. */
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
    guide.current.markSeen();
    setOpen(false);
    finish.current?.(how);
    finish.current = undefined;
  };

  const api = useMemo<GuideApi>(
    () => ({
      openGuide: () => show(false),
      beforePurchase: (run) => runWithGuide(guide.current, () => show(true), run),
    }),
    [show],
  );

  const s = stepper.current;
  const step = GUIDE_STEPS[s.index] ?? GUIDE_STEPS[0];
  const last = s.index === GUIDE_STEPS.length - 1;

  return (
    <GuideContext.Provider value={api}>
      {children}
      <Dialog open={open} title="How it works" onClose={() => end("skipped")}>
        {step ? (
          <div className="guide">
            <p className="guide-counter" aria-live="polite">
              <Pill>{s.counter}</Pill>
            </p>
            <h3 className="guide-heading">{step.heading}</h3>
            <p className="guide-line">{step.line}</p>
            <Figure figure={step.figure} />
            <div className="guide-actions">
              <button
                type="button"
                className="btn secondary small"
                disabled={s.index === 0}
                onClick={() => {
                  s.back();
                  rerender((n) => n + 1);
                }}
              >
                Back
              </button>
              <button
                type="button"
                className="btn primary small"
                onClick={() => {
                  if (s.next() === "finished") end("finished");
                  else rerender((n) => n + 1);
                }}
              >
                {last ? (purchase ? "Continue to my pack" : "Done") : "Next"}
              </button>
            </div>
            <button type="button" className="link-btn guide-skip" onClick={() => end("skipped")}>
              {purchase ? "Skip and continue" : "Close"}
            </button>
          </div>
        ) : null}
      </Dialog>
    </GuideContext.Provider>
  );
}
