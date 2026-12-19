import type { ToastKind } from "../../src/lib/toasts";

/** The toasts on screen, newest first, as a Player reads them: the kind, the words and the action's label. */
export function toastsShown(): { kind: ToastKind; text: string; action?: string }[] {
  return [...document.querySelectorAll<HTMLElement>(".toast:not(.leaving)")].map((toast) => {
    const words = toast.querySelector(".toast-words p")?.cloneNode(true) as HTMLElement | undefined;
    words?.querySelector(".visually-hidden")?.remove();
    const action = toast.querySelector(".toast-action")?.textContent;
    return {
      kind: (["error", "warning"] as const).find((k) => toast.classList.contains(k)) ?? "plain",
      text: words?.textContent ?? "",
      ...(action ? { action } : {}),
    };
  });
}

export const errorsShown = () =>
  toastsShown()
    .filter((t) => t.kind === "error")
    .map((t) => t.text);

/** Everything a Player can read: the page under `host`, then the toasts that are not on their way out. */
export const readFrom = (host: Element) =>
  `${host.textContent ?? ""} ${toastsShown()
    .map((t) => t.text)
    .join(" ")}`;
