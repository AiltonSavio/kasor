type Point = { time: number; price: bigint };

/** The ticket's chart: still being fetched, drawn, or a real failure to read. Only a finished read can be a failure. */
export type ChartLoad =
  | { status: "loading"; previous?: Point[] }
  | { status: "ready"; points: Point[] }
  | { status: "failed" };

export const CHART_LOADING: ChartLoad = { status: "loading" };

/** A new range or market starts loading; the chart on screen stays, dimmed, under the shimmer until the new one is drawn. */
export function chartLoadingFrom(current: ChartLoad): ChartLoad {
  if (current.status === "ready") return { status: "loading", previous: current.points };
  if (current.status === "loading" && current.previous) return current;
  return CHART_LOADING;
}

/**
 * The chart after a read finished with `points`: drawn when there are enough of them; otherwise a failure, unless a chart is
 * already on screen, which then stays (a refresh that fails does not blank a good chart).
 */
export function chartAfterRead(previous: ChartLoad, points: Point[]): ChartLoad {
  if (points.length >= 2) return { status: "ready", points };
  return previous.status === "ready" ? previous : { status: "failed" };
}
