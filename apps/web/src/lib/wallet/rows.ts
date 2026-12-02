import { MOBILE_WALLET_NAME } from "./phone";

/** What the row for Mobile Wallet Adapter reads: it opens whichever wallet app the phone has, and its own name is a protocol's. */
export const PHONE_WALLET_LABEL = "Wallet app on this phone";

/** One row of the connect dialog. A wallet's `name` is the one it registered under; `label` is what the row reads. */
export type WalletRow =
  | { kind: "wallet"; name: string; label: string; icon?: string }
  | { kind: "dev"; name: string }
  | { kind: "demo"; name: string };

/**
 * The rows of the connect dialog: each wallet the browser reports through the wallet standard (each row connects), the
 * server-side dev wallet when it exists, then the demo wallet on the devnet sandbox. With no wallet detected the demo
 * wallet is the only row; on a mainnet build with none detected there is no row at all.
 */
export function walletRows(input: {
  detected: { name: string; icon?: string }[];
  devAvailable: boolean;
  demo: boolean;
}): WalletRow[] {
  const rows: WalletRow[] = input.detected.map((w) => ({
    kind: "wallet",
    name: w.name,
    label: w.name === MOBILE_WALLET_NAME ? PHONE_WALLET_LABEL : w.name,
    icon: w.icon,
  }));
  if (input.devAvailable) rows.push({ kind: "dev", name: "Dev wallet (devnet only)" });
  if (input.demo) rows.push({ kind: "demo", name: "Try with a demo wallet" });
  return rows;
}

/**
 * How the connect sheet reads and sizes itself: when no wallet is offered (the demo wallet may be), it says so; and it
 * is only as tall as its content unless there are wallets to list.
 */
export function connectSheet(rows: WalletRow[]): { noWalletFound: boolean; tall: boolean } {
  const wallets = rows.filter((r) => r.kind !== "demo");
  return { noWalletFound: wallets.length === 0, tall: wallets.length > 0 };
}
