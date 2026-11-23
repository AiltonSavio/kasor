"use client";

import { useCallback, useEffect, useState } from "react";
import { buildFaucetTransaction, sendAndConfirm, solBalance, usdcBalance } from "@/lib/chain";
import { FAUCET_USDC } from "@/lib/config";
import { describeError } from "@/lib/flow";
import { formatUsdc } from "@/lib/money";
import { useWallet } from "./WalletContext";

const MAINNET = process.env.NEXT_PUBLIC_NETWORK === "mainnet";

/**
 * The sandbox line at the foot of every screen: the Devnet tag, the wallet's USDC balance, a button for starter funds
 * or devnet USDC, and a note on the demo wallet. Absent without a wallet.
 */
export function DevnetStrip() {
  const { wallet, chooseWallet, fundedTick, notifyFunded } = useWallet();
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: `fundedTick` is the signal to read the balances again
  useEffect(() => {
    setBalance(undefined);
    setSol(undefined);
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

  const forget = async () => {
    const { forgetDemoWallet } = await import("@/lib/wallet/demo");
    forgetDemoWallet();
    chooseWallet(undefined);
  };

  if (!wallet) return null;
  return (
    <div className="devnet">
      {MAINNET ? null : <span className="tag">Devnet</span>}
      <span>{balance !== undefined ? `Balance ${formatUsdc(balance)}` : "Reading balance"}</span>
      {MAINNET ? null : sol !== undefined && sol < 5_000_000n ? (
        <button type="button" className="btn secondary small" onClick={starter} disabled={busy}>
          {busy ? "Getting starter funds" : "Get starter funds"}
        </button>
      ) : (
        <button type="button" className="btn secondary small" onClick={faucet} disabled={busy}>
          Get {FAUCET_USDC.toString()} devnet USDC
        </button>
      )}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {!MAINNET && wallet.name === "Demo wallet" ? (
        <p className="muted demo-note">
          Demo wallet: a throwaway devnet wallet kept in this browser, with no real value.{" "}
          <button type="button" className="link" onClick={forget}>
            Forget it
          </button>
        </p>
      ) : null}
    </div>
  );
}
