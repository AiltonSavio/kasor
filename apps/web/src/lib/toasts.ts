export type ToastKind = "plain" | "warning" | "error";
export type ToastAction = { label: string; run: () => void };
/** `held`: a component holds these words, so they stay until it lets go or the person dismisses them. */
export type ToastAsk = { kind: ToastKind; text: string; action?: ToastAction; held?: boolean };

/** `left` is the time it still has; `since` is when that time began to run, absent while paused. */
export type Toast = ToastAsk & { id: number; leaving: boolean; left?: number; since?: number };

/** What a kind is: how long it stays, which leaves first when the screen is full, and how it is announced. */
export const KINDS: Record<
  ToastKind,
  { staysMs: number | undefined; rank: number; role: "alert" | "status"; said: string | undefined }
> = {
  plain: { staysMs: 3000, rank: 0, role: "status", said: undefined },
  warning: { staysMs: 8000, rank: 1, role: "status", said: "Warning:" },
  error: { staysMs: undefined, rank: 2, role: "alert", said: "Error:" },
};
export const TOAST_EXIT_MS = 150;
export const MAX_TOASTS = 3;
export const SWIPE_DISMISS_PX = 40;

export const roleOf = (kind: ToastKind) => KINDS[kind].role;

export const dueAt = (toast: Toast): number | undefined =>
  toast.left === undefined || toast.since === undefined ? undefined : toast.since + toast.left;

export const shownAs = (list: Toast[], ask: ToastAsk): Toast | undefined =>
  list.find((t) => !t.leaving && t.kind === ask.kind && t.text === ask.text);

/** The toast `ask` is shown as: the one already saying it, or the new one, or none when it lost its place. */
export function pushToast(list: Toast[], ask: ToastAsk & { id: number }, now: number): Toast[] {
  const saying = shownAs(list, ask);
  const held = ask.held || saying?.held;
  const left = held ? undefined : KINDS[ask.kind].staysMs;
  if (saying) {
    const paused = saying.left !== undefined && saying.since === undefined;
    const again = { ...saying, action: ask.action, held, left, since: paused ? undefined : now };
    return list.map((t) => (t === saying ? again : t));
  }
  const next = [...list, { ...ask, held, left, since: now, leaving: false }];
  const shown = next.filter((t) => !t.leaving);
  if (shown.length <= MAX_TOASTS) return next;
  const lowest = Math.min(...shown.map((t) => KINDS[t.kind].rank));
  const pushedOut = shown.find((t) => KINDS[t.kind].rank === lowest);
  return next.filter((t) => t !== pushedOut);
}

const change = (list: Toast[], id: number, to: (toast: Toast) => Toast): Toast[] =>
  list.map((t) => (t.id === id ? to(t) : t));

export const pauseToast = (list: Toast[], id: number, now: number): Toast[] =>
  change(list, id, (t) => {
    const due = dueAt(t);
    return due === undefined ? t : { ...t, left: Math.max(0, due - now), since: undefined };
  });

export const resumeToast = (list: Toast[], id: number, now: number): Toast[] =>
  change(list, id, (t) => (t.left === undefined || t.since !== undefined ? t : { ...t, since: now }));

export const leaveToast = (list: Toast[], id: number): Toast[] =>
  change(list, id, (t) => ({ ...t, leaving: true }));

export const removeToast = (list: Toast[], id: number): Toast[] => list.filter((t) => t.id !== id);
