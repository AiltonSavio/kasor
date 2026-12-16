import {
  getReclaimInstructionAsync,
  getReclaimUndrawnInstruction,
  KASOR_PROGRAM_ADDRESS,
  LOAN_DISCRIMINATOR,
} from "@kasor/sdk";
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { fromBase64, rpc } from "../src/lib/chain";
import { COLLECTION } from "../src/lib/config";
import { decodeLoanAccount } from "../src/lib/loans";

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
const loans = accounts.map((a) => decodeLoanAccount(a.pubkey, fromBase64(a.account.data[0])));
console.log(
  `${loans.length} Loan accounts on devnet; deposited: ${loans.filter((l) => l.state === "deposited").length}`,
);
const target = loans.find((l) => l.state === "deposited");
if (!target) {
  console.log("no Deposited Loan to simulate against");
  process.exit(0);
}
const player = createNoopSigner(target.player);
const blockhash = (await rpc.getLatestBlockhash().send()).value;
for (const [name, build] of [
  [
    "undrawn shape (no Config)",
    () =>
      getReclaimUndrawnInstruction({
        player,
        card: target.card,
        collection: COLLECTION,
        expectedLoanNumber: target.loanNumber,
      }),
  ],
  [
    "today's shape (Config passed)",
    () =>
      getReclaimInstructionAsync({
        player,
        card: target.card,
        collection: COLLECTION,
        expectedLoanNumber: target.loanNumber,
      }),
  ],
] as const) {
  const instruction = await build();
  const tx = compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(player, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions([instruction], m),
    ),
  );
  const sim = await rpc
    .simulateTransaction(getBase64EncodedWireTransaction(tx), {
      encoding: "base64",
      sigVerify: false,
      replaceRecentBlockhash: true,
    })
    .send();
  console.log(
    name,
    "->",
    sim.value.err
      ? JSON.stringify(sim.value.err, (_k, v) => (typeof v === "bigint" ? v.toString() : v))
      : "OK",
    "|",
    (sim.value.logs ?? []).slice(-4).join(" / "),
  );
}
