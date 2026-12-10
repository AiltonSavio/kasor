import { queryOptions, skipToken } from "@tanstack/react-query";
import { CheckoutRefused, checkoutApi } from "../checkout/api";
import type { WindowSession } from "../checkout/session";
import { SHOWN_FOR } from "./client";

const notRefused = (failures: number, error: unknown) => !(error instanceof CheckoutRefused) && failures < 2;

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

/** A session that moves on its own: its pack paid and opening, a pack still opening after the rip, or a sale confirming. */
export const sessionSettling = (s: WindowSession | undefined, stillOpening: boolean): boolean =>
  s !== undefined &&
  (s.state === "paid" || (s.state === "opened" && stillOpening) || s.salePending !== undefined);
