import { NETWORK } from "@/lib/config";
import { formatUsdc } from "@/lib/money";
import { Button } from "./Button";
import { ExplorerLink } from "./ExplorerLink";
import { Check } from "./Pending";

export function Collect({
  amount,
  busy,
  onCollect,
  collected,
}: {
  amount: bigint;
  busy: boolean;
  onCollect: () => void;
  collected?: { amount?: bigint; signature: string };
}) {
  if (amount <= 0n) {
    return collected ? (
      <p className="collected" role="status">
        <Check />{" "}
        {collected.amount === undefined
          ? "Collection confirmed"
          : `Collected ${formatUsdc(collected.amount)}`}{" "}
        <ExplorerLink
          signature={collected.signature}
          network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
          what="collection"
        />
      </p>
    ) : null;
  }
  return (
    <section id="collect" className="collect-band" aria-label="Your share is ready">
      <p className="collect-text">
        Your share is ready <span className="collect-amount">{formatUsdc(amount)}</span>
      </p>
      <Button variant="primary" size="small" disabled={busy} onClick={onCollect} pending={busy}>
        {busy ? "Collecting" : "Collect"}
      </Button>
    </section>
  );
}
