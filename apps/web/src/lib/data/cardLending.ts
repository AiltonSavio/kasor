"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { PLAIN } from "../attestMessages";
import type { CardStandard } from "../loans";
import { type Capabilities, capabilitiesRead } from "./capabilities";
import { SHOWN_FOR, walletRead } from "./client";

type Verdict = { ok: true; standard: CardStandard } | { ok: false; reason: string };
type Offer = { ok: true; standard: CardStandard } | { ok: false; message?: string };

export const cardLendingRead = (card: string, player: string) =>
  queryOptions({
    queryKey: walletRead(player, "card-lending", card),
    queryFn: async ({ signal }): Promise<Verdict> => {
      const response = await fetch("/api/attest/card", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ card, player }),
        signal,
      });
      if (response.status === 429) return { ok: false, reason: "rate-limited" };
      const result = await response.json();
      if (result?.ok === false && typeof result.reason === "string")
        return { ok: false, reason: result.reason };
      if (!response.ok) throw new Error("Could not check Card lending");
      const standard = result?.standard;
      if (
        result?.ok === true &&
        (standard === "core" || standard === "pnft" || standard === "legacy" || standard === "compressed")
      )
        return { ok: true, standard };
      throw new Error("Invalid Card verdict");
    },
    staleTime: SHOWN_FOR.cardLending,
    networkMode: "always",
  });

export function standardRefusal(standard: CardStandard | undefined, caps: Capabilities) {
  if (standard && standard !== "core" && caps[standard] !== true)
    return PLAIN[`${standard}-not-enabled`] ?? PLAIN["unsupported-standard"];
}

export function offerForCard(verdict: Verdict | undefined, caps: Capabilities | undefined): Offer {
  if (verdict && !verdict.ok)
    return { ok: false, message: Object.hasOwn(PLAIN, verdict.reason) ? PLAIN[verdict.reason] : undefined };
  if (!verdict || !caps?.borrowing) return { ok: false };
  const message = standardRefusal(verdict.standard, caps);
  return message ? { ok: false, message } : verdict;
}

/** A refresh can change the Card screen. The ticket keeps the answer it opened with until it closes. */
export function useCardOffer(card: string, player: string | undefined, enabled: boolean, trade: boolean) {
  const active = enabled && !!player;
  const verdict = useQuery({
    ...cardLendingRead(card, player ?? ""),
    enabled: active,
    refetchInterval: SHOWN_FOR.cardLending,
  });
  const caps = useQuery({ ...capabilitiesRead(), enabled: active, refetchInterval: SHOWN_FOR.capabilities });
  const pending = active && (verdict.isPending || caps.isPending);
  const live: Offer =
    !active || pending
      ? { ok: false }
      : verdict.isError || (caps.isError && verdict.data?.ok)
        ? { ok: false, message: PLAIN["chain-unreachable"] }
        : offerForCard(verdict.data, caps.isError ? undefined : caps.data);
  const [ticket, setTicket] = useState<{ player: string; card: string; standard: CardStandard }>();
  if (ticket && (!trade || ticket.player !== player || ticket.card !== card)) setTicket(undefined);
  if (trade && active && ticket?.player === player && ticket?.card === card)
    return { offer: { ok: true, standard: ticket.standard } as const, pending: false };
  if (trade && live.ok && player) setTicket({ player, card, standard: live.standard });
  return { offer: live, pending };
}
