import type { DrawBinding } from "@kasor/sdk";
import { limitReason } from "@/lib/borrow";
import { Info } from "./Info";

export function LimitInfo({ binding }: { binding: DrawBinding }) {
  const reason = limitReason(binding);
  if (!reason) return null;
  return <Info label="why this is the most">{reason}</Info>;
}
