"use client";

import { useCallback, useEffect, useState } from "react";
import { buildFaucetTransaction, sendAndConfirm, solBalance, usdcBalance } from "@/lib/chain";
import { FAUCET_USDC } from "@/lib/config";
import { describeFundsError } from "@/lib/flow";
import { onPlayerReturns } from "@/lib/onReturn";
import { withRetries } from "@/lib/rpcRetry";
import { useWallet } from "./WalletContext";

export const MAINNET = process.env.NEXT_PUBLIC_NETWORK === "mainnet";

/** The connected wallet's USDC and SOL balances, and the devnet buttons that fill them (starter funds, devnet USDC). */
export function useFunds() {
  const { wallet, fundedTick, notifyFunded } = useWallet();
  const [balance, setBalance] = useState<bigint>();
  const [sol, setSol] = useState<bigint>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [readError, setReadError] = useState<string>();

  /**
   * Both balances, asked again while the network turns the read away. When it never lands the figures are cleared, not kept:
   * after funds arrive the old ones are wrong, and a $0 left up would offer starter funds the wallet already has.
   */
  const read = useCallback(async () => {
    if (!wallet) return;
    try {
      const [usdc, lamports] = await withRetries(() =>
        Promise.all([usdcBalance(wallet.address), solBalance(wallet.address)]),
      );
      setBalance(usdc);
      setSol(lamports);
      setReadError(undefined);
    } catch (e) {
      setBalance(undefined);
      setSol(undefined);
      setReadError(BALANCE_UNREAD);
      throw e;
    }
  }, [wallet]);

  // A different wallet starts from nothing; a confirmed transaction (`fundedTick`) reads again and keeps the old figure meanwhile.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the wallet is the only thing that clears the figures
  useEffect(() => {
    setBalance(undefined);
    setSol(undefined);
  }, [wallet]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `fundedTick` is the signal to read the balances again
  useEffect(() => {
    read().catch(() => undefined);
  }, [read, fundedTick]);

  // Back from another tab or app: the balances may have moved there, so they are read again.
  useEffect(() => onPlayerReturns(window, document, () => void read().catch(() => undefined)), [read]);

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await job();
      // the figures before the funds arrived are wrong now: unknown until the read lands, so no button is offered on them
      setBalance(undefined);
      setSol(undefined);
      notifyFunded();
    } catch (e) {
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
      const signed = await wallet.signTransaction(await buildFaucetTransaction(wallet.address, FAUCET_USDC));
      await sendAndConfirm(signed);
    });

  const fundingAction = fundingActionFor(MAINNET, sol);

  return {
    balance,
    sol,
    busy,
    error: error ?? readError,
    starter,
    faucet,
    fundingAction,
    faucetAmount: FAUCET_USDC,
  };
}

const BALANCE_UNREAD = "Could not read your balance. Try again in a moment.";

/** Lamports below which a wallet cannot pay its own fees, so it is offered starter funds rather than devnet USDC. */
const STARTER_BELOW_LAMPORTS = 5_000_000n;

/**
 * Starter funds when the wallet has no SOL for fees, otherwise devnet USDC; nothing on mainnet, and nothing while the SOL is
 * unknown (not read yet, or the read failed), so funds are never offered on a guess.
 */
export function fundingActionFor(
  mainnet: boolean,
  sol: bigint | undefined,
): "starter" | "faucet" | undefined {
  if (mainnet || sol === undefined) return undefined;
  return sol < STARTER_BELOW_LAMPORTS ? "starter" : "faucet";
}
