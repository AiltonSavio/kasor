export function readMayLand(next: { kind: string }, waiting: boolean): boolean {
  return !waiting || next.kind === "owned";
}
