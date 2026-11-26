/** What the header's wallet button does: Connect wallet with no wallet, the account menu with one. */
export function pillAction(wallet: { address: string } | undefined): "connect" | "account" {
  return wallet ? "account" : "connect";
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export type MenuState = { open: boolean; copied: boolean };
export const initialMenu: MenuState = { open: false, copied: false };

export function accountMenuReducer(
  state: MenuState,
  action: { type: "open" } | { type: "close" } | { type: "copied" } | { type: "disconnect" },
): MenuState {
  switch (action.type) {
    case "open":
      return { open: true, copied: false };
    case "close":
    case "disconnect":
      return initialMenu;
    case "copied":
      return { ...state, copied: true };
  }
}

/** Where focus goes in the open account menu for a key: the next or previous item, wrapping, or the first or last. */
export function menuFocusTarget(key: string, current: number, count: number): number | undefined {
  if (count === 0) return undefined;
  if (key === "ArrowDown") return (current + 1) % count;
  if (key === "ArrowUp") return (current - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return undefined;
}

/** The header offers Your Cards only once a wallet is connected: in the navbar and in the wallet menu, on every screen size. */
export const headerHasCards = (wallet: { address: string } | undefined): boolean => wallet !== undefined;
