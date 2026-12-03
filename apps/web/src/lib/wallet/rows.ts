import { MOBILE_WALLET_NAME } from "./phone";

export const PHONE_WALLET_LABEL = "Wallet app on this phone";

export type WalletRow =
  | { kind: "wallet"; name: string; label: string; icon?: string }
  | { kind: "dev"; name: string }
  | { kind: "demo"; name: string };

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

export function connectSheet(rows: WalletRow[]): { noWalletFound: boolean; tall: boolean } {
  const wallets = rows.filter((r) => r.kind !== "demo");
  return { noWalletFound: wallets.length === 0, tall: wallets.length > 0 };
}
