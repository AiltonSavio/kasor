/**
 * The name Mobile Wallet Adapter registers under (`mobile.ts`). Its prompts are drawn on the page, outside any open dialog,
 * so the connect sheet steps aside for it.
 */
export const MOBILE_WALLET_NAME = "Mobile Wallet Adapter";

/** Whether one of Mobile Wallet Adapter's prompts is on the page: it shows each by attaching it to the body. */
const phoneWalletPromptShown = () =>
  [...document.body.children].some((el) => el.localName.startsWith("mobile-wallet-adapter-"));

/** Resolves once none of Mobile Wallet Adapter's prompts is on the page (some stay up after its call has failed). */
export function phoneWalletPromptsClosed(): Promise<void> {
  return new Promise((resolve) => {
    if (!phoneWalletPromptShown()) return resolve();
    const watch = new MutationObserver(() => {
      if (phoneWalletPromptShown()) return;
      watch.disconnect();
      resolve();
    });
    watch.observe(document.body, { childList: true });
  });
}
