"use client";

import { Button } from "./Button";
import { useGuide } from "./GuideProvider";

/** "How it works" on the Terms, a quiet button: it opens the Borrow story, the one the Terms are about. */
export function GuideLink() {
  const { openGuide } = useGuide();
  return (
    <Button variant="quiet" size="text" onClick={() => void openGuide("borrow")}>
      How it works
    </Button>
  );
}
