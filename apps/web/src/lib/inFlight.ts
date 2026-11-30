/**
 * Shares one run of `read` between callers that ask for the same key while it is under way. Once it has settled the next
 * caller starts a new one: nothing is kept.
 */
export function shareInFlight<T>(
  reading: Map<string, Promise<T>>,
  key: string,
  read: () => Promise<T>,
): Promise<T> {
  const under = reading.get(key);
  if (under) return under;
  const started = read().finally(() => reading.delete(key));
  reading.set(key, started);
  return started;
}
