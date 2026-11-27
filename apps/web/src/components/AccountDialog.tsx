"use client";

import Link from "next/link";
import { useEffect, useReducer } from "react";
import { accountMenuReducer, initialMenu } from "@/lib/accountMenu";
import { formatUsdc } from "@/lib/money";
import { CARDS } from "@/lib/routes";
import { Dialog } from "./Dialog";
import { Num } from "./Num";
import { Pending } from "./Pending";
import { Pill } from "./Pill";
import { MAINNET, useFunds } from "./useFunds";
import { useWallet } from "./WalletContext";

const shortAddress = (a: string) => `${a.slice(0, 4)}...${a.slice(-4)}`;

/**
 * The connected wallet's account menu: its address with a copy button, the wallet's name, the USDC balance, on devnet the
 * button for starter funds, Your Cards, and Disconnect. Opened by the header's wallet button once a wallet is connected.
 */
export function AccountDialog() {
  const { wallet, chooseWallet, accountOpen, closeAccount } = useWallet();
  const { balance, busy, error, starter, faucet, fundingAction, faucetAmount } = useFunds();
  const [menu, dispatch] = useReducer(accountMenuReducer, initialMenu);

  useEffect(() => {
    dispatch({ type: accountOpen ? "open" : "close" });
  }, [accountOpen]);

  const copy = async () => {
    if (!wallet) return;
    try {
      await navigator.clipboard.writeText(wallet.address);
      dispatch({ type: "copied" });
    } catch {
      // clipboard blocked: the address is on screen to select
    }
  };

  const disconnect = () => {
    dispatch({ type: "disconnect" });
    closeAccount();
    chooseWallet(undefined);
  };

  return (
    <Dialog open={accountOpen && wallet !== undefined} title="Account" onClose={closeAccount}>
      {wallet ? (
        <div className="account">
          <div className="account-head">
            <span className="account-short">{shortAddress(wallet.address)}</span>
            {!MAINNET ? <Pill tone="amber">Devnet</Pill> : null}
            <button type="button" className="btn secondary small account-copy" onClick={copy}>
              {menu.copied ? "Copied" : "Copy address"}
            </button>
          </div>
          <p className="muted account-address">{wallet.address}</p>
          <div className="stat-tile wide account-balance">
            <span className="stat-label">USDC balance</span>
            <span className="stat-value">
              {balance !== undefined ? <Num value={formatUsdc(balance)} /> : "Reading"}
            </span>
          </div>
          {fundingAction === "starter" ? (
            <button type="button" className="btn primary" onClick={starter} disabled={busy}>
              {busy ? <Pending>Getting starter funds</Pending> : "Get starter funds"}
            </button>
          ) : fundingAction === "faucet" ? (
            <button type="button" className="btn primary" onClick={faucet} disabled={busy}>
              Get {faucetAmount.toString()} devnet USDC
            </button>
          ) : null}
          {!MAINNET ? <p className="muted account-note">Devnet: these balances have no real value.</p> : null}
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <Link href={CARDS} className="account-link" onClick={closeAccount}>
            Your Cards
          </Link>
          <button type="button" className="link-btn account-out" onClick={disconnect}>
            Disconnect
          </button>
        </div>
      ) : null}
    </Dialog>
  );
}
