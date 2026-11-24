import { forfeitStart, GRACE_SECS, STANDARD_WINDOW_SECS } from "@card-margin/sdk";

export { GRACE_SECS, STANDARD_WINDOW_SECS };

/**
 * When the Card becomes ours if the Loan is neither repaid nor sold back: seven days after the later of the end of the
 * Buyback Window and 72 hours after the Draw. The program's own arithmetic (`forfeit_start`), through the SDK, so the
 * date a Player reads is the second the program opens at.
 */
export const becomesOursAt = (windowEnd: bigint, drawnAt: bigint): bigint => forfeitStart(windowEnd, drawnAt);

/** "Tue 2 Dec", in the viewer's time zone. */
export function formatDay(unixSeconds: bigint, locale = "en-GB"): string {
  const date = new Date(Number(unixSeconds) * 1000);
  const weekday = date.toLocaleDateString(locale, { weekday: "short" });
  const rest = date.toLocaleDateString(locale, { day: "numeric", month: "short" });
  return `${weekday} ${rest}`;
}

/** "Tue 2 Dec, 14:05": the day and the minute, for a date that matters to the hour. */
export function formatDayTime(unixSeconds: bigint, locale = "en-GB"): string {
  const date = new Date(Number(unixSeconds) * 1000);
  const time = date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${formatDay(unixSeconds, locale)}, ${time}`;
}

/** The two halves of the rule, in a Player's words: what happens at the Deadline, and what happens after it. */
export function ruleSentence(input: { sellsFor: string; receiveAfter: string; becomesOurs: bigint }): string {
  return `At the Deadline the Card is sold back to Collector Crypt for ${input.sellsFor} and you receive what is left after ${input.receiveAfter}. If Collector Crypt does not buy it and you do not repay, the Card becomes ours on ${formatDay(input.becomesOurs)}.`;
}
