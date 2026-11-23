/** One row of the connect dialog. */
export type WalletRow =
  | { kind: "wallet"; name: string; icon?: string }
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
  const rows: WalletRow[] = input.detected.map((w) => ({ kind: "wallet", name: w.name, icon: w.icon }));
  if (input.devAvailable) rows.push({ kind: "dev", name: "Dev wallet (devnet only)" });
  if (input.demo) rows.push({ kind: "demo", name: "Try with a demo wallet" });
  return rows;
}
