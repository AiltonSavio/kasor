import { getBase58Decoder } from "@solana/kit";
import { notFound } from "next/navigation";
import { BoardResult, Standings } from "@/components/tokens/Board";
import { NETWORK } from "@/lib/config";
import { board, type GameEvidence } from "@/lib/games/board";

const now = Date.parse("2026-12-23T12:00:00Z");
const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const wif = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const other = "So11111111111111111111111111111111111111112";
function game(id: string, mints: string[]): GameEvidence {
  return {
    id,
    kind: "mystery",
    fixture: true,
    invalidated: false,
    unwound: false,
    network: "devnet",
    handoverMs: now,
    pulls: mints.map((mint, index) => {
      const cents = index ? 4600 : 1800;
      return {
        index,
        mint,
        symbol: mint === wif ? "WIF" : "BONK",
        state: "verified",
        order: id + index,
        card: getBase58Decoder().decode(new TextEncoder().encode((id + index).padEnd(32, "."))),
        insuredCents: cents,
        checkedCents: cents,
      };
    }),
  };
}
export default async function Page({ params }: { params: Promise<{ state: string }> }) {
  if (process.env.NODE_ENV === "production" || NETWORK !== "devnet") notFound();
  const { state } = await params;
  const sample = game("room", [bonk, state === "same" ? bonk : wif]);
  if (state === "pending" || state === "waiting") sample.pulls[0].checkedCents = null;
  if (state === "empty" || state === "tie" || state === "pending") {
    const games =
      state === "empty"
        ? []
        : state === "pending"
          ? [sample]
          : [
              sample,
              game("reverse", [wif, bonk]),
              game("collision", [other, other]),
              game("extra", [bonk, wif]),
              game("extra-reverse", [wif, bonk]),
            ];
    const { week } = board(games, "devnet", now, "fixtures");
    return <Standings fixture={{ ...week, now }} />;
  }
  if (state === "zero") sample.pulls[1].state = "compensated";
  else if (state === "battle") sample.kind = "battle";
  else if (state === "split") {
    sample.kind = "split";
    sample.pulls.pop();
  } else if (!["same", "pair", "waiting"].includes(state)) notFound();
  const delta = board([sample], "devnet", now, "fixtures").delta(sample.id, sample.kind);
  if (!delta) notFound();
  return (
    <main className="page">
      {state === "battle" && <p>Pack Battle example · Both Cards went to WIF’s Player.</p>}
      {state === "split" && <p>Pack Split example · BONK’s Player won the Card.</p>}
      <BoardResult now={now} delta={delta} />
    </main>
  );
}
