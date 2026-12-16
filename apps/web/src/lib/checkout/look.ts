import type { RipCard } from "@/components/rip3d/Rip3D";
import { ripDetails } from "@/lib/ripDetails";
import type { WindowLook } from "./session";

/** One line of the Card's facts, as the rip lists them: its year or its grade. */
export type RipDetail = RipCard["details"][number];

/** What the window draws for a session's look: the rip's scene and its marks, and how the Card is shown without it. */
export type CheckoutScene = {
  /** The 3D rip plays. Without it the payment still shows its steps, and the window shows the Card itself. */
  scene: boolean;
  ribbon: boolean;
  /** The picture in the circle on the Card's back; null leaves the circle empty. */
  back: string | null;
  /** The Pack's main mark with the App's name above it, when the App gave one in place of Kasor's seal. */
  seal: { image: string; name: string } | undefined;
  /** Before the Card's screen, a short review of the Card, its grade first. */
  review: boolean;
  /** The Card's screen lists its year and grade, and waits for them before Sell: no scene showed them. */
  facts: boolean;
};

export function checkoutScene(look: WindowLook, app: { name: string }): CheckoutScene {
  const scene = look.reveal === "rip";
  return {
    scene,
    ribbon: look.ribbon === "show",
    back: look.cardBack ?? null,
    seal: look.packImage ? { image: look.packImage, name: app.name } : undefined,
    review: look.reveal === "review",
    facts: !scene,
  };
}

/**
 * The facts the Card's screen lists when no rip showed them, from the read of the Card's record: its year and grade once
 * read; "unread" when the read failed, Collector Crypt has no record, or the record names no grade; "reading" meanwhile.
 */
export function cardFacts(read: {
  data: { facts: readonly { label: string; value: string }[] } | null | undefined;
  isError: boolean;
}): readonly RipDetail[] | "reading" | "unread" {
  if (read.isError || read.data === null) return "unread";
  if (read.data === undefined) return "reading";
  const facts = ripDetails(read.data.facts, undefined);
  return facts.some((f) => f.label === "Condition") ? facts : "unread";
}
