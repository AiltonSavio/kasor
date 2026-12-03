"use client";

import { DEMO_WALLET_NAME } from "@/lib/wallet/names";
import { Button } from "./Button";
import { MAINNET, useFunds } from "./useFunds";
import { useShownNetwork, useShowsDevnetFunds } from "./useNav";
import { useWallet } from "./WalletContext";

/**
 * The sandbox line at the foot of every screen: a button for starter funds or devnet USDC, and a note on the demo wallet.
 * Absent without a wallet, and on Predictions, where it would sit under the markets (the account dialog keeps the devnet USDC
 * button). Nothing on mainnet (or a fixture drawn as on mainnet): no starter funds, no devnet USDC, no demo wallet, so no element and no funds read.
 */
export function DevnetStrip() {
  const show = useShowsDevnetFunds();
  const network = useShownNetwork();
  return MAINNET || network === "mainnet" || !show ? null : <DevnetLine />;
}

function DevnetLine() {
  const { wallet, chooseWallet } = useWallet();
  const { busy, error, starter, faucet, fundingAction, faucetAmount } = useFunds();

  const forget = async () => {
    const { forgetDemoWallet } = await import("@/lib/wallet/demo");
    forgetDemoWallet();
    chooseWallet(undefined);
  };

  if (!wallet) return null;
  return (
    <div className="devnet">
      {fundingAction === "starter" ? (
        <Button size="small" onClick={starter} disabled={busy} pending={busy}>
          {busy ? "Getting starter funds" : "Get starter funds"}
        </Button>
      ) : fundingAction === "faucet" ? (
        <Button size="small" onClick={faucet} disabled={busy}>
          Get {faucetAmount.toString()} devnet USDC
        </Button>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {wallet.name === DEMO_WALLET_NAME ? (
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
