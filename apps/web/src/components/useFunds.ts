"use client";

import { useCallback, useEffect, useState } from "react";
import { buildFaucetTransaction, sendAndConfirm, solBalance, usdcBalance } from "@/lib/chain";
import { FAUCET_USDC } from "@/lib/config";
import { describeError } from "@/lib/flow";
import { useWallet } from "./WalletContext";

export const MAINNET = process.env.NEXT_PUBLIC_NETWORK === "mainnet";

/** The connected wallet's USDC and SOL balances, and the devnet buttons that fill them (starter funds, devnet USDC). */
export function useFunds() {
  const { wallet, fundedTick, notifyFunded } = useWallet();
  const [balance, setBalance] = useState<bigint>();
  const [sol, setSol] = useState<bigint>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const read = useCallback(async () => {
    if (!wallet) return;
    const [usdc, lamports] = await Promise.all([usdcBalance(wallet.address), solBalance(wallet.address)]);
    setBalance(usdc);
    setSol(lamports);
  }, [wallet]);

  // A different wallet starts from nothing; a confirmed transaction (`fundedTick`) reads again and keeps the old figure meanwhile.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the wallet is the only thing that clears the figures
  useEffect(() => {
    setBalance(undefined);
    setSol(undefined);
  }, [wallet]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `fundedTick` is the signal to read the balances again
  useEffect(() => {
    read().catch(() => setError("Could not read your balance. Try again in a moment."));
  }, [read, fundedTick]);

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await job();
      await read();
      notifyFunded();
    } catch (e) {
      setError(describeError(e));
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
      const signed = await wallet.signTransaction(await buildFaucetTransaction(wallet.address, FAUCET_USDC));
      await sendAndConfirm(signed);
    });

  /** Starter funds when the wallet has no SOL for fees, otherwise devnet USDC. Devnet only. */
  const fundingAction = MAINNET ? undefined : sol !== undefined && sol < 5_000_000n ? "starter" : "faucet";

  return { balance, sol, busy, error, starter, faucet, fundingAction, faucetAmount: FAUCET_USDC };
}
