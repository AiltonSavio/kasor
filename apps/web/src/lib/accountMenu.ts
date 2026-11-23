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
