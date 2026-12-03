import { forfeitStart, GRACE_SECS, STANDARD_WINDOW_SECS } from "@kasor/sdk";

export { GRACE_SECS, STANDARD_WINDOW_SECS };

export const becomesOursAt = (windowEnd: bigint, drawnAt: bigint): bigint => forfeitStart(windowEnd, drawnAt);

export function formatDay(unixSeconds: bigint, locale = "en-GB"): string {
  const date = new Date(Number(unixSeconds) * 1000);
  const weekday = date.toLocaleDateString(locale, { weekday: "short" });
  const rest = date.toLocaleDateString(locale, { day: "numeric", month: "short" });
  return `${weekday} ${rest}`;
}

export function formatDayTime(unixSeconds: bigint, locale = "en-GB"): string {
  const date = new Date(Number(unixSeconds) * 1000);
  const time = date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${formatDay(unixSeconds, locale)}, ${time}`;
}

export function ruleSentence(input: { sellsFor: string; receiveAfter: string; becomesOurs: bigint }): string {
  return `At the Deadline the Card is sold back to Collector Crypt for ${input.sellsFor} and you receive what is left after ${input.receiveAfter}. If Collector Crypt does not buy it and you do not repay, the Card becomes ours on ${formatDay(input.becomesOurs)}.`;
}
