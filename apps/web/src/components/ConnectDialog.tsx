"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { Wallet } from "@wallet-standard/base";
import { useCallback, useEffect, useState } from "react";
import { solRead, usdcRead } from "@/lib/data/wallet";
import { connectDevWallet, DEV_WALLET_ENABLED } from "@/lib/wallet/dev";
import { MOBILE_WALLET_NAME } from "@/lib/wallet/names";
import { phoneWalletPromptsClosed } from "@/lib/wallet/phone";
import { connectSheet, walletRows } from "@/lib/wallet/rows";
import { connectStandardWallet, listStandardWallets, onWalletsChange } from "@/lib/wallet/standard";
import type { AppWallet } from "@/lib/wallet/types";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { InPlace } from "./InPlace";
import { ToastOf } from "./Toasts";
import { useWallet } from "./WalletContext";

const NO_WALLET_FOUND = "No Solana wallet found in this browser.";

export function ConnectDialog() {
  const {
    wallet,
    chooseWallet,
    connectOpen,
    openConnect,
    closeConnect,
    notifyFunded,
    setStarterFor,
    refuseStarter,
  } = useWallet();
  const data = useQueryClient();
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [devAvailable, setDevAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!connectOpen) return;
    setWallets(listStandardWallets());
    const off = onWalletsChange(() => setWallets(listStandardWallets()));
    // Only an Android browser can reach the phone's wallets, so only it loads the adapter; it lists through `register`.
    if (/android/i.test(navigator.userAgent))
      void import("@/lib/wallet/mobile").then((m) => m.registerMobileWallet());
    return off;
  }, [connectOpen]);
  useEffect(() => {
    if (!connectOpen || !DEV_WALLET_ENABLED) return;
    fetch("/api/dev-wallet")
      .then((r) => (r.ok ? (r.json() as Promise<{ address: string | null }>) : { address: null }))
      .then(
        (body) => setDevAvailable(Boolean(body.address)),
        () => setDevAvailable(false),
      );
  }, [connectOpen]);
  useEffect(() => {
    if (!connectOpen) setError(undefined);
  }, [connectOpen]);

  const connect = useCallback(
    async (connector: () => Promise<AppWallet | undefined>, stepAside = false) => {
      setBusy(true);
      setError(undefined);
      if (stepAside) closeConnect();
      try {
        chooseWallet(await connector());
      } catch (e) {
        if (stepAside) await phoneWalletPromptsClosed();
        setError((await import("@/lib/errorWords")).describeError(e));
        if (stepAside) openConnect();
      } finally {
        setBusy(false);
      }
    },
    [chooseWallet, openConnect, closeConnect],
  );

  const tryDemo = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_NETWORK === "mainnet") return;
    setBusy(true);
    setError(undefined);
    try {
      const { openDemoWallet } = await import("@/lib/wallet/demo");
      const demo = await openDemoWallet();
      chooseWallet(demo);
      setStarterFor(demo.address);
      // Read fresh, not from a held copy: this decides whether to ask for starter funds.
      const [usdc, lamports] = await Promise.all([
        data.fetchQuery({ ...usdcRead(demo.address), staleTime: 0 }),
        data.fetchQuery({ ...solRead(demo.address), staleTime: 0 }),
      ]);
      if (usdc === 0n && lamports === 0n) {
        const { requestStarterFunds } = await import("@/lib/drip");
        const r = await requestStarterFunds(demo.address);
        if (!r.ok) {
          setError(r.message);
          refuseStarter(demo.address, r.message);
          setStarterFor(undefined);
        }
        notifyFunded();
      } else {
        setStarterFor(undefined);
      }
    } catch (e) {
      setStarterFor(undefined);
      setError((await import("@/lib/errorWords")).describeError(e));
    } finally {
      setBusy(false);
    }
  }, [chooseWallet, notifyFunded, setStarterFor, refuseStarter, data]);

  const rows = walletRows({
    detected: wallets.map((w) => ({ name: w.name, icon: w.icon })),
    devAvailable: DEV_WALLET_ENABLED && devAvailable,
    demo: process.env.NEXT_PUBLIC_NETWORK !== "mainnet",
  });

  const sheet = connectSheet(rows);
  const demoRow = rows.find((r) => r.kind === "demo");
  const others = rows.filter((r) => r.kind !== "demo");
  const actionFor = (row: (typeof rows)[number]) =>
    row.kind === "dev"
      ? () => connect(connectDevWallet)
      : () => {
          const w = wallets.find((x) => x.name === row.name);
          if (w) void connect(() => connectStandardWallet(w), w.name === MOBILE_WALLET_NAME);
        };

  return (
    <Dialog tall={sheet.tall} open={connectOpen && !wallet} title="Connect wallet" onClose={closeConnect}>
      <div className="connect-body">
        {!sheet.noWalletFound ? null : demoRow ? (
          <p className="muted">{NO_WALLET_FOUND}</p>
        ) : (
          <InPlace because="screen">{NO_WALLET_FOUND}</InPlace>
        )}
        <div className="wallet-rows">
          {others.map((row) => (
            <button
              key={`${row.kind}:${row.name}`}
              type="button"
              className="wallet-row"
              disabled={busy}
              onClick={actionFor(row)}
            >
              {row.kind === "wallet" && row.icon ? (
                // biome-ignore lint/performance/noImgElement: the wallet's own icon, a data URI it supplies
                <img src={row.icon} alt="" />
              ) : (
                <span className="wallet-mark" aria-hidden="true">
                  {row.name.slice(0, 1)}
                </span>
              )}
              <span className="wallet-name">{row.kind === "wallet" ? row.label : row.name}</span>
              <svg className="chev" width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
              </svg>
            </button>
          ))}
        </div>
        <ToastOf words={error} />
        {demoRow ? (
          <div className="connect-foot">
            <Button disabled={busy} onClick={tryDemo}>
              {demoRow.name}
            </Button>
            <p className="muted">
              A throwaway devnet wallet in this browser. No real value; the sandbox gives it starter funds.
            </p>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
