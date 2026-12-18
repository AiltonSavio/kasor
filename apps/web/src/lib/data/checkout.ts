import { rpcAttemptChain } from "@kasor/sdk";
import {
  type FetchQueryOptions,
  type QueryClient,
  type QueryKey,
  queryOptions,
  skipToken,
} from "@tanstack/react-query";
import { CheckoutRefused, checkoutApi, sessionRefused, tokenCheckoutApi } from "../checkout/api";
import { inputPayment, walletSwap } from "../checkout/inputPayment";
import type { PublicSessionView, WindowSession } from "../checkout/session";
import { quoteBuy, SwapBusy, SwapRefused } from "../tokenSwap";
import { SHOWN_FOR, walletRead } from "./client";

/** A refusal (4xx) is final; a busy server (5xx) or a lost request is asked again, three times at most. */
const notRefused = (failures: number, error: unknown) =>
  !(error instanceof CheckoutRefused && error.status < 500) && failures < 3;

const READ_LIMIT_MS = 60_000;
const limited = (error: unknown) => error instanceof CheckoutRefused && error.status === 429;
const sessionRetry = {
  retry: (failures: number, error: unknown) => !sessionRefused(error) && failures < 3,
  retryDelay: (failures: number, error: unknown) => (limited(error) ? READ_LIMIT_MS : 1000 * 2 ** failures),
};

/** The read limit is per minute. Respect it even when the query's own retries have run out. */
export function sessionInterval(settling: boolean, error: unknown) {
  if (sessionRefused(error)) return false;
  if (limited(error)) return READ_LIMIT_MS;
  return settling || error ? SHOWN_FOR.checkoutSettling : false;
}

/** An action needs one fresh answer. Joining a poll in its retry delay would hold the wallet or the reveal. */
export async function readSessionNow<T, K extends QueryKey>(
  data: QueryClient,
  options: FetchQueryOptions<T, unknown, T, K>,
) {
  await data.cancelQueries({ queryKey: options.queryKey, exact: true });
  return data.fetchQuery({ ...options, staleTime: 0, retry: false });
}

/** One checkout session, as the window draws it. */
export const checkoutSessionRead = (id: string | undefined) =>
  queryOptions({
    queryKey: ["checkout-session", id ?? ""],
    queryFn: id ? () => checkoutApi.read(id) : skipToken,
    staleTime: SHOWN_FOR.checkoutSession,
    ...sessionRetry,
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

/**
 * What one sale's USDC buys of a token by the swap route quoted now, in the token's base units: null when no route
 * takes that size within the impact cap. Asked at the sale's own size, where the swap is judged; a busy swap service
 * is an error, asked again, never a refusal.
 */
export const saleRouteRead = (mint: string | undefined, usdc: bigint | undefined) =>
  queryOptions({
    queryKey: ["sale-route", mint ?? "", usdc?.toString() ?? ""],
    queryFn:
      mint === undefined || usdc === undefined
        ? skipToken
        : () =>
            quoteBuy({ outputMint: mint, usdc }).then(
              (quote) => quote.outAmount.toString(),
              (error: unknown) => {
                if (error instanceof SwapRefused && !(error instanceof SwapBusy)) return null;
                throw error;
              },
            ),
    staleTime: SHOWN_FOR.saleRoute,
    retry: 1,
  });

/** A session that moves on its own: its pack paid and opening, a pack still opening after the rip, or a sale confirming. */
export const sessionSettling = (s: WindowSession | undefined, stillOpening: boolean): boolean =>
  s !== undefined &&
  (s.rehearsalPending === true ||
    s.state === "paid" ||
    (s.state === "opened" && (stillOpening || !!s.confirming)) ||
    !!s.approval ||
    s.salePending !== undefined ||
    s.swapPending !== undefined);

/** A Player's own token checkout (ADR 0016). Each read also settles a sale or a swap on its way. */
export const tokenCheckoutRead = (id: string | undefined) =>
  queryOptions({
    queryKey: ["token-checkout", id ?? ""],
    queryFn: id ? () => tokenCheckoutApi.read(id) : skipToken,
    staleTime: SHOWN_FOR.checkoutSession,
    ...sessionRetry,
  });

/** A token checkout that moves on its own: its payment confirming, its Pack opening, its sale or its swap confirming. */
export const tokenCheckoutSettling = (
  s: PublicSessionView | undefined,
  {
    error,
    waitTimedOut,
    stillOpening,
  }: { error?: unknown; waitTimedOut?: boolean; stillOpening?: boolean } = {},
): boolean =>
  s !== undefined &&
  !sessionRefused(error) &&
  !waitTimedOut &&
  ((stillOpening === true && s.state === "opened") ||
    s.rehearsalPending === true ||
    s.state === "paid" ||
    s.confirming !== undefined ||
    !!s.approval ||
    s.salePending !== undefined ||
    s.swapPending !== undefined);

/** The checkouts a wallet paid a Pack in and has not finished: the way back to one from another visit. */
export const tokenCheckoutsOfRead = (wallet: string | undefined) =>
  queryOptions({
    queryKey: walletRead(wallet ?? "", "token-checkouts"),
    queryFn: wallet ? () => tokenCheckoutApi.ofWallet(wallet) : skipToken,
    staleTime: SHOWN_FOR.checkoutSession,
    retry: notRefused,
  });

/** Where each of a wallet's Cards was bought: the token, its checkout and the creator's page. Each rip adds one. */
export const cardOriginsRead = (wallet: string | undefined) =>
  queryOptions({
    queryKey: walletRead(wallet ?? "", "card-origins"),
    queryFn: wallet ? () => tokenCheckoutApi.cards(wallet) : skipToken,
    staleTime: SHOWN_FOR.yours,
    retry: notRefused,
  });

/** A reload between the input swap and the Pack payment resumes at the recorded signature. */
export const checkoutInputRead = (id: string | undefined) =>
  queryOptions({
    queryKey: ["token-checkout", id ?? "", "input"],
    queryFn: id
      ? async () => {
          const { rpc } = await import("../chain");
          return inputPayment(id).read(rpcAttemptChain(rpc, "history"));
        }
      : skipToken,
    staleTime: SHOWN_FOR.checkoutSession,
    refetchInterval: (q) =>
      q.state.data === "pending" || q.state.error ? SHOWN_FOR.checkoutSettling : false,
  });

/** Whether a swap this wallet sent from any checkout on this device may still land. */
export const walletSwapRead = (wallet: string) =>
  queryOptions({
    queryKey: ["token-checkout", "wallet-swap", wallet],
    queryFn: async () => {
      const { rpc } = await import("../chain");
      return walletSwap(wallet).pending(rpcAttemptChain(rpc, "history"));
    },
    staleTime: 0,
  });
