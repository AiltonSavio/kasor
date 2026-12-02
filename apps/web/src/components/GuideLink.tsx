"use client";

import { storyForPath } from "@/lib/guideStories";
import { Button } from "./Button";
import { useGuide } from "./GuideProvider";

/** "How it works" from the Terms, a quiet button: the story for the screen the Player is on, or Borrow. */
export function GuideLink() {
  const { openGuide } = useGuide();
  return (
    // read when pressed, so it is the screen the Player is on now
    <Button variant="quiet" size="text" onClick={() => void openGuide(storyForPath(location.pathname))}>
      How it works
    </Button>
  );
}
