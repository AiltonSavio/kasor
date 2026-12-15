import type { ReactNode } from "react";
import { type AmountToken, TokenAmount } from "../TokenAmount";

/** A swap's quote pays well under what the Sell button showed: it waits for her to read both amounts. */
export function shortSwapNotice({
  pays,
  shown,
  decimals,
  token,
}: {
  pays: bigint;
  shown: bigint;
  decimals: number;
  token: AmountToken | undefined;
}): ReactNode {
  return (
    <>
      This swap pays about <TokenAmount amount={pays} decimals={decimals} token={token} />, less than the{" "}
      <TokenAmount amount={shown} decimals={decimals} token={token} /> shown. Approve it or keep your USDC.
    </>
  );
}
