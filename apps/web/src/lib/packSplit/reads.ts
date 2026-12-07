import type { QuestionPrices, SeatedSplit, SplitSummary } from "./types";

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return (await res.json()) as T;
}

export async function getSplitPrices(machine: string): Promise<QuestionPrices[]> {
  return (
    await getJson<{ questions: QuestionPrices[] }>(`/api/split/prices?machine=${encodeURIComponent(machine)}`)
  ).questions;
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
