"use client";

import { GUIDE_LINK } from "@/lib/footer";
import { Button } from "./Button";
import { useGuide } from "./GuideProvider";

export function GuideLinks() {
  const { openGuide } = useGuide();
  return (
    <ul className="terms-guides">
      <li>
        <Button variant="quiet" size="text" onClick={() => void openGuide()}>
          {GUIDE_LINK.label}
        </Button>
      </li>
    </ul>
  );
}
