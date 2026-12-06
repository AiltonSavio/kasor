"use client";

// The context `useRouter` reads, read here without its throw, so the link renders where no router is mounted.
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import Link from "next/link";
import { type ComponentProps, useContext } from "react";

type Props = Omit<ComponentProps<typeof Link>, "href" | "prefetch"> & { href: string };

/**
 * A link in the chrome every screen carries (tab bar, header, footer). It fetches its screen when a pointer comes over
 * it, a finger goes down on it or it takes focus, not when it is drawn, so no screen downloads the others on arrival.
 */
export function IntentLink({ href, onPointerEnter, onPointerDown, onFocus, ...rest }: Props) {
  const router = useContext(AppRouterContext);
  const fetchScreen = () => router?.prefetch(href);
  return (
    <Link
      {...rest}
      href={href}
      prefetch={false}
      onPointerEnter={(e) => {
        fetchScreen();
        onPointerEnter?.(e);
      }}
      onPointerDown={(e) => {
        fetchScreen();
        onPointerDown?.(e);
      }}
      onFocus={(e) => {
        fetchScreen();
        onFocus?.(e);
      }}
    />
  );
}
