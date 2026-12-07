"use client";

import { useState } from "react";
import { FAUCET_USDC } from "@/lib/config";
import { useSol } from "@/lib/data/wallet";
import { useWallet } from "./WalletContext";

export const MAINNET = process.env.NEXT_PUBLIC_NETWORK === "mainnet";

/** The devnet funding buttons: which one the wallet's SOL calls for, and running it. `active` false reads nothing. */
export function useFunds(active = true) {
  const { wallet, notifyFunded } = useWallet();
  const { sol, failed } = useSol(wallet?.address, active);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await job();
      notifyFunded();
    } catch (e) {
      const { describeFundsError } = await import("@/lib/errorWords");
      setError(describeFundsError(e));
    } finally {
      setBusy(false);
    }
  };

  const starter = () =>
    run(async () => {
      if (!wallet) return;
      const { requestStarterFunds } = await import("@/lib/drip");
      const r = await requestStarterFunds(wallet.address);
      if (!r.ok) setError(r.message);
    });

  const faucet = () =>
    run(async () => {
      if (!wallet) return;
      const [{ buildFaucetTransaction }, { sendAndConfirm }] = await Promise.all([
        import("@/lib/faucet"),
        import("@/lib/chain"),
      ]);
      const signed = await wallet.signTransaction(await buildFaucetTransaction(wallet.address, FAUCET_USDC));
      await sendAndConfirm(signed);
    });

  const fundingAction = fundingActionFor(MAINNET, sol);

  return {
    sol,
    busy,
    error: error ?? (failed ? BALANCE_UNREAD : undefined),
    starter,
    faucet,
    fundingAction,
    faucetAmount: FAUCET_USDC,
  };
}

export const BALANCE_UNREAD = "Could not read your balance. Try again in a moment.";

const STARTER_BELOW_LAMPORTS = 5_000_000n;

export function fundingActionFor(
  mainnet: boolean,
  sol: bigint | undefined,
): "starter" | "faucet" | undefined {
  if (mainnet || sol === undefined) return undefined;
  return sol < STARTER_BELOW_LAMPORTS ? "starter" : "faucet";
}
