import type { ReactNode } from "react";
import { noticeKind } from "@/lib/checkoutRun/noticeKind";
import { InPlace } from "../InPlace";
import { ToastOf } from "../Toasts";

/**
 * What the checkout has to say: a warning or an error as a toast, a note on where it is as a line in the page.
 * Words with a token amount drawn in them are the terms of the choice under them, so they stay with it.
 */
export function CheckoutNotice({ notice }: { notice: ReactNode }) {
  const words = typeof notice === "string" ? notice : undefined;
  const kind = words ? noticeKind(words) : undefined;
  return (
    <>
      <ToastOf words={kind && words} kind={kind} />
      {words && !kind ? (
        <p className="checkout-said" role="status">
          {words}
        </p>
      ) : null}
      {notice && !words ? (
        <InPlace because="screen" kind="warning">
          {notice}
        </InPlace>
      ) : null}
    </>
  );
}
