export type Toast = { id: number; text: string; leaving: boolean };

export const TOAST_MS = 3000;
export const TOAST_EXIT_MS = 150;
export const MAX_TOASTS = 3;

/** A new toast joins the stack; only the newest few stay. */
export function pushToast(list: Toast[], id: number, text: string): Toast[] {
  return [...list.filter((t) => !t.leaving), { id, text, leaving: false }].slice(-MAX_TOASTS);
}

/** A toast starts to leave; it is removed once its exit has played. */
export const leaveToast = (list: Toast[], id: number): Toast[] =>
  list.map((t) => (t.id === id ? { ...t, leaving: true } : t));

export const removeToast = (list: Toast[], id: number): Toast[] => list.filter((t) => t.id !== id);

/** A drag down past this many pixels dismisses a toast. */
export const SWIPE_DISMISS_PX = 40;
