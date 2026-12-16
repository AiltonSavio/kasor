"use client";

import { isAddress } from "@solana/kit";
import { type QueryClient, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { pageDataClient, SHOWN_FOR } from "./client";

export function parseCapabilities(body: unknown) {
  const fields = body as Record<string, unknown> | null;
  const table = (value: unknown) => (typeof value === "string" && isAddress(value) ? value : undefined);
  const pnftTable = table(fields?.pnftTable);
  const compressedTable = table(fields?.compressedTable);
  return {
    borrowing: fields?.borrowing === true,
    email: fields?.email === true,
    ...(fields?.pnft === true ? { pnft: true as const } : {}),
    legacy: fields?.legacy === true,
    compressed: fields?.compressed === true,
    ...(pnftTable && { pnftTable }),
    ...(compressedTable && { compressedTable }),
  };
}

export type Capabilities = ReturnType<typeof parseCapabilities>;

async function requestCapabilities() {
  const response = await fetch("/api/attest/capabilities", { cache: "no-store" });
  if (!response.ok) throw new Error("Could not check borrowing availability");
  return parseCapabilities(await response.json());
}

export const capabilitiesRead = () =>
  queryOptions({
    queryKey: ["attestor-capabilities"],
    queryFn: requestCapabilities,
    // Pausing until reconnect would keep a previous yes active on the Card.
    networkMode: "always",
    staleTime: SHOWN_FOR.capabilities,
  });

/** A failed refresh leaves the last answer in the cache, but cannot authorize a Loan. */
export function useCapabilities(enabled = true) {
  const result = useQuery({
    ...capabilitiesRead(),
    enabled,
    refetchInterval: SHOWN_FOR.capabilities,
  });
  return result.isError ? undefined : result.data;
}

/** An open ticket keeps its terms and email field until the Player leaves it. */
export function useTicketCapabilities() {
  const client = useQueryClient();
  const [answer, setAnswer] = useState<Capabilities>();
  // Strict Mode can replay the effect for the same mounted ticket.
  const request = useRef<Promise<Capabilities | undefined> | undefined>(undefined);
  useEffect(() => {
    let active = true;
    request.current ??= freshCapabilities(client);
    request.current.then((result) => {
      if (active) setAnswer(result);
    });
    return () => {
      active = false;
    };
  }, [client]);
  return answer;
}

/** A pending screen read may predate the action. Only share the answer after the action gets its own. */
export async function freshCapabilities(client = pageDataClient()) {
  const answer = await requestCapabilities().catch(() => undefined);
  if (answer) client.setQueryData(capabilitiesRead().queryKey, answer);
  return answer;
}

export function lendingReaders(client?: QueryClient) {
  const read = client
    ? () => client.fetchQuery(capabilitiesRead()).catch(() => undefined)
    : freshCapabilities;
  return {
    legacyLending: async () => (await read())?.legacy === true,
    compressedLending: async () => (await read())?.compressed === true,
  };
}
