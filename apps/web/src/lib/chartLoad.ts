type Point = { time: number; price: bigint };

export type ChartLoad =
  | { status: "loading"; previous?: Point[] }
  | { status: "ready"; points: Point[] }
  | { status: "failed" };

export const CHART_LOADING: ChartLoad = { status: "loading" };

export function chartLoadingFrom(current: ChartLoad): ChartLoad {
  if (current.status === "ready") return { status: "loading", previous: current.points };
  if (current.status === "loading" && current.previous) return current;
  return CHART_LOADING;
}

export function chartAfterRead(previous: ChartLoad, points: Point[]): ChartLoad {
  if (points.length >= 2) return { status: "ready", points };
  return previous.status === "ready" ? previous : { status: "failed" };
}
