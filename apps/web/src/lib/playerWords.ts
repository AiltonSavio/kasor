/**
 * The words a Player never reads, as whole words: "forfeit", "pNFT", "Core", "Metaplex", "Draw", "Reclaim" and "simulated",
 * with their forms. The code keeps its own names; the source checks in the tests and the feed below hold every screen to this.
 */
export const NEVER_SHOWN: readonly RegExp[] = [
  /\bforfeit(ed|ing|s|ure)?\b/i,
  /\b(pNFT|pNFTs|Metaplex|Core)\b/,
  /\bdraw(n|s|ing)?\b/i,
  /\breclaim(ed|ing|s)?\b/i,
  /\bsimulated?\b/i,
];

/** Whether `text` holds a word a Player never reads. */
export function showsNeverShown(text: string): boolean {
  return NEVER_SHOWN.some((word) => word.test(text));
}

/**
 * Text from a feed (a market's outcome, an event's title) in the app's own words: a soccer game's third outcome is a Tie,
 * whatever case the feed writes "Draw" in.
 */
export function feedText(text: string): string {
  return text.replace(/\bdraw\b/gi, (w) => (w === w.toUpperCase() ? "TIE" : w[0] === "D" ? "Tie" : "tie"));
}
