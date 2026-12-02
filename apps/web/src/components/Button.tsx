import Link from "next/link";
import type { ComponentPropsWithRef, ReactNode } from "react";

/**
 * The one way to draw a button (ticket 48, direction B "Flat brass"). Never write a `btn` class by hand and never style a
 * new button in a screen's CSS: pick a variant and a size here, and add the screen's own layout (width, margin) with `className`.
 *
 * Variants, by weight:
 * - `primary`: the one action of the screen (Rip, Repay, Place bet, Next). Flat brass, dark ink.
 * - `secondary`: a second action beside or under it (Copy address, Done). Flat charcoal, ivory label.
 * - `quiet`: a way out or a small choice (Keep it, Disconnect, Skip). Brass words, no box.
 * - `destructive`: the one that costs the Player the Card (Give up the Card). Oxblood fill, soft red-ivory label.
 * - `up` and `down`: a Long or Short trade, or Yes and No. The two position colours, flat; at `small` size, a side's key in a
 *   list (Yes and No on a market card): the colour as words and edge over a tint.
 *
 * Sizes: `default` is 56 px high (the primary is 64), `compact` 48 px (a second choice under a primary), `small` 40 px with a 44 px tap target, `chip` a 40 px control of a
 * row (the category chips, the header's Your Cards and wallet), `text` a line of words that sits inside a sentence's row.
 *
 * States: rest, pressed (a darker fill), `disabled` (the fill dimmed) and `pending` (the same fill, a small spinner left of
 * the label; the button keeps its size and ignores taps). `selected` is a chip that is on: the brass fill.
 * Pass an `href` for a link that looks like a button.
 *
 * `sweep` (ticket 101): the light sweep, the brass of a primary button shifting like foil catching light. Only the one main
 * action of a screen takes it, never two on a screen; a disabled, busy or pressed button holds a flat fill, and reduced motion
 * holds a still frame of the foil.
 */
export type ButtonVariant = "primary" | "secondary" | "quiet" | "destructive" | "up" | "down";
export type ButtonSize = "default" | "compact" | "small" | "chip" | "text";

type Look = (
  | {
      variant: "primary";
      /** The light sweep of the screen's one main action: only a primary button takes it. */
      sweep: true;
    }
  | { variant?: ButtonVariant; sweep?: false }
) & {
  size?: ButtonSize;
  /** The action is under way: a spinner left of the label, and taps are ignored. */
  pending?: boolean;
  /** A chip that is chosen: the brass fill. */
  selected?: boolean;
  className?: string;
  children?: ReactNode;
};

/** The class list of a button, for the one place that must draw its shape without a button (a skeleton). */
export function buttonClass({
  variant = "secondary",
  size = "default",
  selected,
  sweep,
  className,
}: Look): string {
  return [
    "btn",
    variant,
    size === "default" ? "" : size,
    selected ? "on" : "",
    className ?? "",
    sweep ? "sweep" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** The ring that turns inside a pending button (and beside a pending line of words). */
export function Spinner() {
  return (
    <svg className="btn-spinner" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none">
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.3" strokeWidth="2" />
      <path d="M8 2a6 6 0 0 1 6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

type ButtonProps = Look & Omit<ComponentPropsWithRef<"button">, keyof Look>;
type LinkProps = Look & Omit<ComponentPropsWithRef<"a">, keyof Look | "href"> & { href: string };

export function Button(props: ButtonProps | LinkProps) {
  const { variant, size, pending, selected, sweep, className, children, ...rest } = props;
  const look = buttonClass(props);
  const inside = (
    <>
      {pending ? <Spinner /> : null}
      {children}
    </>
  );
  if ("href" in rest && rest.href !== undefined) {
    const { href, ...anchor } = rest as Omit<LinkProps, keyof Look>;
    return (
      <Link {...anchor} href={href} className={look} aria-busy={pending || undefined}>
        {inside}
      </Link>
    );
  }
  const { type = "button", disabled, ...button } = rest as Omit<ButtonProps, keyof Look>;
  return (
    <button
      {...button}
      type={type}
      className={look}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      aria-pressed={selected === undefined ? button["aria-pressed"] : selected}
    >
      {inside}
    </button>
  );
}
