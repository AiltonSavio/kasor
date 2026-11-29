"use client";

import { Button } from "./Button";
import { useGuide } from "./GuideProvider";

/** "How it works": reopens the first-time guide from the footer (a line of text) and from the Terms (a quiet button). */
export function GuideLink({ variant = "link" }: { variant?: "link" | "button" }) {
  const { openGuide } = useGuide();
  if (variant === "button")
    return (
      <Button variant="quiet" size="text" onClick={() => void openGuide()}>
        How it works
      </Button>
    );
  return (
    <button type="button" className="link" onClick={() => void openGuide()}>
      How it works
    </button>
  );
}
