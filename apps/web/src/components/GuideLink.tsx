"use client";

import { guideLinks } from "@/lib/footer";
import { Button } from "./Button";
import { useGuide } from "./GuideProvider";
import { useHidden } from "./useHidden";

export function GuideLinks() {
  const { openGuide } = useGuide();
  const hidden = useHidden();
  return (
    <ul className="terms-guides">
      {guideLinks(hidden).map((link) => (
        <li key={link.story}>
          <Button variant="quiet" size="text" onClick={() => void openGuide(link.story)}>
            {link.label}
          </Button>
        </li>
      ))}
    </ul>
  );
}
