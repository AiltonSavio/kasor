"use client";

import { address } from "@solana/kit";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { runBorrow } from "@/lib/borrowRun";
import { type LimitsRead, readLimits } from "@/lib/chain";
import { describeError, type Reveal, sellCard } from "@/lib/flow";
import { formatUsdc } from "@/lib/money";
import { CARDS, cardPath } from "@/lib/routes";
import { reclaimUndrawn } from "@/lib/txs";
import { Badge } from "./Badge";
import { CardImage } from "./CardImage";
import { Dialog } from "./Dialog";
import { RevealScreen } from "./RevealScreen";
import { Sheet } from "./Sheet";
import { Stage } from "./Stage";
import { useWallet } from "./WalletContext";

/**
 * A Card the Player holds, or has deposited without drawing: its slab, Buyback Price, Sell and Borrow and trade. The
 * borrow sheet opens over it; a successful Draw moves to the same address, which then shows the Loan.
 */
export function OwnedCard({
  reveal,
  resume,
  borrowable,
  onChanged,
}: {
  reveal: Reveal;
  resume: boolean;
  /** False for a Card that is not a Metaplex Core asset: it can be sold back but not borrowed against. */
  borrowable: boolean;
  onChanged: () => void;
}) {
  const { wallet, openConnect } = useWallet();
  const router = useRouter();
  const [limits, setLimits] = useState<LimitsRead>();
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string>();
  const [error, setError] = useState<string>();
  const [sold, setSold] = useState<bigint>();
  useEffect(() => {
    readLimits().then(setLimits);
  }, []);

  const card = reveal.card.address;

  const sell = async () => {
    if (!wallet) return openConnect();
    setBusy(true);
    setError(undefined);
    try {
      const { refund } = await sellCard(wallet, card);
      setSold(refund);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const borrow = async (choice: Parameters<typeof runBorrow>[0]["choice"]) => {
    if (!wallet || !limits) return;
    setBusy(true);
    setError(undefined);
    const outcome = await runBorrow({ wallet, limits, reveal, resume, choice, onProgress: setProgress });
    setBusy(false);
    setProgress(undefined);
    if (outcome.ok) {
      onChanged();
      router.replace(cardPath(card));
    } else {
      setError(outcome.message);
      if (outcome.deposited && !resume) {
        setSheet(false);
        onChanged(); // the Card is in its Custody now: the screen shows it as deposited
      }
    }
  };

  const giveBack = async () => {
    if (!wallet) return;
    setBusy(true);
    setError(undefined);
    try {
      await reclaimUndrawn(wallet, address(card));
      onChanged();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  if (sold !== undefined) {
    const received = formatUsdc(sold);
    return (
      <main className="screen">
        <Stage badge={<Badge label="Sold for" amount={received} />}>
          <CardImage url={reveal.card.imageUrl} name={reveal.card.name} dim />
        </Stage>
        <div className="below center">
          <h1 className="title">Card sold</h1>
          <p className="subtitle">You receive {received}</p>
        </div>
        <div className="actions">
          <Link className="btn primary" href={CARDS}>
            Done
          </Link>
        </div>
      </main>
    );
  }

  const closeSheet = () => {
    if (busy) return; // the Deposit and the Draw are under way: the sheet stays until they finish
    setError(undefined);
    setSheet(false);
  };
  const borrowSheet = limits ? (
    <Dialog open={sheet} title="Borrow and trade" onClose={closeSheet}>
      <Sheet
        reveal={reveal}
        limits={limits.limits}
        busy={busy}
        progress={progress}
        error={error}
        onBorrow={borrow}
        onBack={closeSheet}
      />
    </Dialog>
  ) : null;

  if (resume) {
    return (
      <>
        <main className="screen">
          <Stage badge={<Badge label="Buyback Price" amount={formatUsdc(reveal.buyback)} />}>
            <CardImage url={reveal.card.imageUrl} name={reveal.card.name} />
          </Stage>
          <div className="below">
            <h1 className="title">Card deposited</h1>
            <p className="subtitle">
              Your Card is in its Custody and nothing is owed. You can take it back at any time.
            </p>
          </div>
          <div className="actions">
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            <button type="button" className="btn primary" disabled={busy} onClick={() => setSheet(true)}>
              Continue
            </button>
            <button type="button" className="btn secondary" disabled={busy} onClick={giveBack}>
              {busy ? "Returning the Card" : "Return the Card"}
            </button>
          </div>
        </main>
        {borrowSheet}
      </>
    );
  }

  return (
    <>
      <RevealScreen
        reveal={reveal}
        selling={busy}
        error={error}
        wallet={wallet}
        onSell={sell}
        onBorrow={borrowable ? () => (wallet ? setSheet(true) : openConnect()) : undefined}
        note={
          borrowable
            ? undefined
            : "This Card is not a Metaplex Core asset, so it cannot be borrowed against. You can still sell it back."
        }
      />
      {borrowSheet}
    </>
  );
}
