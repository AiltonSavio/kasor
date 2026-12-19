import type { Unpayable } from "@/lib/tokenPack/community";
import { unpayableWords } from "@/lib/tokenPack/unpayable";
import { Info } from "../Info";
import { KindMark } from "../KindMark";
import "./unpayable-badge.css";

/** The owner's badge while their published token cannot pay for its cheapest Pack; its info says since when and why. */
export function UnpayableBadge({ token, unpayable }: { token: string; unpayable: Unpayable }) {
  return (
    <p className="unpayable-badge">
      <KindMark kind="warning" size={14} />
      <span>Can't pay with {token}</span>
      <Info label={`why holders can't pay with ${token}`}>{unpayableWords(token, unpayable)}</Info>
    </p>
  );
}
