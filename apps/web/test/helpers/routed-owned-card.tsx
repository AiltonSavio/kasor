import { useSyncExternalStore } from "react";
import { OwnedCard } from "../../src/components/OwnedCard";
import { parseTicketSelection } from "../../src/lib/ticketAddress";

let currentPath = "/";
export const navigate = (path: string) => {
  currentPath = path;
  window.dispatchEvent(new Event("popstate"));
};
const subscribe = (change: () => void) => {
  window.addEventListener("popstate", change);
  return () => window.removeEventListener("popstate", change);
};
/** Borrow and Rip again on, as `lendingOn` decides for a Card from Kasor's own Packs while the platform lends. */
const LENDING = { borrow: true, ripAgain: true };

export function RoutedOwnedCard({
  lending = LENDING,
  origin = { destination: null },
  ...props
}: Omit<React.ComponentProps<typeof OwnedCard>, "lending" | "origin"> &
  Partial<Pick<React.ComponentProps<typeof OwnedCard>, "lending" | "origin">>) {
  const path = useSyncExternalStore(subscribe, () => currentPath);
  const url = new URL(path, "http://kasor.test");
  const selection = url.pathname.endsWith("/trade") ? parseTicketSelection(url.searchParams) : undefined;
  return <OwnedCard {...props} lending={lending} origin={origin} selection={selection} />;
}

export const currentAddress = () => currentPath;
