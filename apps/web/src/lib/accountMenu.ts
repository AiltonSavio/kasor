/** What the header's wallet button does: Connect wallet with no wallet, the account menu with one. */
export function pillAction(wallet: { address: string } | undefined): "connect" | "account" {
  return wallet ? "account" : "connect";
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export type MenuState = { open: boolean; copied: boolean; blocked: boolean };
export const initialMenu: MenuState = { open: false, copied: false, blocked: false };

/** How long "Copied" stays on the copy control. */
export const COPIED_MS = 1800;

/** Writes the address to the clipboard; "blocked" when the browser refuses or has no clipboard. */
export async function copyAddress(
  address: string,
  clipboard: { writeText: (text: string) => Promise<void> } | undefined,
): Promise<"copied" | "blocked"> {
  try {
    if (!clipboard) return "blocked";
    await clipboard.writeText(address);
    return "copied";
  } catch {
    return "blocked";
  }
}

export function accountMenuReducer(
  state: MenuState,
  action:
    | { type: "open" }
    | { type: "close" }
    | { type: "copied" }
    | { type: "copy-fade" }
    | { type: "blocked" }
    | { type: "disconnect" },
): MenuState {
  switch (action.type) {
    case "open":
      return { open: true, copied: false, blocked: false };
    case "close":
    case "disconnect":
      return initialMenu;
    case "copied":
      return { ...state, copied: true, blocked: false };
    case "copy-fade":
      return { ...state, copied: false };
    case "blocked":
      return { ...state, copied: false, blocked: true };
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

/**
 * The header menu's Copy address: copies and confirms with a toast; when the clipboard is blocked, opens the Account dialog
 * already showing the full address so it can be selected.
 */
export async function copyFromMenu(
  address: string,
  clipboard: { writeText: (text: string) => Promise<void> } | undefined,
  done: { toast: (text: string) => void; showAddress: () => void },
): Promise<void> {
  if ((await copyAddress(address, clipboard)) === "copied") done.toast("Address copied");
  else done.showAddress();
}
