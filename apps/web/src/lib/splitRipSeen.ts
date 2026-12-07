const SEEN = (split: string) => `kasor:split-ripped:${split}`;

export function splitRipSeen(split: string): boolean {
  try {
    return localStorage.getItem(SEEN(split)) !== null;
  } catch {
    return true;
  }
}

export function markSplitRipSeen(split: string) {
  try {
    localStorage.setItem(SEEN(split), "1");
  } catch {}
}
