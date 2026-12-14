"use client";

import { GUIDE_LINK } from "@/lib/footer";
import { Button } from "./Button";
import { useGuide } from "./GuideProvider";

/** The Terms page's How it works link: the footer's one link, opening the overview of every story. */
export function GuideLinks() {
  const { openGuide } = useGuide();
  return (
    <Button variant="quiet" size="text" className="defs-guide" onClick={() => void openGuide()}>
      {GUIDE_LINK.label}
    </Button>
  );
}
