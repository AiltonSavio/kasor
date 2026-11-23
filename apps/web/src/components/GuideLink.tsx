"use client";

import { useGuide } from "./GuideProvider";

/** "How it works": reopens the first-time guide from the footer and from the Terms. */
export function GuideLink({ className = "link" }: { className?: string }) {
  const { openGuide } = useGuide();
  return (
    <button type="button" className={className} onClick={() => void openGuide()}>
      How it works
    </button>
  );
}
