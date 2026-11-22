import { formatUsdc } from "@/lib/money";

/** Shown when a stranger's Settle credited the Player's Claim account: one clear button to collect it. */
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
    <section id="collect" className="section">
      <h2 className="h2">Your share is ready</h2>
      <p className="muted collect-note">A sale of your Card paid this into your Claim account.</p>
      <button type="button" className="btn primary" disabled={busy} onClick={onCollect}>
        Collect {formatUsdc(amount)}
      </button>
    </section>
  );
}
