type Listener = () => void;
const listeners = new Set<Listener>();

export function onConfirmed(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function announceConfirmed(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {}
  }
}
