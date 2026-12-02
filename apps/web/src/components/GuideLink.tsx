"use client";

import { storyForPath } from "@/lib/guideStories";
import { Button } from "./Button";
import { useGuide } from "./GuideProvider";

/**
 * "How it works" from the footer (a line of text) and from the Terms (a quiet button): the story for the screen the Player is
 * on, or Borrow.
 */
export function GuideLink({ variant = "link" }: { variant?: "link" | "button" }) {
  const { openGuide } = useGuide();
  // read when pressed, so it is the screen the Player is on now
  const openHere = () => openGuide(storyForPath(location.pathname));
  if (variant === "button")
    return (
      <Button variant="quiet" size="text" onClick={() => void openHere()}>
        How it works
      </Button>
    );
  return (
    <button type="button" className="link" onClick={() => void openHere()}>
      How it works
    </button>
  );
}
