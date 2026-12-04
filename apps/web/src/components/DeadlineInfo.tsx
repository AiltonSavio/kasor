import { NETWORK } from "@/lib/config";
import { formatOwed, formatUsdc } from "@/lib/money";
import { Info } from "./Info";

export function DeadlineInfo({
  floor,
  owed,
  oursOn,
  overdue,
}: {
  floor: bigint;
  owed: bigint;
  oursOn: string;
  overdue: boolean;
}) {
  const sandbox = NETWORK === "devnet";
  if (overdue && !sandbox) return null;
  return (
    <Info label="the Deadline">
      {overdue ? null : (
        <span>
          At the Deadline the Card is sold back for {formatUsdc(floor)}, and you get what is left after the{" "}
          {formatOwed(owed)} you owe.
        </span>
      )}
      {sandbox ? (
        <span>The sandbox's Deadline is short, so you can watch it happen.</span>
      ) : (
        <span>If it is not sold and you have not repaid, the Card becomes ours on {oursOn}.</span>
      )}
    </Info>
  );
}
