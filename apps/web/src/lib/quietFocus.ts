export function focusQuietly(el: HTMLElement): void {
  if (!el.hasAttribute("tabindex")) el.tabIndex = -1;
  el.focus({ preventScroll: true });
}

export function showQuietly(dialog: HTMLDialogElement): void {
  if (!dialog.open) dialog.showModal();
  focusQuietly(dialog);
}
