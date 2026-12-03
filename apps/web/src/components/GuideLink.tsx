"use client";

import { Button } from "./Button";
import { useGuide } from "./GuideProvider";

export function GuideLink() {
  const { openGuide } = useGuide();
  return (
    <Button variant="quiet" size="text" onClick={() => void openGuide("borrow")}>
      How it works
    </Button>
  );
}
