import type { Received, SoldToken } from "@/lib/checkout/soldSale";
import { TokenAmount } from "./TokenAmount";

/** What a sale paid her: its USDC in words, or the amount of the token with the token's icon. */
export function ReceivedAmount({
  received,
  token,
}: {
  received: Received;
  token: Pick<SoldToken, "symbol" | "image"> | undefined;
}) {
  if ("usdc" in received) return received.usdc;
  return (
    <>
      <TokenAmount amount={received.amount} decimals={received.decimals} token={token} />
      {token ? null : " of the token"}
    </>
  );
}
