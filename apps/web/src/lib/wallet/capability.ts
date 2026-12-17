import type { SolanaSignTransactionFeature } from "@solana/wallet-standard-features";
import type { Wallet } from "@wallet-standard/base";
import type { StandardConnectFeature } from "@wallet-standard/features";

export type WalletRegistration = Pick<Wallet, "name" | "chains" | "features">;

type Capable = WalletRegistration & {
  features: StandardConnectFeature & SolanaSignTransactionFeature;
};

export function isCapable(wallet: WalletRegistration): wallet is Capable {
  return (
    "standard:connect" in wallet.features &&
    "solana:signTransaction" in wallet.features &&
    wallet.chains.some((chain) => chain.startsWith("solana:"))
  );
}
