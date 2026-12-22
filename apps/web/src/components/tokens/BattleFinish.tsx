"use client";
import type { FundedRoom } from "@kasor/sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { sendAndConfirm } from "@/lib/chain";
import { RPC_URL } from "@/lib/config";
import { battlePriceOf, battleRead } from "@/lib/data/rooms";
import { solRead } from "@/lib/data/wallet";
import { describeError } from "@/lib/errorWords";
import { battleWinner } from "@/lib/games/battle";
import {
  FinishError,
  type Finished,
  type FinishStep,
  finishable,
  finishBattle,
  readBattle,
} from "@/lib/games/finishBattle";
import { roomRpc } from "@/lib/games/roomRpc";
import { unsignedTransaction } from "@/lib/txs";
import type { AppWallet } from "@/lib/wallet/types";
import { answering } from "@/lib/wallet/wait";
import { Button } from "../Button";
import { useToast } from "../Toasts";

/** Four signatures' worth of network fees, in lamports: less than this cannot finish a Battle. */
const FEES = 20_000n;
const problems: Record<FinishError["reason"], string> = {
  "too-late": "The time for insured values is over, so there is no Battle. Each Player keeps their own Pack.",
  "not-open": "A Pack has not opened yet. Nothing is lost. Try again in a minute.",
  "no-room": "Could not read this Battle from the network. Try again.",
  "no-sol": "Your wallet needs a little SOL for the network fee. Add some and try again.",
};
const working: Record<FinishStep, string> = {
  opening: "Opening both Packs…",
  values: "Approve both insured values in your wallet.",
  cards: "Approve sending the Cards in your wallet.",
};

export type FinishView = {
  /** Only the Cards are left to send: both values are in. */
  valued?: boolean;
  /** The room itself cannot be read: Kasor's room server does not answer. */
  unread?: boolean;
  step?: FinishStep;
  /** How it ended, once this Player finished it. */
  ended?: { title: string; text: string };
};
/** Lets a Player end a late Battle from their own wallet. */
export function BattleFinish({
  valued,
  unread,
  step,
  ended,
  onFinish,
}: FinishView & { onFinish?: () => void }) {
  if (ended)
    return (
      <div className="battle-finish" role="status">
        <h2>{ended.title}</h2>
        <p>{ended.text}</p>
        <Button variant="primary" href="/cards">
          See your Cards
        </Button>
      </div>
    );
  return (
    <div className="battle-finish">
      <p role="status">
        {step
          ? working[step]
          : unread
            ? "Kasor can’t load this Battle right now. You can finish it yourself."
            : valued
              ? "Taking too long? Send them yourself."
              : "Taking too long? Finish it yourself."}
      </p>
      <Button variant="primary" pending={!!step} disabled={!!step} onClick={onFinish}>
        {valued ? "Send the Cards" : "Finish this Battle"}
      </Button>
      <p className="battle-finish-note">
        {valued ? "" : "Opens both Packs and sends the Cards. "}You pay the network fee.
      </p>
    </div>
  );
}

function endOf({ winner, room, missing }: Finished, player: string) {
  const own = room.seats[0].player === player ? 0 : 1;
  const late = missing.length ? " A Card that does not arrive in time is paid at its Pack’s price." : "";
  if (winner === "tie") return { title: "Exact tie", text: `Each Player keeps their own Card.${late}` };
  if (winner === "none") return { title: "No Battle", text: "Each Player keeps their own Pack." };
  if (winner === own)
    return {
      title: missing.length ? "You won" : "You won both Cards",
      text: missing.length ? late.trim() : "They are in your wallet.",
    };
  return {
    title: `${shortAddress(room.seats[winner].player)} won both Cards`,
    text: `This Battle is over.${late}`,
  };
}

const clock = () => BigInt(Math.floor(Date.now() / 1000));
/**
 * The way out for a Battle that is late, from what the network says and not from Kasor's room server. Nothing while the
 * Battle is on time, over, or not this wallet's.
 */
export function useBattleFinish({
  id,
  wallet,
  watch,
  unread,
  onDone,
}: {
  id: string | undefined;
  wallet?: AppWallet;
  /** Whether the page has reason to look: the room is opening, or cannot be read. */
  watch: boolean;
  unread: boolean;
  onDone: () => void;
}): ReactNode {
  const client = useQueryClient();
  const toast = useToast();
  const [step, setStep] = useState<FinishStep>();
  const [ended, setEnded] = useState<FinishView["ended"]>();
  const [running, setRunning] = useState<FundedRoom>();
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const { data } = useQuery({ ...battleRead(id ?? ""), enabled: !!id && !!wallet && watch && !running });
  const room = running ?? (watch ? data : undefined);
  async function finish() {
    if (!id || !wallet || !room || running) return;
    setRunning(room);
    setStep("opening");
    const chain = roomRpc(RPC_URL);
    try {
      const sol = await client.fetchQuery({ ...solRead(wallet.address), staleTime: 0 });
      if (sol < FEES) throw new FinishError("no-sol");
      const done = await finishBattle({
        player: wallet.address,
        rpc: chain,
        read: () => readBattle(chain, id),
        price: battlePriceOf,
        async submit(instructions) {
          const unsigned = await unsignedTransaction(wallet.address, instructions);
          return sendAndConfirm(await answering(wallet).signTransaction(unsigned));
        },
        now: clock,
        pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        step: (next) => active.current && setStep(next),
      });
      if (!active.current) return;
      setEnded(endOf(done, wallet.address));
      onDone();
    } catch (error) {
      if (!active.current) return;
      const text = error instanceof FinishError ? problems[error.reason] : describeError(error);
      toast({ kind: "error", text });
    } finally {
      if (active.current) {
        setStep(undefined);
        setRunning(undefined);
        void client.invalidateQueries({ queryKey: battleRead(id).queryKey });
      }
    }
  }
  if (ended) return watch && <BattleFinish ended={ended} />;
  if (!wallet || !room || (!running && !finishable(room, wallet.address, clock()))) return null;
  const valued = battleWinner(room, clock()) !== undefined;
  return <BattleFinish valued={valued} unread={unread} step={step} onFinish={() => void finish()} />;
}
