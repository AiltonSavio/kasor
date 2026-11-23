import { formatUsdc } from "@/lib/money";

/** Shown when a stranger's Settle credited the Player's Claim account: one compact band with the amount and a Collect button. */
export function Collect({
  amount,
  busy,
  onCollect,
}: {
  amount: bigint;
  busy: boolean;
  onCollect: () => void;
}) {
  if (amount <= 0n) return null;
  return (
    <section id="collect" className="collect-band" aria-label="Your share is ready">
      <p className="collect-text">
        Your share is ready <span className="collect-amount">{formatUsdc(amount)}</span>
      </p>
      <button type="button" className="btn primary small" disabled={busy} onClick={onCollect}>
        {busy ? "Collecting" : "Collect"}
      </button>
    </section>
  );
}
