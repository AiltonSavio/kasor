import type { ReactNode } from "react";
import { roleOf, type ToastKind } from "@/lib/toasts";
import { KindMark } from "./KindMark";

/**
 * A problem that is a state of the screen and stays in the page, in the one look they share. Everything else
 * that goes wrong is a toast (`useToast`, `ToastOf`). `because` names which of the four it is: the words
 * beside a field about that field, a screen or sheet whose whole content is the problem and its way out,
 * why a button cannot be pressed, or a standing fact about the thing shown (a token that cannot pay now).
 */
export function InPlace({
  because,
  kind = "error",
  children,
}: {
  because: "field" | "screen" | "disabled" | "state";
  kind?: ToastKind;
  children: ReactNode;
}) {
  return (
    <p className="in-place" role={roleOf(kind)} data-kind={kind} data-because={because}>
      <KindMark kind={kind} size={18} />
      <span>{children}</span>
    </p>
  );
}
