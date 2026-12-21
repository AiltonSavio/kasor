import { getBase58Decoder } from "@solana/kit";
import { notFound } from "next/navigation";
import { NETWORK } from "@/lib/config";
import { board, type GameEvidence } from "@/lib/games/board";
import { FixtureStandings } from "./FixtureStandings";

const now = Date.parse("2026-12-23T12:00:00Z");
const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const wif = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const pengu = "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv";
const popcat = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";
const other = "MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5";
const logos: Record<string, string> = {
  [bonk]: "bonk",
  [wif]: "wif",
  [pengu]: "pengu",
  [popcat]: "popcat",
  [other]: "cat",
};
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
        symbol: mint === other ? "BONK" : logos[mint].toUpperCase(),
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
        : [
            game("first", [bonk, wif]),
            game("reverse", [wif, bonk]),
            game("third", [pengu, pengu]),
            game("collision", [other, popcat]),
            game("extra", [bonk, wif]),
            game("extra-reverse", [wif, bonk]),
          ];
    if (state === "pending") games.push(sample);
    const { week } = board(games, "devnet", now, "fixtures");
    return <FixtureStandings week={{ ...week, now }} logos={logos} />;
  }
  if (state === "zero") sample.pulls[1].state = "compensated";
  else if (state === "battle") sample.kind = "battle";
  else if (state === "split") {
    sample.kind = "split";
    sample.pulls.pop();
  } else if (!["same", "pair", "waiting"].includes(state)) notFound();
  const games = state === "same" ? [game("earlier", [bonk, bonk]), sample] : [sample];
  const result = board(games, "devnet", now, "fixtures");
  const delta = result.delta(sample.id, sample.kind);
  if (!delta) notFound();
  return (
    <main className="page board-result-example">
      {state === "battle" && <p>Pack Battle example · Both Cards went to WIF’s Player.</p>}
      {state === "split" && <p>Pack Split example · BONK’s Player won the Card.</p>}
      <FixtureStandings
        logos={logos}
        week={{ ...result.week, now }}
        delta={{
          ...delta,
          rows: delta.rows.toSorted(
            (a, b) =>
              sample.pulls.findIndex((p) => p.mint === a.mint) -
              sample.pulls.findIndex((p) => p.mint === b.mint),
          ),
        }}
      />
    </main>
  );
}
