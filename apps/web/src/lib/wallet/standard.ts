import { address } from "@solana/kit";
import type { SolanaSignTransactionFeature } from "@solana/wallet-standard-features";
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import type { StandardConnectFeature, StandardDisconnectFeature } from "@wallet-standard/features";
import { CHAIN } from "../config";
import type { AppWallet } from "./types";

type Capable = Wallet & {
  features: StandardConnectFeature & SolanaSignTransactionFeature;
};

function isCapable(wallet: Wallet): wallet is Capable {
  return (
    "standard:connect" in wallet.features &&
    "solana:signTransaction" in wallet.features &&
    wallet.chains.some((chain) => chain.startsWith("solana:"))
  );
}

/** Wallets that registered through wallet-standard and can sign a Solana transaction. */
export function listStandardWallets(): Wallet[] {
  return getWallets().get().filter(isCapable);
}

export function onWalletsChange(listener: () => void): () => void {
  const { on } = getWallets();
  const offs = [on("register", listener), on("unregister", listener)];
  return () => {
    for (const off of offs) off();
  };
}

export async function connectStandardWallet(wallet: Wallet): Promise<AppWallet> {
  if (!isCapable(wallet)) throw new Error(`${wallet.name} cannot sign Solana transactions`);
  const { accounts } = await wallet.features["standard:connect"].connect();
  // Mobile Wallet Adapter learns at connect whether the phone's wallet signs without sending: check again.
  if (!("solana:signTransaction" in wallet.features))
    throw new Error(`${wallet.name} cannot sign Solana transactions`);
  const account: WalletAccount | undefined =
    accounts.find((a) => a.chains.includes(CHAIN)) ??
    accounts.find((a) => a.chains.some((c) => c.startsWith("solana:")));
  if (!account) throw new Error(`${wallet.name} gave no Solana account`);
  const leave = (wallet.features as Partial<StandardDisconnectFeature>)["standard:disconnect"];
  return {
    name: wallet.name,
    address: address(account.address),
    disconnect: leave ? () => leave.disconnect() : undefined,
    async signTransaction(transaction) {
      const [out] = await wallet.features["solana:signTransaction"].signTransaction({
        account,
        transaction,
        chain: CHAIN,
      });
      if (!out) throw new Error(`${wallet.name} returned no signature`);
      return out.signedTransaction;
    },
  };
}
