"use client";

import { getWallets } from "@wallet-standard/app";
import type { Wallet } from "@wallet-standard/base";
import type { StandardConnectFeature } from "@wallet-standard/features";
import { useEffect, useState } from "react";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

type ReadWallet = Wallet & { features: StandardConnectFeature };

function walletsHere(): ReadWallet[] {
  return getWallets()
    .get()
    .filter(
      (wallet): wallet is ReadWallet =>
        wallet.chains.some((c) => c.startsWith("solana:")) && "standard:connect" in wallet.features,
    );
}

/** Read one public address. The preview never creates an app wallet or asks for a signing feature. */
export function PreviewConnect({
  onAddress,
  initiallyOpen = false,
}: {
  onAddress: (address: string) => void;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [wallets, setWallets] = useState<ReadWallet[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    const update = () => setWallets(walletsHere());
    const registry = getWallets();
    const off = [registry.on("register", update), registry.on("unregister", update)];
    update();
    return () => {
      for (const unsubscribe of off) unsubscribe();
    };
  }, [open]);
  const connect = async (wallet: ReadWallet) => {
    setPending(true);
    setError("");
    try {
      const { accounts } = await wallet.features["standard:connect"].connect();
      // A Solana public key is readable on every cluster, even when the wallet is set to devnet.
      const account =
        accounts.find((a) => a.chains.includes("solana:mainnet")) ??
        accounts.find((a) => a.chains.some((c) => c.startsWith("solana:")));
      if (!account) throw new Error();
      onAddress(account.address);
      setOpen(false);
    } catch {
      setError("Couldn’t read the address. Try again, or close this and paste it.");
    } finally {
      setPending(false);
    }
  };
  const close = () => {
    setOpen(false);
    setError("");
  };
  return (
    <>
      <Button
        variant="quiet"
        size="small"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        disabled={pending}
      >
        Connect wallet
      </Button>
      <Dialog open={open} title="Connect wallet" onClose={close}>
        <div className="connect-body preview-wallets">
          {wallets.length ? (
            <div className="wallet-rows">
              {wallets.map((w) => (
                <button
                  type="button"
                  className="wallet-row"
                  key={w.name}
                  disabled={pending}
                  onClick={() => void connect(w)}
                >
                  {w.icon ? (
                    // biome-ignore lint/performance/noImgElement: the wallet's own icon, a data URI it supplies
                    <img src={w.icon} alt="" />
                  ) : (
                    <span className="wallet-mark" aria-hidden="true">
                      {w.name.slice(0, 1)}
                    </span>
                  )}
                  <span className="wallet-name">{w.name}</span>
                  <svg
                    className="chev"
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                  </svg>
                </button>
              ))}
            </div>
          ) : (
            <p className="muted">
              No Solana wallet found in this browser. Open this page in a wallet’s browser, or paste an
              address.
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
      </Dialog>
    </>
  );
}
