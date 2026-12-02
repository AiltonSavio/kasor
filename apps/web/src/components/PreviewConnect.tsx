"use client";

import { getWallets } from "@wallet-standard/app";
import type { Wallet } from "@wallet-standard/base";
import type { StandardConnectFeature } from "@wallet-standard/features";
import { useEffect, useState } from "react";
import { Button } from "./Button";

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
      setError("Couldn’t read the address. Try again or paste it below.");
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      <Button
        variant="quiet"
        size="small"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setError("");
        }}
        disabled={pending}
      >
        Connect wallet
      </Button>
      {open && (
        <div className="preview-wallets">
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
                </button>
              ))}
            </div>
          ) : (
            <p>Open this page in a wallet browser or paste a Solana address below.</p>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </>
  );
}
