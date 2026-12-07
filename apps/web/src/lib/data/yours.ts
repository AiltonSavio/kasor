"use client";

import { address } from "@solana/kit";
import { queryOptions, skipToken } from "@tanstack/react-query";
import { SHOWN_FOR, walletRead } from "./client";

/** A wallet's Cards, held and deposited, with their Loans. The reading code loads with the first read. */
export const yoursRead = (owner: string | undefined) =>
  queryOptions({
    queryKey: walletRead(owner ?? "", "yours"),
    queryFn: owner ? async () => (await import("../useYours")).loadYours(address(owner)) : skipToken,
    staleTime: SHOWN_FOR.yours,
  });
