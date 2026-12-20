/**
 * When the edge's copy of an answer should be refreshed, in milliseconds since the epoch. Past it the edge still answers
 * from its copy and fetches a new one after the answer, so no visitor waits for the server while the copy is good.
 */
export const REFRESH_AT_HEADER = "x-kasor-refresh-at";

/** Share complete display data for the remaining lifetime. Browser revisits revalidate. */
export function publicPolicy(seconds: number) {
  if (seconds < 1) return "no-store";
  return `public, max-age=0, s-maxage=${seconds}, stale-while-revalidate=1`;
}
export function publicJson(body: unknown, seconds: number, refreshAt?: number) {
  const headers: Record<string, string> = { "cache-control": publicPolicy(seconds) };
  if (refreshAt !== undefined && seconds >= 1) headers[REFRESH_AT_HEADER] = String(refreshAt);
  return Response.json(body, { headers });
}

export function splitPriceLifetime(
  answer: { available?: boolean; questions?: unknown; stock?: unknown } | undefined,
) {
  const questions = answer?.questions;
  return answer?.available === true && answer.stock && Array.isArray(questions) && questions.length > 0
    ? 60
    : 0;
}
