/** A wait in the words a Player reads: seconds while it is short, whole minutes after. */
export function waitWords(secs: number): string {
  if (secs >= 90) return `${Math.ceil(secs / 60)} minutes`;
  const whole = Math.max(1, Math.ceil(secs));
  return whole === 1 ? "1 second" : `${whole} seconds`;
}

/** The one sentence for a request limit, wherever it is met: `secs` is how long the server said to wait. */
export function limitSentence(secs: number | undefined): string {
  return `Too many requests. Please wait ${secs === undefined ? "a few minutes" : waitWords(secs)} and try again.`;
}
