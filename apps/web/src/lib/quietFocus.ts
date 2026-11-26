/**
 * Where focus goes when a dialog or an overlay opens: onto the dialog itself, never onto its first button. A modal must move
 * focus into itself, but a button focused by script shows its focus ring in browsers that count the last key press (or none)
 * as keyboard use, so Next, Got it or Repay would open ringed after a tap. The container takes the focus with no ring; a
 * keyboard reaches the buttons with Tab, where :focus-visible draws theirs. The one way every dialog of the app opens.
 */
export function focusQuietly(el: HTMLElement): void {
  if (!el.hasAttribute("tabindex")) el.tabIndex = -1;
  el.focus({ preventScroll: true });
}

/** Opens a `<dialog>` as a modal and gives it the focus quietly. */
export function showQuietly(dialog: HTMLDialogElement): void {
  if (!dialog.open) dialog.showModal();
  focusQuietly(dialog);
}
