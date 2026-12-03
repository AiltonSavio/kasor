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
