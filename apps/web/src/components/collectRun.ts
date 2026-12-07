import { readWalletPayout } from "@/lib/claimRead";
import { formatUsdc } from "@/lib/money";
import { saveReceipt } from "@/lib/receipts";
import type { AppWallet } from "@/lib/wallet/types";
import { type RunStart, watchApproval, withConfirmedPayout } from "./useActionRun";

export type Collection = { signature: string; amount: bigint };

export function collectRun(
  wallet: AppWallet,
  balance: bigint,
  onCollected: (receipt: Collection) => void,
  onConfirmed?: (signature: string) => void,
): RunStart {
  let receipt: Collection | undefined;
  return {
    run: "collect",
    amount: formatUsdc(balance),
    walletName: wallet.name,
    work: withConfirmedPayout(
      async (report) => {
        const { collectClaim } = await import("@/lib/claim");
        const signature = await collectClaim(watchApproval(wallet, report));
        saveReceipt(wallet.address, "collect", signature);
        onConfirmed?.(signature);
        return signature;
      },
      async (signature, report) => {
        const amount = await readWalletPayout(signature, wallet.address);
        if (amount === undefined) return false;
        report.amount(formatUsdc(amount));
        receipt = { amount, signature };
        return true;
      },
    ),
    finish: () => {
      if (receipt) onCollected(receipt);
    },
  };
}
