// Times what happens between a press of Repay and the wallet's prompt for a Core Reclaim: the Exit's build, read only.
//   [NEXT_PUBLIC_RPC_URL=<RPC or the app's /api/rpc>] [SAMPLES=8] [PAUSE_MS=1500] [CARD=<a Card with an open Core Loan>]
//   pnpm exec tsx scripts/time-exit-build.ts
// Without CARD it builds against an open Core Loan it finds, a drawn one (a Repay) when there is one. Nothing is signed or sent.
import { buildExit, KASOR_PROGRAM_ADDRESS, LOAN_DISCRIMINATOR } from "@kasor/sdk";
import { type Address, address, getBase58Decoder } from "@solana/kit";
import { fromBase64, rpc } from "../src/lib/chain";
import { RPC_URL } from "../src/lib/config";
import { browserExitChain, buildPlayerExit, warmExit } from "../src/lib/exitChain";
import { decodeLoanAccount, fetchLoanForCard, type OpenLoan } from "../src/lib/loans";

const SAMPLES = Number(process.env.SAMPLES ?? 8);
const PAUSE_MS = Number(process.env.PAUSE_MS ?? 1500);

async function firstCoreLoan(): Promise<OpenLoan> {
  if (process.env.CARD) {
    const loan = await fetchLoanForCard(address(process.env.CARD));
    if (!loan) throw new Error(`Card ${process.env.CARD} has no Loan`);
    return loan;
  }
  const accounts = await rpc
    .getProgramAccounts(KASOR_PROGRAM_ADDRESS, {
      encoding: "base64",
      filters: [
        {
          memcmp: {
            offset: 0n,
            bytes: getBase58Decoder().decode(LOAN_DISCRIMINATOR) as never,
            encoding: "base58",
          },
        },
      ],
    })
    .send();
  const loan = accounts
    .map(({ pubkey, account }) => decodeLoanAccount(pubkey as Address, fromBase64(account.data[0])))
    .filter((l) => l.standard === "core")
    .sort((a, b) => Number(b.state === "drawn") - Number(a.state === "drawn"))[0];
  if (!loan) throw new Error("no open Core Loan on this network: pass CARD=<a Card with one>");
  return loan;
}

const pause = () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
async function timed(run: () => Promise<unknown>): Promise<number> {
  const start = performance.now();
  await run();
  return performance.now() - start;
}

const loan = await firstCoreLoan();
const exit = { kind: "reclaim", card: loan.card, loanNumber: loan.loanNumber, by: loan.player } as const;
const builds = async (build: () => Promise<{ ok: boolean }>) => {
  if (!(await build()).ok) throw new Error(`Card ${loan.card}: the Exit was refused`);
};
console.log(`RPC ${RPC_URL}, Card ${loan.card} (${loan.state}), ${SAMPLES} samples, ${PAUSE_MS} ms apart`);

const cases: Record<string, () => Promise<number>> = {
  "blockhash only (before ticket 135)": () => timed(() => rpc.getLatestBlockhash({ commitment: "confirmed" }).send()),
  "cold build (nothing kept)": () => timed(() => builds(() => buildExit(browserExitChain, exit))),
  "warm build (after the Loan screen's warm-up)": async () => {
    await warmExit(loan.card, "core");
    await pause();
    return timed(() => builds(() => buildPlayerExit(exit)));
  },
};

const times: Record<string, number[]> = Object.fromEntries(Object.keys(cases).map((name) => [name, []]));
for (let i = 0; i < SAMPLES; i++) {
  for (const [name, time] of Object.entries(cases)) {
    await pause();
    times[name].push(await time());
  }
}
for (const [name, xs] of Object.entries(times))
  console.log(`${name}: median ${median(xs).toFixed(0)} ms (${xs.map((x) => x.toFixed(0)).join(", ")})`);
