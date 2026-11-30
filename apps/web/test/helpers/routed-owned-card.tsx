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
export function RoutedOwnedCard(props: React.ComponentProps<typeof OwnedCard>) {
  const path = useSyncExternalStore(subscribe, () => currentPath);
  const url = new URL(path, "http://kasor.test");
  const selection = url.pathname.endsWith("/trade") ? parseTicketSelection(url.searchParams) : undefined;
  return <OwnedCard {...props} selection={selection} />;
}

export const currentAddress = () => currentPath;
