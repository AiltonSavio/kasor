import { formatUsdc } from "@/lib/money";
import { paysLine } from "@/lib/predict/question";
import { formatContracts } from "@/lib/predict/view";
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
  shares?: bigint;
  payout: bigint;
  minimum?: bigint;
  estimate?: boolean;
  requote?: boolean;
}) {
  return (
    <InfoTail text={paysLine(label, formatUsdc(payout), estimate)}>
      <Info label="what the bet buys">
        {formatContracts(shares)} shares{estimate ? " before the fee" : ""}, each paying $1 if {label} wins.
        {minimum !== undefined
          ? ` If the price moves first, you get at least ${formatUsdc(minimum)}${requote ? ", or are asked again" : ""}.`
          : ""}
      </Info>
    </InfoTail>
  );
}
