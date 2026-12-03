export type WaitStep = "secure" | "borrow" | "place";
export const WAIT_STEPS: readonly WaitStep[] = ["secure", "borrow", "place"];

export type WaitProgress = { step: WaitStep; approving: boolean; freshPriceAt?: number };

export type FailedWords = { line?: string; hint: string };

export type DotState = "done" | "now" | "todo" | "failed";

export async function handOverToCard(steps: {
  navigate: () => void;
  reload: () => Promise<void>;
  closeWait: () => void;
}): Promise<void> {
  steps.navigate();
  await steps.reload().catch(() => undefined);
  steps.closeWait();
}

export function handOverToLoan(steps: {
  navigate: () => void;
  showLoan: () => void;
  closeWait: () => void;
}): Promise<void> {
  return handOverToCard({ ...steps, reload: async () => steps.showLoan() });
}
