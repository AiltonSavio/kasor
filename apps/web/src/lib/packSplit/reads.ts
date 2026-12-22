import type { SplitContext } from "../tokenPack/community";
import type { QuestionPrices, SeatedSplit, SplitSummary } from "./types";

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return (await res.json()) as T;
}

/** `open`: whether this server opens Splits. One that does not may still quote their prices. */
export type SplitQuote = { questions: QuestionPrices[]; open: boolean };

export async function getSplitQuote(machine: string): Promise<SplitQuote> {
  const { questions, available } = await getJson<{ questions: QuestionPrices[]; available?: boolean }>(
    `/api/split/prices?machine=${encodeURIComponent(machine)}`,
  );
  return { questions, open: available !== false };
}

/** The Answers a Player can buy now. */
export async function getSplitPrices(machine: string): Promise<QuestionPrices[]> {
  const { questions, open } = await getSplitQuote(machine);
  return open ? questions : [];
}

export async function getFillingSplits(machine: string): Promise<SplitSummary[]> {
  return (await getJson<{ splits: SplitSummary[] }>(`/api/split/list?machine=${encodeURIComponent(machine)}`))
    .splits;
}

export async function getMySplits(player: string): Promise<SeatedSplit[]> {
  return (await getJson<{ splits: SeatedSplit[] }>(`/api/split/mine?player=${encodeURIComponent(player)}`))
    .splits;
}

export async function getSplit(split: string): Promise<SplitSummary | undefined> {
  const res = await fetch(`/api/split/${encodeURIComponent(split)}`, { cache: "no-store" });
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`the split answered ${res.status}`);
  return ((await res.json()) as { split: SplitSummary }).split;
}

export async function getTokenSplitQuestions(
  context: SplitContext,
  machine: string,
  player?: string,
  signal?: AbortSignal,
): Promise<QuestionPrices[]> {
  const response = await fetch("/api/split/open", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ context, machine, player, preview: true }),
    signal,
    cache: "no-store",
  });
  if (response.status === 403) return [];
  if (!response.ok) throw new Error("Could not check Split eligibility.");
  const body = await response.json();
  return body.ok ? body.questions : [];
}
