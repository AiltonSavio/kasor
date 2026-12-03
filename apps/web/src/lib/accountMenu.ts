export function pillAction(wallet: { address: string } | undefined): "connect" | "account" {
  return wallet ? "account" : "connect";
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export type MenuState = { open: boolean; copied: boolean; blocked: boolean };
export const initialMenu: MenuState = { open: false, copied: false, blocked: false };

export const COPIED_MS = 1800;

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

export function menuFocusTarget(key: string, current: number, count: number): number | undefined {
  if (count === 0) return undefined;
  if (key === "ArrowDown") return (current + 1) % count;
  if (key === "ArrowUp") return (current - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return undefined;
}

export async function copyFromMenu(
  address: string,
  clipboard: { writeText: (text: string) => Promise<void> } | undefined,
  done: { toast: (text: string) => void; showAddress: () => void },
): Promise<void> {
  if ((await copyAddress(address, clipboard)) === "copied") done.toast("Address copied");
  else done.showAddress();
}
