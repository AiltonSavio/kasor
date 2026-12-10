import { queryOptions, skipToken } from "@tanstack/react-query";
import { CheckoutRefused, checkoutApi } from "../checkout/api";
import type { WindowSession } from "../checkout/session";
import { SHOWN_FOR } from "./client";

/** A refusal (4xx) is final; a busy server (5xx) or a lost request is asked again, three times at most. */
const notRefused = (failures: number, error: unknown) =>
  !(error instanceof CheckoutRefused && error.status < 500) && failures < 3;

/** One checkout session, as the window draws it. */
export const checkoutSessionRead = (id: string | undefined) =>
  queryOptions({
    queryKey: ["checkout-session", id ?? ""],
    queryFn: id ? () => checkoutApi.read(id) : skipToken,
    staleTime: SHOWN_FOR.checkoutSession,
    retry: notRefused,
  });

/** The earlier sessions of the same app this wallet paid a pack in and has not finished. */
export const checkoutWaitingRead = (id: string, wallet: string) =>
  queryOptions({
    queryKey: ["checkout-session", id, "waiting", wallet],
    queryFn: () => checkoutApi.waiting(id, wallet),
    staleTime: SHOWN_FOR.checkoutSession,
    retry: notRefused,
  });

/** An amount of USDC in the app's deposit token, and whether the window may swap into it. */
export const checkoutDepositRead = (id: string, amount: bigint | undefined) =>
  queryOptions({
    queryKey: ["checkout-session", id, "deposit-token", amount?.toString() ?? ""],
    queryFn: amount === undefined ? skipToken : () => checkoutApi.depositToken(id, amount),
    staleTime: SHOWN_FOR.checkoutDeposit,
    retry: notRefused,
  });

/** A session that moves on its own: its pack paid and opening, a pack still opening after the rip, or a sale confirming. */
export const sessionSettling = (s: WindowSession | undefined, stillOpening: boolean): boolean =>
  s !== undefined &&
  (s.state === "paid" || (s.state === "opened" && stillOpening) || s.salePending !== undefined);
