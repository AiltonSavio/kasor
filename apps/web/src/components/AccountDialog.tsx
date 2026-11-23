"use client";

import Link from "next/link";
import { useEffect, useReducer } from "react";
import { accountMenuReducer, initialMenu } from "@/lib/accountMenu";
import { formatUsdc } from "@/lib/money";
import { CARDS } from "@/lib/routes";
import { Dialog } from "./Dialog";
import { MAINNET, useFunds } from "./useFunds";
import { useWallet } from "./WalletContext";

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
          <div className="account-row">
            <span className="account-label">{wallet.name}</span>
            <span className="account-address">{wallet.address}</span>
            <button type="button" className="btn secondary small" onClick={copy}>
              {menu.copied ? "Copied" : "Copy address"}
            </button>
          </div>
          <div className="b-row">
            <span className="b-label">USDC balance</span>
            <span className="b-value">{balance !== undefined ? formatUsdc(balance) : "Reading"}</span>
          </div>
          {fundingAction === "starter" ? (
            <button type="button" className="btn secondary small" onClick={starter} disabled={busy}>
              {busy ? "Getting starter funds" : "Get starter funds"}
            </button>
          ) : fundingAction === "faucet" ? (
            <button type="button" className="btn secondary small" onClick={faucet} disabled={busy}>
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
          <button type="button" className="btn secondary" onClick={disconnect}>
            Disconnect
          </button>
        </div>
      ) : null}
    </Dialog>
  );
}
