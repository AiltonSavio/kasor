import type { SplitInvite } from "@/lib/packSplit/invite";
import { answerParts, FILL_MINUTES } from "@/lib/packSplit/view";

const INK = "#0b0d10";
const PALE = "#e6c98a";
const STEEL = "#9aa5b1";

/** The image a shared split link previews with (1200 x 630), drawn by `next/og`: every box with children is a flex box. */
export function InviteImage({ invite }: { invite: SplitInvite }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        padding: "56px 72px",
        background: INK,
        color: "#fff",
        fontSize: 32,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 18, color: PALE, fontSize: 34 }}>
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: 26,
            background: PALE,
            color: INK,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 32,
            fontWeight: 700,
          }}
        >
          K
        </div>
        Kasor · Pack Split
      </div>
      <div style={{ display: "flex", marginTop: 40, color: STEEL, fontSize: 32 }}>
        {invite.pack ?? "Split a pack with friends"}
      </div>
      <div style={{ display: "flex", marginTop: 8, fontSize: 68, fontWeight: 700 }}>
        {invite.question ?? "The true answer gets the Card"}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 18, marginTop: 40 }}>
        {invite.seats.map((s) => (
          <div
            key={s.label}
            style={{
              display: "flex",
              justifyContent: "space-between",
              width: 510,
              padding: "18px 26px",
              borderRadius: 16,
              border: `2px solid ${s.free ? PALE : "#2a313a"}`,
              color: s.free ? "#fff" : STEEL,
            }}
          >
            <span>{answerParts(s.label).name}</span>
            <span style={{ color: s.free ? PALE : STEEL }}>{s.free ? s.price : "Taken"}</span>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", marginTop: "auto", color: STEEL, fontSize: 28 }}>
        {`Take a seat · the true answer gets the Card · ${FILL_MINUTES} min to fill or refunded`}
      </div>
    </div>
  );
}
