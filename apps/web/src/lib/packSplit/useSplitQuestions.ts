"use client";
import { useEffect, useState } from "react";
import { getSplitPrices } from "./client";
import type { QuestionPrices } from "./types";

const kept = new Map<string, Promise<QuestionPrices[]>>();

export function splitQuestionsFor(code: string): Promise<QuestionPrices[]> {
  let read = kept.get(code);
  if (!read) {
    read = getSplitPrices(code).catch(() => {
      kept.delete(code);
      return [];
    });
    kept.set(code, read);
  }
  return read;
}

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
