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
/** The Card's page switched Borrow on, unless a test names another origin. */
const BORROW_ON = { page: { split: false, borrow: true, ripAgain: true }, known: true };

export function RoutedOwnedCard({
  origin = BORROW_ON,
  ...props
}: Omit<React.ComponentProps<typeof OwnedCard>, "origin"> & {
  origin?: React.ComponentProps<typeof OwnedCard>["origin"];
}) {
  const path = useSyncExternalStore(subscribe, () => currentPath);
  const url = new URL(path, "http://kasor.test");
  const selection = url.pathname.endsWith("/trade") ? parseTicketSelection(url.searchParams) : undefined;
  return <OwnedCard {...props} origin={origin} selection={selection} />;
}

export const currentAddress = () => currentPath;
