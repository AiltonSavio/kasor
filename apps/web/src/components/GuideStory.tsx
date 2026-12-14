"use client";

import { type CSSProperties, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { preload } from "react-dom";
import type { LoanTerms } from "@/lib/borrow";
import { useLoanLimits } from "@/lib/data/limits";
import { type GuideEnd, guideStepper, guideSwipe, guideTap, isTap, type StoryId } from "@/lib/guideState";
import { type GuideFigure, tornPackArt } from "@/lib/guideSteps";
import { storySteps } from "@/lib/guideStories";
import { pouchFace } from "@/lib/pouchFace";
import { SAMPLE_CARD } from "@/lib/sampleCard";
import { Button } from "./Button";
import { StoryClose, StoryDialog } from "./GuideDialog";
import { Info } from "./Info";
import { InfoTail } from "./InfoTail";
import { PackMarks } from "./PackArt";

const SLAB = SAMPLE_CARD.imageUrl;
const SEAL = "/guide/seal.webp";
const K_SEAL = "/guide/seal-k.webp";
const NODE = "/guide/node.webp";

const artOf = (figure: GuideFigure): string[] => {
  if (figure.kind === "scene") return [figure.art];
  return figure.kind === "pack" ? [tornPackArt(figure.price), SLAB] : ART[figure.kind];
};
const ART: Record<Exclude<GuideFigure["kind"], "scene" | "pack">, string[]> = {
  choices: [SLAB],
  borrow: [SLAB, SEAL],
  repay: [SLAB, SEAL],
  split: [K_SEAL],
  timeline: [NODE],
};

function Slab({ reflect, children }: { reflect?: boolean; children?: ReactNode }) {
  return (
    <span className="g-slab">
      {/* biome-ignore lint/performance/noImgElement: a static sample slab */}
      <img className={reflect ? "g-reflect" : undefined} src={SLAB} alt="" draggable={false} />
      {children}
    </span>
  );
}

/** The Pack's box as it lies on the torn art: the art's disc stands where the Pouch's does. */
const TORN_VIEW = "-17 1 634 983";

function TornPackFace({ price }: { price: number }) {
  const face = pouchFace({ price, category: "Pokémon" });
  return (
    <svg viewBox={TORN_VIEW} aria-hidden="true" style={{ filter: `drop-shadow(0 1px 1.5px ${face.shadow})` }}>
      <PackMarks face={face} />
    </svg>
  );
}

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

function Figure({ figure, detail }: { figure: GuideFigure; detail?: string }) {
  switch (figure.kind) {
    case "pack":
      return (
        <div className="story-fig g-pack">
          <div className="g-rise">
            {/* biome-ignore lint/performance/noImgElement: static pack art */}
            <img className="g-pack-back" src={tornPackArt(figure.price)} alt="" draggable={false} />
            <Slab />
            <span className="g-pack-front">
              {/* biome-ignore lint/performance/noImgElement: static pack art */}
              <img src={tornPackArt(figure.price)} alt="" draggable={false} />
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
          <Slab>
            <span className="g-plaque">
              <span className="g-check" aria-hidden="true">
                {/* biome-ignore lint/performance/noImgElement: static seal art */}
                <img src={SEAL} alt="" draggable={false} />
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M6 12.5l4 4L18 8" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
                </svg>
              </span>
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
    case "scene":
      return (
        <div className="story-fig g-scene">
          <p className="g-caption">
            {detail ? (
              <InfoTail text={figure.caption}>
                <Info label="how it works">{detail}</Info>
              </InfoTail>
            ) : (
              figure.caption
            )}
          </p>
        </div>
      );
  }
}

const CONTROLS = "button, a, input, select, textarea, label, summary, [role='button']";

export function GuideStory({
  story = "borrow",
  purchase,
  startAt = 0,
  limits: fixed,
  onAllGuides,
  onEnd,
}: {
  story?: StoryId;
  purchase: boolean;
  startAt?: number;
  limits?: LoanTerms;
  /** Back to How it works' overview; left out while the guide stands before a purchase. */
  onAllGuides?: () => void;
  onEnd: (how: GuideEnd) => void;
}) {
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
  const infoWasOpen = useRef(false);
  const scrolledAt = useRef(Number.NEGATIVE_INFINITY);

  const s = stepper.current;
  const step = steps[s.index] ?? steps[0];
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
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    if (el.firstElementChild) sizes.observe(el.firstElementChild);
    return () => sizes.disconnect();
  }, [shown]);
  const last = s.index === steps.length - 1;
  const coming = steps[s.index + 1];
  if (coming) for (const src of artOf(coming.figure)) preload(src, { as: "image" });
  const close = () => onEnd(purchase ? "cancelled" : "skipped");
  const next = () => {
    if (s.next() === "finished") onEnd("finished");
    else rerender((n) => n + 1);
  };
  const back = () => {
    s.back();
    rerender((n) => n + 1);
  };
  const go = (move: "next" | "back") => {
    if (s.go(move)) rerender((n) => n + 1);
  };
  if (!step) return null;

  return (
    <StoryDialog
      onCancel={close}
      onPointerDownCapture={(e) => {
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
          {onAllGuides ? (
            <Button variant="quiet" size="text" className="story-all" onClick={onAllGuides}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
              </svg>
              All guides
            </Button>
          ) : (
            <h2 className="story-name">How it works</h2>
          )}
          <span className="visually-hidden" aria-live="polite">
            {s.counter}: {step.title}
          </span>
          {purchase || story !== "borrow" ? (
            <Button variant="quiet" size="text" className="story-skip" onClick={() => onEnd("skipped")}>
              Skip
            </Button>
          ) : null}
          <StoryClose onClick={close} />
        </div>
      </div>
      {step.figure.kind === "scene" ? (
        // biome-ignore lint/performance/noImgElement: the step's scene plate, a static image
        <img key={step.figure.art} className="story-scene" src={step.figure.art} alt="" draggable={false} />
      ) : (
        <div className="story-beam" aria-hidden="true" />
      )}
      <div
        ref={body}
        className={step.figure.kind === "scene" ? "story-body guide scene" : "story-body guide"}
        onScroll={(e) => {
          scrolledAt.current = e.timeStamp;
        }}
        {...(scrolls ? { tabIndex: 0, role: "group", "aria-label": `${s.counter}: ${step.title}` } : {})}
      >
        <div className={`story-block g-step-${s.index + 1}`} key={s.index}>
          <div className="story-figure">
            <Figure figure={step.figure} detail={step.detail} />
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
