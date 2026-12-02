"use client";
// Whether a pack can be split, and its questions (ticket 77): read once per pack and kept for this page's life, so the main
// screen's carousel can show Split beside Rip without asking again for every pack it passes.
import { useEffect, useState } from "react";
import { getSplitPrices } from "./client";
import type { QuestionPrices } from "./types";

const kept = new Map<string, Promise<QuestionPrices[]>>();

/** A pack's split questions; an empty list where Pack Splits do not run or the pack has none. */
export function splitQuestionsFor(code: string): Promise<QuestionPrices[]> {
  let read = kept.get(code);
  if (!read) {
    read = getSplitPrices(code).catch(() => {
      // a failed read is asked again next time, never kept as "no questions"
      kept.delete(code);
      return [];
    });
    kept.set(code, read);
  }
  return read;
}

/** The questions of the pack with this code; undefined while they are read. */
export function useSplitQuestions(code: string | undefined): QuestionPrices[] | undefined {
  const [read, setRead] = useState<{ code: string; questions: QuestionPrices[] }>();
  useEffect(() => {
    if (!code) return;
    let live = true;
    void splitQuestionsFor(code).then((questions) => live && setRead({ code, questions }));
    return () => {
      live = false;
    };
  }, [code]);
  return read && read.code === code ? read.questions : undefined;
}
