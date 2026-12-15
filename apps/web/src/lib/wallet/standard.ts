import { address } from "@solana/kit";
import type {
  SolanaSignMessageFeature,
  SolanaSignTransactionFeature,
} from "@solana/wallet-standard-features";
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import type { StandardConnectFeature, StandardDisconnectFeature } from "@wallet-standard/features";
import { CHAIN } from "../config";
import { MOBILE_WALLET_NAME } from "./phone";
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

const RECONNECT_LIMITS = { registerMs: 2_000, connectMs: 3_000 };

/** The wallet of that name: in the registry now, or once it registers (an extension can load after the page). */
function walletNamed(name: string, waitMs: number): Promise<Wallet | undefined> {
  const find = () => listStandardWallets().find((w) => w.name === name);
  const found = find();
  if (found) return Promise.resolve(found);
  return new Promise((resolve) => {
    const settle = (wallet: Wallet | undefined) => {
      clearTimeout(timer);
      off();
      resolve(wallet);
    };
    const off = getWallets().on("register", () => {
      const wallet = find();
      if (wallet) settle(wallet);
    });
    const timer = setTimeout(() => settle(undefined), waitMs);
  });
}

/**
 * The wallet a Player connected before a reload, connected again without a prompt: a silent connect returns the account
 * only while the wallet still trusts this site. Mobile Wallet Adapter answers it from the approval it kept, without
 * opening the wallet app. Undefined when the wallet is not there or no longer trusts the site; "unanswered" when it did
 * not answer in time, which says nothing about its trust.
 */
export async function reconnectStandardWallet(
  name: string,
  limits = RECONNECT_LIMITS,
): Promise<AppWallet | "unanswered" | undefined> {
  try {
    if (name === MOBILE_WALLET_NAME) (await import("./mobile")).registerMobileWallet();
    const wallet = await walletNamed(name, limits.registerMs);
    if (!wallet) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"unanswered">((resolve) => {
      timer = setTimeout(() => resolve("unanswered"), limits.connectMs);
    });
    return await Promise.race([connectStandardWallet(wallet, { silent: true }), late]).finally(() =>
      clearTimeout(timer),
    );
  } catch {
    return undefined;
  }
}

export async function connectStandardWallet(wallet: Wallet, input?: { silent: true }): Promise<AppWallet> {
  if (!isCapable(wallet)) throw new Error(`${wallet.name} cannot sign Solana transactions`);
  const { accounts } = await wallet.features["standard:connect"].connect(input);
  // Mobile Wallet Adapter learns at connect whether the phone's wallet signs without sending: check again.
  if (!("solana:signTransaction" in wallet.features))
    throw new Error(`${wallet.name} cannot sign Solana transactions`);
  const account: WalletAccount | undefined =
    accounts.find((a) => a.chains.includes(CHAIN)) ??
    accounts.find((a) => a.chains.some((c) => c.startsWith("solana:")));
  if (!account) throw new Error(`${wallet.name} gave no Solana account`);
  const messages = (wallet.features as Partial<SolanaSignMessageFeature>)["solana:signMessage"];
  const leave = (wallet.features as Partial<StandardDisconnectFeature>)["standard:disconnect"];
  return {
    name: wallet.name,
    address: address(account.address),
    isCurrent: () => wallet.accounts.some((a) => a.address === account.address && a.chains.includes(CHAIN)),
    signMessage: messages
      ? async (message) => {
          const [result] = await messages.signMessage({ account, message });
          if (!result) throw new Error("Wallet returned no signature.");
          return result.signature;
        }
      : undefined,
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
