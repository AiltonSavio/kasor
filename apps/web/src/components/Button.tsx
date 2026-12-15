import Link from "next/link";
import type { ComponentPropsWithRef, ReactNode } from "react";
import { BusySaid } from "./BusySaid";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "destructive" | "up" | "down";
export type ButtonSize = "default" | "compact" | "small" | "chip" | "text";

type Look = (
  | {
      variant: "primary";
      sweep: true;
    }
  | { variant?: ButtonVariant; sweep?: false }
) & {
  size?: ButtonSize;
  /** Busy: the ring right before the label, the two centred as one group; taps are ignored and siblings should be disabled. */
  pending?: boolean;
  /** The action's words while busy ("Selling your Card"); the label itself when left out. */
  pendingLabel?: ReactNode;
  /** A right-hand amount ("about $25.11"): the label stands at the left, this at the far side; left out while busy. */
  detail?: ReactNode;
  selected?: boolean;
  className?: string;
  children?: ReactNode;
};

export function buttonClass({
  variant = "secondary",
  size = "default",
  selected,
  sweep,
  detail,
  pending,
  className,
}: Look): string {
  return [
    "btn",
    variant,
    size === "default" ? "" : size,
    selected ? "on" : "",
    detail != null && detail !== false && !pending ? "with-detail" : "",
    className ?? "",
    sweep ? "sweep" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** The busy ring (design A1): a thin ring in the label's ink, sized by the label's type. */
function Ring() {
  return (
    <svg className="btn-ring" viewBox="0 0 20 20" aria-hidden="true" fill="none">
      <circle cx="10" cy="10" r="8" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.75" />
      <path d="M10 2a8 8 0 1 1-7.4 4.95" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

type ButtonProps = Look & Omit<ComponentPropsWithRef<"button">, keyof Look>;
type LinkProps = Look & Omit<ComponentPropsWithRef<"a">, keyof Look | "href"> & { href: string };

export function Button(props: ButtonProps | LinkProps) {
  const { variant, size, pending, pendingLabel, detail, selected, sweep, className, children, ...rest } =
    props;
  const look = buttonClass(props);
  const withDetail = detail != null && detail !== false;
  const inside = pending ? (
    <>
      <span className="btn-busy">
        <Ring />
        {pendingLabel ?? children}
      </span>
      <BusySaid />
    </>
  ) : withDetail ? (
    <>
      <span className="btn-label">{children}</span>
      <span className="btn-detail">{detail}</span>
    </>
  ) : (
    children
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
