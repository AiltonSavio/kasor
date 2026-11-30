import { formatUsdc } from "@/lib/money";
import { paysLine } from "@/lib/predict/question";
import { Info } from "./Info";
import { InfoTail } from "./InfoTail";

export function BetPayout({
  label,
  payout,
  shares = payout,
  minimum,
  estimate = false,
  requote = false,
}: {
  label: string;
  /** In a pm-AMM quote each micro-share pays one micro-dollar on a win. */
  shares?: bigint;
  payout: bigint;
  minimum?: bigint;
  estimate?: boolean;
  requote?: boolean;
}) {
  const quantity = (Number(shares) / 1_000_000).toFixed(2).replace(/\.?0+$/, "");
  return (
    <InfoTail text={paysLine(label, formatUsdc(payout), estimate)}>
      <Info label="what the bet buys">
        About {quantity} shares{estimate ? " before the fee" : ""}. Each pays $1 if the market settles on{" "}
        {label}.
        {minimum !== undefined
          ? ` If the price moves before your bet is placed, your minimum winning payout is ${formatUsdc(minimum)}. ${requote ? "A lower quote needs your approval." : "The bet will not go through at a lower payout."}`
          : ""}{" "}
        A loss pays nothing.
      </Info>
    </InfoTail>
  );
}
