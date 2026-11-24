import type { Feed } from "@/server/predictFeed";

/** The app's own list of events; a failure is an error the Predictions tab turns into a sentence. */
export async function fetchPredictFeed(fetchFn: typeof fetch = fetch): Promise<Feed> {
  const res = await fetchFn("/api/predict/events");
  if (!res.ok) throw new Error(`The markets answered ${res.status}`);
  const body = (await res.json()) as Feed;
  if (!Array.isArray(body.events)) throw new Error("The markets list was unreadable");
  return body;
}
