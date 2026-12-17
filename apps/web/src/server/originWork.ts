// Next can load separate copies of instrumentation and route modules.
const key = Symbol.for("kasor.originWork");
type Work = { draining: boolean; active: Set<Promise<unknown>> };
const slot = globalThis as unknown as { [key]?: Work };
slot[key] ??= { draining: false, active: new Set<Promise<unknown>>() };
const work: Work = slot[key];

export function cycle(job: () => Promise<unknown>) {
  if (work.draining) return;
  const task = job();
  work.active.add(task);
  const done = () => work.active.delete(task);
  void task.then(done, done);
}

export async function drainCycles() {
  work.draining = true;
  await Promise.allSettled(work.active);
}
