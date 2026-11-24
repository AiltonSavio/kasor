type Point = { time: number; price: bigint };

/** The ticket's chart: still being fetched, drawn, or a real failure to read. Only a finished read can be a failure. */
export type ChartLoad = { status: "loading" } | { status: "ready"; points: Point[] } | { status: "failed" };

export const CHART_LOADING: ChartLoad = { status: "loading" };

/**
 * The chart after a read finished with `points`: drawn when there are enough of them; otherwise a failure, unless a chart is
 * already on screen, which then stays (a refresh that fails does not blank a good chart).
 */
export function chartAfterRead(previous: ChartLoad, points: Point[]): ChartLoad {
  if (points.length >= 2) return { status: "ready", points };
  return previous.status === "ready" ? previous : { status: "failed" };
}
