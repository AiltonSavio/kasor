import { QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { SPEC_LIMITS } from "@/lib/borrow";
import { cardDataRead } from "@/lib/data/cards";
import { newDataClient } from "@/lib/data/client";
import { loanLimitsRead } from "@/lib/data/limits";
import type { Reveal } from "@/lib/flow";

export function InspectionFixture({
  children,
  reveal,
  recorded = reveal.card.insuredValue,
}: {
  children: ReactNode;
  reveal: Reveal;
  recorded?: number;
}) {
  const [client] = useState(() => {
    const cache = newDataClient();
    cache.setQueryData(cardDataRead(reveal.card.address).queryKey, () => ({
      facts: [{ label: "Grade", value: "GEM MT 10", source: "Fixture" }],
      insuredValue: recorded,
    }));
    cache.setQueryData(loanLimitsRead().queryKey, {
      limits: { ...SPEC_LIMITS, maxDrawBps: 9000 },
      source: "chain",
    });
    return cache;
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
