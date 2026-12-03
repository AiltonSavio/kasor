export const NEVER_SHOWN: readonly RegExp[] = [
  /\bforfeit(ed|ing|s|ure)?\b/i,
  /\b(pNFT|pNFTs|Metaplex|Core)\b/,
  /\bdraw(n|s|ing)?\b/i,
  /\breclaim(ed|ing|s)?\b/i,
  /\bsimulated?\b/i,
];

export function showsNeverShown(text: string): boolean {
  return NEVER_SHOWN.some((word) => word.test(text));
}

export function feedText(text: string): string {
  return text.replace(/\bdraw\b/gi, (w) => (w === w.toUpperCase() ? "TIE" : w[0] === "D" ? "Tie" : "tie"));
}
