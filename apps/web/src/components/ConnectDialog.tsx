"use client";

import type { Wallet } from "@wallet-standard/base";
import { useCallback, useEffect, useState } from "react";
import { solBalance, usdcBalance } from "@/lib/chain";
import { describeError } from "@/lib/flow";
import { connectDevWallet, DEV_WALLET_ENABLED } from "@/lib/wallet/dev";
import { walletRows } from "@/lib/wallet/rows";
import { connectStandardWallet, listStandardWallets, onWalletsChange } from "@/lib/wallet/standard";
import type { AppWallet } from "@/lib/wallet/types";
import { Dialog } from "./Dialog";
import { useWallet } from "./WalletContext";

/** Connect a wallet: the wallets the browser reports through the wallet standard, then the demo wallet. From any screen. */
export function ConnectDialog() {
  const { wallet, chooseWallet, connectOpen, closeConnect, notifyFunded } = useWallet();
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [devAvailable, setDevAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    setWallets(listStandardWallets());
    return onWalletsChange(() => setWallets(listStandardWallets()));
  }, []);
  useEffect(() => {
    if (!DEV_WALLET_ENABLED) return;
    fetch("/api/dev-wallet").then(
      (r) => setDevAvailable(r.ok),
      () => setDevAvailable(false),
    );
  }, []);
  useEffect(() => {
    if (connectOpen) setError(undefined);
  }, [connectOpen]);

  const connect = useCallback(
    async (connector: () => Promise<AppWallet | undefined>) => {
      setBusy(true);
      setError(undefined);
      try {
        chooseWallet(await connector());
      } catch (e) {
        setError(describeError(e));
      } finally {
        setBusy(false);
      }
    },
    [chooseWallet],
  );

  const tryDemo = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_NETWORK === "mainnet") return;
    setBusy(true);
    setError(undefined);
    try {
      const { openDemoWallet } = await import("@/lib/wallet/demo");
      const demo = await openDemoWallet();
      chooseWallet(demo);
      const [usdc, lamports] = await Promise.all([usdcBalance(demo.address), solBalance(demo.address)]);
      if (usdc === 0n && lamports === 0n) {
        const { requestStarterFunds } = await import("@/lib/drip");
        const r = await requestStarterFunds(demo.address);
        if (!r.ok) setError(r.message);
        notifyFunded();
      }
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }, [chooseWallet, notifyFunded]);

  const rows = walletRows({
    detected: wallets.map((w) => ({ name: w.name, icon: w.icon })),
    devAvailable: DEV_WALLET_ENABLED && devAvailable,
    demo: process.env.NEXT_PUBLIC_NETWORK !== "mainnet",
  });

  return (
    <Dialog open={connectOpen && !wallet} title="Connect a wallet" onClose={closeConnect}>
      {rows.length === 0 ? <p className="error">No Solana wallet found in this browser.</p> : null}
      <div className="wallet-rows">
        {rows.map((row) => {
          const action =
            row.kind === "demo"
              ? tryDemo
              : row.kind === "dev"
                ? () => connect(connectDevWallet)
                : () => {
                    const w = wallets.find((x) => x.name === row.name);
                    if (w) void connect(() => connectStandardWallet(w));
                  };
          return (
            <button
              key={`${row.kind}:${row.name}`}
              type="button"
              className="btn secondary wallet-row"
              disabled={busy}
              onClick={action}
            >
              {row.kind === "wallet" && row.icon ? (
                // biome-ignore lint/performance/noImgElement: the wallet's own icon, a data URI it supplies
                <img src={row.icon} alt="" />
              ) : null}
              {row.name}
            </button>
          );
        })}
      </div>
      {rows.some((r) => r.kind === "demo") ? (
        <p className="muted">
          A throwaway devnet wallet kept in this browser. No real value; the sandbox gives it starter funds.
        </p>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}
