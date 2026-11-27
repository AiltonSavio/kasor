import { NETWORK } from "@/lib/config";
import { formatOwed, formatUsdc } from "@/lib/money";
import { Info } from "./Info";

/**
 * The sentence that says what happens at the Deadline, behind the info button beside "Repay by" on a live Card's screen:
 * the sale to Collector Crypt, the Card becoming ours if nobody buys it, and on the sandbox why the Deadline is short.
 * After the Deadline has passed the screen's own warning says it, so only the sandbox note is left.
 */
export function DeadlineInfo({
  floor,
  owed,
  oursOn,
  overdue,
}: {
  floor: bigint;
  owed: bigint;
  /** The day the Card becomes ours, already formatted. */
  oursOn: string;
  overdue: boolean;
}) {
  const sandbox = NETWORK === "devnet";
  if (overdue && !sandbox) return null;
  return (
    <Info label="the Deadline">
      {overdue ? null : (
        <span>
          At the Deadline the Card is sold back to Collector Crypt for {formatUsdc(floor)} and you receive
          what is left after {formatOwed(owed)}. If Collector Crypt does not buy it and you do not repay, the
          Card becomes ours on {oursOn}.
        </span>
      )}
      {sandbox ? (
        <span>
          The sandbox uses a short Deadline so you can watch the automatic sale; on mainnet it is hours before
          the buyback window ends.
        </span>
      ) : null}
    </Info>
  );
}
