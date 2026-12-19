import type { Metadata } from "next";
import { pageTitle } from "@/lib/linkPreview";

export const metadata: Metadata = { title: pageTitle("Card") };

/** The Card's screen lives in the layout, which stays mounted under the ticket. Next scrolls a page it opens to the top
 * of the page segment's own elements, so this empty one stands at the top of the screen for it. */
export default function Page() {
  return <div className="route-top" aria-hidden="true" />;
}
