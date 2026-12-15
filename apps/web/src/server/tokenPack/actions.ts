import { type Address, isAddress } from "@solana/kit";
import type { Network } from "@/lib/config";
import type { CreatorActions, SplitContext } from "@/lib/tokenPack/community";
import { supportsTokenSplit } from "@/lib/tokenPack/community";
import { type OpenSplitDeps, offeredQuestions, openSplit } from "../packSplit/open";
import { stockQuestion } from "../packSplit/questions";
import { pageActions, tokenPageAvailability } from "./pageActions";

type Dependencies = {
  network: Network;
  current: (
    mint: string,
  ) =>
    | { id: string; revision: number; draft: { mint: string; packs: string[]; actions?: CreatorActions } }
    | undefined;
  /** The codes of the Packs on sale. */
  onSale: () => Promise<string[]>;
  lane: () => Promise<OpenSplitDeps> | undefined;
  balance: (wallet: Address) => Promise<bigint>;
};
const denied = {
  ok: false,
  reason: "token-required",
  message: "Open a current token page offering Pack Split and choose one of its Packs.",
} as const;

export async function tokenSplit(body: Record<string, unknown>, deps: Dependencies) {
  const context = body.context as SplitContext | undefined;
  const { machine, player, question, answer } = body;
  const preview = body.preview === true;
  if (
    !context ||
    !supportsTokenSplit(deps.network) ||
    context.network !== deps.network ||
    typeof context.mint !== "string" ||
    !isAddress(context.mint) ||
    (context.source !== "button" && context.source !== "page") ||
    typeof machine !== "string" ||
    Object.keys(context).length !== 5 ||
    Object.keys(body).some(
      (k) =>
        !(
          preview
            ? ["context", "machine", "player", "preview"]
            : ["context", "machine", "player", "question", "answer"]
        ).includes(k),
    ) ||
    ((!preview || player !== undefined) && (typeof player !== "string" || !isAddress(player)))
  )
    return denied;
  const current = () => {
    const page = deps.current(context.mint);
    return (
      page &&
      page.id === context.page &&
      page.revision === context.revision &&
      page.draft.mint === context.mint &&
      page.draft.packs.includes(machine) &&
      pageActions(page.draft.actions, tokenPageAvailability(deps.network)).split
    );
  };
  if (!current()) return denied;
  const lane = await deps.lane();
  if (!lane || player === lane.server.address || !(await deps.onSale()).includes(machine)) return denied;
  const balance = typeof player === "string" ? await deps.balance(player as Address) : undefined;
  if (preview) {
    const questions = await offeredQuestions(machine, lane);
    if (
      !current() ||
      !questions.some((q) => q.answers.some((a) => balance === undefined || BigInt(a.price) <= balance))
    )
      return denied;
    return { ok: true as const, questions };
  }
  const asked = typeof question === "string" ? stockQuestion(question) : undefined;
  if (!asked || typeof answer !== "number" || balance === undefined) return denied;
  return openSplit({ player: player as Address, machine, question: asked.id, answer }, lane, {
    context,
    balance,
    current: () => !!current(),
  });
}
