"use client";

import { address } from "@solana/kit";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { sendAndConfirmFailure } from "@/lib/errors";
import { describeError } from "@/lib/errorWords";
import { fetchExitOf } from "@/lib/exit";
import { KEEP_EXIT_READS_MS } from "@/lib/exitReads";
import { playerSettle, reclaimWithDebt, repayWithSwap, swapRepayBytes, warmExit } from "@/lib/exits";
import { recordSold } from "@/lib/history";
import type { EndedHere, ExitIntent, ExitKind, LoanPorts, LoanScreen, Offer } from "@/lib/loanModel";
import type { LoanModel } from "@/lib/loanModel/runner";
import { refOf } from "@/lib/loanRef";
import { formatOwed, formatUsdc } from "@/lib/money";
import { phoenixCloseDeps } from "@/lib/phoenixDeps";
import { closePhoenixTrade } from "@/lib/phoenixTrade";
import { remember as rememberPosition } from "@/lib/pm/position";
import { runClaim } from "@/lib/predictRun";
import { saveLoanReceipt } from "@/lib/receipts";
import { SendMaybeLanded } from "@/lib/rpcRetry";
import { offerExpired, prepareSale } from "@/lib/sale";
import { fitSwap } from "@/lib/swapFit";
import { quoteSwap, type SwapQuote, SwapRefused } from "@/lib/tokenSwap";
import { loadTrade, saveTrade } from "@/lib/trade";
import { collectRun } from "./collectRun";
import type { SaleAsk } from "./SaleConfirm";
import { useTokenPay } from "./TokenPaySheet";
import {
  guardWallet,
  RunLeft,
  RunStopped,
  useActionRun,
  watchApproval,
  withConfirmedPayout,
} from "./useActionRun";
import { useWallet } from "./WalletContext";

export const LOAN_CLOSED = "This Loan has just closed. Back shows what happened.";

class CloseOutcome extends Error {}

class CloseMaybeLanded extends SendMaybeLanded {
  constructor(message: string) {
    super();
    this.message = message;
  }
}

const offerOf = (screen: LoanScreen, exit: ExitKind): Offer | undefined =>
  screen.kind === "open" || screen.kind === "closed" ? screen.exits.find((o) => o.exit === exit) : undefined;

/** The Exit running, as the Loan screens name it. */
export type ExitBusy = "reclaim" | "settle" | "claim" | undefined;

/** The open Loan's Exits, each run through `useActionRun`; the model hears what each one changed. */
export function useLoanExits(model: LoanModel, screen: LoanScreen, ports: LoanPorts) {
  const { wallet, fundedTick } = useWallet();
  const action = useActionRun();
  const [sale, setSale] = useState<SaleAsk>();
  const running = action.wait?.state.phase === "running" ? action.wait.state.run : undefined;
  const busy: ExitBusy =
    running === "repay"
      ? "reclaim"
      : running === "giveup"
        ? "settle"
        : running === "claim"
          ? "claim"
          : undefined;
  const now = () => ports.clock.now();
  const open = screen.kind === "open" ? screen : undefined;

  /** The reads an Exit needs are read ahead for the Player, and again before they go stale. */
  const card = model.snapshot().card;
  const exitStandard =
    open?.viewer === "player" && open.loan.standard !== "unsupported" ? open.loan.standard : undefined;
  useEffect(() => {
    if (!exitStandard) return;
    const warm = () => void warmExit(address(card), exitStandard);
    warm();
    const id = setInterval(warm, KEEP_EXIT_READS_MS);
    return () => clearInterval(id);
  }, [card, exitStandard]);

  const readFunds = useEffectEvent(() => {
    if (ports.network === "mainnet" && open?.viewer === "player") void model.readNow("usdc");
  });
  const funded = useRef(fundedTick);
  useEffect(() => {
    if (funded.current === fundedTick) return;
    funded.current = fundedTick;
    readFunds();
  }, [fundedTick]);

  const closedMeanwhile = async (): Promise<boolean> => {
    const at = now();
    try {
      if ((await ports.chain.loan(model.snapshot().card)) !== null) return false;
    } catch {
      return false;
    }
    model.observe({ of: "loan", at, value: null });
    return true;
  };

  const afterFailure = async (e: unknown, closed?: () => void): Promise<unknown> => {
    if (e instanceof RunLeft || e instanceof RunStopped) return e;
    if (!(await closedMeanwhile())) return e;
    closed?.();
    return e instanceof SendMaybeLanded ? e : new RunStopped(LOAN_CLOSED);
  };

  const runRepay = (winnings?: bigint, swap?: SwapQuote) => {
    if (!wallet || !open || action.wait) return;
    const { loan, owed } = open;
    const pm = open.venue.key === "pm" ? open.venue : undefined;
    const bet = winnings !== undefined && pm ? { position: pm.position, ref: pm.ref, winnings } : undefined;
    let ended: EndedHere | undefined;
    void action.begin({
      run: "repay",
      amount: formatOwed(owed),
      walletName: wallet.name,
      describe: (e) => sendAndConfirmFailure(e) ?? describeError(e),
      work: async (report) => {
        try {
          const balance = await ports.chain.usdc(wallet.address);
          if (balance + (bet?.winnings ?? 0n) + (swap?.receiveMin ?? 0n) < owed) {
            throw new Error(
              bet
                ? `You need ${formatOwed(owed - bet.winnings)} of USDC in this wallet besides the winnings to take the Card back. Or sell the Card: the winnings stay yours to take once its Loan is closed.`
                : `You need ${formatOwed(owed)} of USDC in this wallet to take the Card back.`,
            );
          }
          let signature: string;
          if (bet) {
            const [{ readPmMarket }, { collectAndRepay }] = await Promise.all([
              import("@/lib/pm/bundle"),
              import("@/lib/pm/winExit"),
            ]);
            const market = await readPmMarket(bet.position.market);
            signature = await collectAndRepay(watchApproval(wallet, report), loan, {
              market,
              shown: bet.winnings,
            });
            rememberPosition(bet.ref, { ...bet.position, claim: signature });
          } else if (swap) {
            signature = await repayWithSwap(watchApproval(wallet, report), loan, swap);
          } else {
            signature = await reclaimWithDebt(watchApproval(wallet, report), loan);
          }
          report.step(1);
          saveLoanReceipt(refOf(loan), "repay", signature);
          model.observe({ of: "loanEnded", at: now() });
          ended = { kind: "returned", signature, repaid: owed, fee: loan.fee };
        } catch (e) {
          throw await afterFailure(e);
        }
      },
      finish: () => {
        if (ended) model.observe({ of: "ended", at: now(), ended });
      },
    });
  };

  const tokenPay = useTokenPay({
    purpose: "loan",
    wallet,
    quote: async (input) => {
      if (!wallet || !open) throw new SwapRefused(LOAN_CLOSED);
      const fitted = await fitSwap("the Repay", {
        quote: (maxAccounts) => quoteSwap({ ...input, maxAccounts }),
        build: (quote) => swapRepayBytes(open.loan, wallet.address, quote),
      });
      return fitted.quote;
    },
    confirm: (quote) => runRepay(undefined, quote),
  });

  const repay = () => (open?.repay.plan === "token" ? tokenPay.show(open.owed) : runRepay());

  const openSale = async () => {
    if (!wallet || !open || busy !== undefined) return;
    setSale({ phase: "quoting" });
    try {
      const offer = await prepareSale(open.loan);
      setSale((s) => (s?.phase === "quoting" ? { phase: "ready", offer } : s));
    } catch (e) {
      if (await closedMeanwhile()) return setSale(undefined);
      setSale((s) => (s ? { phase: "failed", message: describeError(e) } : s));
    }
  };

  const confirmSale = () => {
    if (sale?.phase !== "ready" || !wallet || !open || action.wait) return;
    const shown = sale.offer;
    const player = wallet;
    const loan = open.loan;
    const { name, imageUrl } = open.card;
    let finishing: (() => void) | undefined;
    void action.begin({
      run: "giveup",
      amount: formatUsdc(shown.split.received),
      walletName: player.name,
      describe: (e) => sendAndConfirmFailure(e) ?? describeError(e),
      work: withConfirmedPayout(
        async (report) => {
          try {
            let offer = shown;
            if (offerExpired(offer, Math.floor(now() / 1000))) {
              const fresh = await prepareSale(loan);
              if (fresh.split.price !== offer.split.price) {
                setSale({ phase: "ready", offer: fresh, changed: true });
                throw new RunStopped(
                  "The price changed while you were reading. Back shows the figures now; nothing was sold.",
                );
              }
              offer = fresh;
            }
            const { signature } = await playerSettle(watchApproval(player, report), loan, offer.quote);
            saveLoanReceipt(refOf(loan), "giveup", signature);
            recordSold(ports.store, player.address, {
              card: loan.card,
              name,
              imageUrl,
              price: offer.split.price.toString(),
              at: now(),
              signature,
            });
            model.observe({ of: "loanEnded", at: now() });
            return signature;
          } catch (e) {
            throw await afterFailure(e, () => setSale(undefined));
          }
        },
        async (signature, report) => {
          const event = await fetchExitOf(signature);
          if (event?.kind !== "settled") return false;
          report.step(2);
          report.amount(formatUsdc(event.toPlayer));
          recordSold(ports.store, player.address, {
            card: loan.card,
            name,
            imageUrl,
            refund: event.toPlayer.toString(),
            price: event.price.toString(),
            at: now(),
            signature,
          });
          finishing = () => {
            setSale(undefined);
            model.observe({
              of: "ended",
              at: now(),
              ended: { kind: "sold", signature, price: event.price, received: event.toPlayer },
            });
          };
          return true;
        },
      ),
      finish: () => finishing?.(),
    });
  };

  const claimWinnings = () => {
    if (!wallet || open?.venue.key !== "predict" || action.wait) return;
    const { bet, read } = open.venue;
    if (!read) return;
    const reread = () => void model.readNow("venue:read");
    void action.begin({
      run: "claim",
      amount: formatUsdc(offerOf(open, "claim-winnings")?.amount ?? 0n),
      walletName: wallet.name,
      describe: describeError,
      work: async (report) => {
        const out = await runClaim({
          wallet: watchApproval(wallet, report),
          stored: bet,
          state: read.state,
          onProgress: () => undefined,
        });
        if (!out.ok) throw new Error(out.message);
        report.step(1);
      },
      finish: reread,
      back: reread,
    });
  };

  const collect = () => {
    if (!wallet || screen.kind !== "closed" || action.wait) return;
    void action.begin(
      collectRun(wallet, screen.claim, ({ amount, signature }) => {
        model.observe({ of: "collected", at: now(), amount, signature });
        void model.readNow("claim");
      }),
    );
  };

  const closeTrade = () => {
    const venue = screen.kind === "open" || screen.kind === "closed" ? screen.venue : undefined;
    if (!wallet || venue?.key !== "phoenix" || !venue.owns || action.wait) return;
    const trade = venue.trade;
    const ref = refOf(trade);
    const recall = () => void model.readNow("stored");
    void action.begin({
      run: "close",
      amount: formatUsdc(offerOf(screen, "close-trade")?.amount ?? 0n),
      walletName: wallet.name,
      describe: (e) =>
        e instanceof CloseOutcome ? e.message : (sendAndConfirmFailure(e) ?? describeError(e)),
      work: async (report) => {
        const current = loadTrade(ref, ports.store) ?? trade;
        if (current.status === "closed") report.step(1);
        const outcome = await closePhoenixTrade(
          current,
          phoenixCloseDeps(guardWallet(wallet, report), {
            save: (t) => {
              saveTrade(t, ports.store);
              if (report.current()) recall();
            },
            step: report.step,
            amount: report.amount,
          }),
        );
        if (!outcome.ok)
          throw outcome.maybe ? new CloseMaybeLanded(outcome.message) : new CloseOutcome(outcome.message);
      },
      finish: () => {
        recall();
        void model.readNow("venue:balance");
      },
      back: recall,
    });
  };

  const runIntent = useEffectEvent((chosen: ExitIntent) => {
    if (busy !== undefined) return;
    model.observe({ of: "intent", at: now() });
    window.history.replaceState(window.history.state, "", window.location.pathname);
    if (chosen === "repay") repay();
    else void openSale();
  });
  const due = open?.run;
  useEffect(() => {
    if (due) runIntent(due);
  }, [due]);

  /** Pressed on the screen that could not read the Loan: run it once the Loan is read. */
  const readThen = (exit?: ExitIntent) => {
    if (exit) model.observe({ of: "intent", at: now(), exit });
    void model.readNow("loan");
    void model.readNow("info");
  };

  return {
    action,
    busy,
    sale,
    closeSale: () => setSale(undefined),
    tokenPay,
    repay,
    takeWinnings: (winnings: bigint) => runRepay(winnings),
    openSale,
    confirmSale,
    claimWinnings,
    collect,
    closeTrade,
    readThen,
  };
}
