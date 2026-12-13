"use client";

import { PRODUCT_NAME } from "@/lib/brand";
import { guideChoices } from "@/lib/guideChoices";
import type { GuideEnd, StoryId } from "@/lib/guideState";
import { StoryClose, StoryDialog } from "./GuideDialog";
import { usePageOffers } from "./PageOffers";
import { useHidden } from "./useHidden";

/** How it works' first screen: every story the Player can see, one row each. */
export function GuideOverview({
  onPick,
  onEnd,
}: {
  onPick: (story: StoryId) => void;
  onEnd: (how: GuideEnd) => void;
}) {
  const choices = guideChoices(useHidden(), usePageOffers());
  return (
    <StoryDialog onCancel={() => onEnd("skipped")}>
      <div className="story-top">
        <div className="story-head">
          <h2 className="guide-overview-name">How {PRODUCT_NAME} works</h2>
          <StoryClose onClick={() => onEnd("skipped")} />
        </div>
        <p className="guide-overview-lede">Pick one to see how it works</p>
      </div>
      <ul className="guide-choices">
        {choices.map((choice) => (
          <li key={choice.story}>
            <button type="button" className="guide-choice" onClick={() => onPick(choice.story)}>
              <span className={`guide-choice-art ${choice.story}`} aria-hidden="true">
                {choice.art.map((src) => (
                  // biome-ignore lint/performance/noImgElement: static story art
                  <img key={src} className="guide-choice-img" src={src} alt="" draggable={false} />
                ))}
              </span>
              <span className="guide-choice-words">
                <span className="guide-choice-title">{choice.title}</span>
                <span className="guide-choice-line">{choice.line}</span>
              </span>
              <svg
                className="guide-choice-go"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
    </StoryDialog>
  );
}
