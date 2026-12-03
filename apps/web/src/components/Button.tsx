import Link from "next/link";
import type { ComponentPropsWithRef, ReactNode } from "react";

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
  pending?: boolean;
  selected?: boolean;
  className?: string;
  children?: ReactNode;
};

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
