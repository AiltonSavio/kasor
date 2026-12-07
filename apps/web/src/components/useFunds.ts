"use client";

import { useCallback, useEffect, useState } from "react";
import { FAUCET_USDC } from "@/lib/config";
import { onPlayerReturns } from "@/lib/onReturn";
import { withRetries } from "@/lib/rpcRetry";
import { useKeyedState } from "@/lib/useKeyedState";
import { useWallet } from "./WalletContext";

export const MAINNET = process.env.NEXT_PUBLIC_NETWORK === "mainnet";

export function useFunds(active = true) {
  const { wallet, fundedTick, notifyFunded } = useWallet();
  const [reads, setReads] = useKeyedState<
    string | undefined,
    { usdc?: bigint; sol?: bigint; error?: string }
  >(wallet?.address);
  const balance = reads?.usdc;
  const sol = reads?.sol;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const read = useCallback(async () => {
    if (!wallet || !active) return;
    try {
      const { usdcBalance, solBalance } = await import("@/lib/chain");
      const [usdc, lamports] = await withRetries(() =>
        Promise.all([usdcBalance(wallet.address), solBalance(wallet.address)]),
      );
      setReads({ usdc, sol: lamports });
    } catch (e) {
      setReads({ error: BALANCE_UNREAD });
      throw e;
    }
  }, [wallet, setReads, active]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `fundedTick` is the signal to read the balances again
  useEffect(() => {
    read().catch(() => undefined);
  }, [read, fundedTick]);

  useEffect(() => onPlayerReturns(window, document, () => void read().catch(() => undefined)), [read]);

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await job();
      setReads((was) => (was?.error ? { error: was.error } : undefined));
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
    balance,
    sol,
    busy,
    error: error ?? reads?.error,
    starter,
    faucet,
    fundingAction,
    faucetAmount: FAUCET_USDC,
  };
}

const BALANCE_UNREAD = "Could not read your balance. Try again in a moment.";

const STARTER_BELOW_LAMPORTS = 5_000_000n;

export function fundingActionFor(
  mainnet: boolean,
  sol: bigint | undefined,
): "starter" | "faucet" | undefined {
  if (mainnet || sol === undefined) return undefined;
  return sol < STARTER_BELOW_LAMPORTS ? "starter" : "faucet";
}
