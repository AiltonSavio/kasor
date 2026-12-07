import { answerParts } from "@/lib/packSplit/view";

/** A seat's name, with what it covers ("under 300 copies or no count") in a smaller line under it. */
export function AnswerLabel({ label, className }: { label: string; className: string }) {
  const { name, detail } = answerParts(label);
  return (
    <span className={className}>
      {name}
      {detail ? <span className="answer-detail">{detail}</span> : null}
    </span>
  );
}
