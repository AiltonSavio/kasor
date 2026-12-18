"use client";

import { PAYMENT_TITLE, type PackPayment, paymentLine } from "@/lib/packPayment";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { InPlace } from "./InPlace";

/** The pack's payment, taken before the rip screen opens, so the rip screen opens with a pack that can be ripped at once. */
export function PackPaymentModal({
  payment,
  walletName,
  onClose,
}: {
  payment: PackPayment | undefined;
  walletName: string;
  onClose: () => void;
}) {
  const failed = payment?.failed;
  return (
    <Dialog open={payment !== undefined} title={PAYMENT_TITLE} onClose={failed ? onClose : () => {}}>
      {payment ? (
        failed ? (
          <div className="pack-payment">
            <InPlace because="screen">{failed}</InPlace>
            <Button onClick={onClose}>Back</Button>
          </div>
        ) : (
          <div className="pack-payment">
            <p className="muted" role="status" aria-live="polite">
              {payment.problem ?? paymentLine(payment.stage, walletName)}
            </p>
          </div>
        )
      ) : null}
    </Dialog>
  );
}
