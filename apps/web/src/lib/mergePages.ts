/** `current` followed by the items of `incoming` whose key is not already there; the first of a repeated key stays. */
export function mergeByKey<T>(current: T[], incoming: T[], key: (item: T) => string): T[] {
  const seen = new Set(current.map(key));
  const out = [...current];
  for (const item of incoming) {
    const k = key(item);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}
