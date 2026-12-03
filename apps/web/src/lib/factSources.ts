type Sourced = { source: string };

export function factSources(facts: readonly Sourced[]): { common?: string; own: (string | undefined)[] } {
  const counts = new Map<string, number>();
  for (const f of facts) counts.set(f.source, (counts.get(f.source) ?? 0) + 1);
  let common: string | undefined;
  for (const [source, n] of counts)
    if (common === undefined || n > (counts.get(common) ?? 0)) common = source;
  return { common, own: facts.map((f) => (f.source === common ? undefined : f.source)) };
}
