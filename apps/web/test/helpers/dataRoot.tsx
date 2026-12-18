import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { createRoot as reactCreateRoot, hydrateRoot as reactHydrateRoot } from "react-dom/client";
import { ToastProvider } from "../../src/components/Toasts";
import { newDataClient } from "../../src/lib/data/client";

/** Wraps a tree in its own fresh data cache and the toasts, as the root layout does for a page. */
export function withData(node: ReactNode, client = newDataClient()) {
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>
  );
}

/** `react-dom`'s `createRoot`, with one fresh data cache for everything this root renders. */
export function createRoot(
  container: Element | DocumentFragment,
  options?: Parameters<typeof reactCreateRoot>[1],
) {
  const root = reactCreateRoot(container, options);
  const client = newDataClient();
  return {
    client,
    render: (node: ReactNode) => root.render(withData(node, client)),
    unmount: () => {
      root.unmount();
      client.clear();
    },
  };
}

/** `react-dom`'s `hydrateRoot`, with one fresh data cache, as the page's first load has. */
export function hydrateRoot(
  container: Element | Document,
  node: ReactNode,
  options?: Parameters<typeof reactHydrateRoot>[2],
) {
  const client = newDataClient();
  const root = reactHydrateRoot(container, withData(node, client), options);
  return {
    client,
    render: (next: ReactNode) => root.render(withData(next, client)),
    unmount: () => {
      root.unmount();
      client.clear();
    },
  };
}

export type Root = ReturnType<typeof createRoot>;
