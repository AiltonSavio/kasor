// Ticket 113: swap a held token into USDC, then Repay, in ONE transaction, built by the app's own path (fitSwapRepay over
// quoteSwap and swapRepayBytes, the function the Loan screen signs) and run on a local mainnet fork,
// because card_margin is not on mainnet. The fork gets the program devnet runs, devnet's Config with mainnet USDC, a devnet Loan
// rewritten to Drawn owing 20.20 with its Core Card, and a Player holding 8 USDC and SOL. Nothing touches mainnet: the fork only
// reads from it, and the transaction is simulated with signature checks off.
//
//   1. a fork on :8899: devserve --name repay-token-fork --port 8899 --mem 700M -- surfpool start --network mainnet --no-tui \
//        --no-deploy --no-studio --port 8899 --ws-port 8900 -y
//   2. PROGRAM_SO=<card_margin .so devnet runs (solana program dump … --url devnet)> NEXT_PUBLIC_NETWORK=mainnet \
//        NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8899 pnpm exec tsx scripts/check-swap-repay-fork.ts
import fs from "node:fs";
import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  findConfigPda,
  findPoolAuthorityPda,
  findPoolTokenAddress,
  findProgramDataAddress,
  getConfigCodec,
  getLoanCodec,
  LoanState,
} from "@card-margin/sdk";
import {
  address,
  getAddressDecoder,
  getAddressEncoder,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { NETWORKS } from "../src/lib/config";
import { swapRepayBytes } from "../src/lib/exits";
import { decodeLoanAccount } from "../src/lib/loans";
import { fitSwapRepay } from "../src/lib/swapRepay";
import { quoteSwap } from "../src/lib/tokenSwap";
import { WSOL_MINT } from "../src/lib/tokenVerdict";
import { TransactionTooLarge } from "../src/lib/txs";

const FORK = "http://127.0.0.1:8899";
const DEVNET = "https://api.devnet.solana.com";
const USDC = NETWORKS.mainnet.usdcMint;
const COLLECTION = address("CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac");
const DEVNET_LOAN = "5VuPBYRfXaVvw2B65MSxpzpnYAApJ9VyHvGn3w76uGEH"; // a Deposited devnet Loan (ticket 110's list-devnet-loans.ts)
const PRINCIPAL = 20_000_000n;
const FEE = 200_000n;
const HELD = 8_000_000n;
const GAP = PRINCIPAL + FEE - HELD;
const SOL_GIVEN = 1_000_000_000n;
// INPUT=mihao pays with a Token-2022 pump token Jupiter only sells exact-in (ticket 110), 6 decimals; SOL otherwise
const MIHAO = "4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const input =
  process.env.INPUT === "mihao"
    ? { mint: MIHAO, given: 20_000_000_000n, spendable: 20_000_000_000n, estimate: 2_500_000_000n }
    : { mint: WSOL_MINT, given: 0n, spendable: SOL_GIVEN - 20_000_000n, estimate: 200_000_000n };

if (process.env.NEXT_PUBLIC_NETWORK !== "mainnet") throw new Error("run with NEXT_PUBLIC_NETWORK=mainnet");
// the app's own reads (blockhash, lookup tables) go to the fork, which reads mainnet for what it does not hold
if (process.env.NEXT_PUBLIC_RPC_URL !== FORK) throw new Error(`run with NEXT_PUBLIC_RPC_URL=${FORK}`);
const so = process.env.PROGRAM_SO;
if (!so) throw new Error("PROGRAM_SO=<the card_margin .so devnet runs> is required");

async function call<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: unknown };
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result as T;
}
type Account = { lamports: number; owner: string; data: [string, string] };
const read = async (url: string, key: string) =>
  (await call<{ value: Account | null }>(url, "getAccountInfo", [key, { encoding: "base64" }])).value;
const b64 = (text: string) => Uint8Array.from(Buffer.from(text, "base64"));
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const setAccount = (key: string, update: Record<string, unknown>) => call(FORK, "surfnet_setAccount", [key, update]);

// --- the program: its two upgradeable-loader accounts, written directly (surfnet_writeProgram runs a placeholder in 1.1.1)
const LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
const programData = await findProgramDataAddress();
const header = Buffer.alloc(45);
header.writeUInt32LE(3, 0);
await setAccount(programData, {
  lamports: 10_000_000_000,
  owner: LOADER,
  executable: false,
  data: hex(Buffer.concat([header, fs.readFileSync(so)])),
});
const pointer = Buffer.concat([Buffer.from([2, 0, 0, 0]), Buffer.from(getAddressEncoder().encode(programData))]);
await setAccount(CARD_MARGIN_PROGRAM_ADDRESS, { lamports: 1_141_440, owner: LOADER, executable: true, data: hex(pointer) });

// --- Config: devnet's, with mainnet USDC and this one Loan outstanding
const [config] = await findConfigPda();
const devConfig = await read(DEVNET, config);
if (!devConfig) throw new Error("devnet Config not found");
const cfg = getConfigCodec().decode(b64(devConfig.data[0]));
const cfgBytes = new Uint8Array(b64(devConfig.data[0]).length);
cfgBytes.set(getConfigCodec().encode({ ...cfg, usdcMint: address(USDC), paused: false, outstandingPrincipal: PRINCIPAL }));
await setAccount(config, { lamports: devConfig.lamports, owner: CARD_MARGIN_PROGRAM_ADDRESS, data: hex(cfgBytes) });

// --- the Loan, Drawn and owing 20.20, and its Core Card
const devLoan = await read(DEVNET, DEVNET_LOAN);
if (!devLoan) throw new Error("devnet Loan not found");
const loan = getLoanCodec().decode(b64(devLoan.data[0]));
const now = BigInt(Math.floor(Date.now() / 1000));
const drawn = getLoanCodec().encode({
  ...loan,
  state: LoanState.Drawn,
  principal: PRINCIPAL,
  fee: FEE,
  floor: 25_000_000n,
  windowEnd: now + 72n * 3600n,
  deadline: now + 60n * 3600n,
  drawnAt: now - 60n,
  recoveryAt: now + 48n * 3600n,
});
await setAccount(DEVNET_LOAN, {
  lamports: devLoan.lamports,
  owner: CARD_MARGIN_PROGRAM_ADDRESS,
  data: hex(new Uint8Array(drawn)),
});
const devCard = await read(DEVNET, loan.card);
if (!devCard) throw new Error("devnet Card not found");
await setAccount(loan.card, { lamports: devCard.lamports, owner: devCard.owner, data: hex(b64(devCard.data[0])) });

// --- the Pool's USDC account, and the Player's 8 USDC and 1 SOL
const player = loan.player;
const [poolAuthority] = await findPoolAuthorityPda();
const poolToken = await findPoolTokenAddress(address(USDC));
await call(FORK, "surfnet_setTokenAccount", [poolAuthority, USDC, { amount: 0 }]);
await setAccount(player, { lamports: Number(SOL_GIVEN) });
await call(FORK, "surfnet_setTokenAccount", [player, USDC, { amount: Number(HELD) }]);
if (input.given > 0n)
  await call(FORK, "surfnet_setTokenAccount", [player, input.mint, { amount: Number(input.given) }, TOKEN_2022]);
const [playerUsdc] = await findAssociatedTokenPda({ owner: player, tokenProgram: TOKEN_PROGRAM_ADDRESS, mint: address(USDC) });
console.log(`fork ready: the Player owes ${PRINCIPAL + FEE}, holds ${HELD} USDC: ${GAP} short`);

// --- the app's own path: fitSwapRepay over quoteSwap (route caps) and swapRepayBytes, the function the Loan screen signs
// (Jupiter's swap instructions, the app's Repay for this Loan, one compute budget, the tables read from the chain, the size check)
const openLoan = decodeLoanAccount(address(DEVNET_LOAN), new Uint8Array(drawn));
const tried: { maxAccounts: number; bytes?: number; tooLarge?: boolean }[] = [];
const fitted = await fitSwapRepay({
  quote: (maxAccounts) => {
    tried.push({ maxAccounts });
    return quoteSwap({
      inputMint: input.mint,
      spendable: input.spendable,
      short: GAP,
      estimate: input.estimate,
      maxAccounts,
    });
  },
  build: async (quote) => {
    try {
      const bytes = await swapRepayBytes(openLoan, player, quote);
      (tried.at(-1) as { bytes?: number }).bytes = bytes.length;
      return bytes;
    } catch (error) {
      if (error instanceof TransactionTooLarge) (tried.at(-1) as { tooLarge?: boolean }).tooLarge = true;
      throw error;
    }
  },
});
console.log(`quote ${fitted.quote.mode}: at most ${fitted.quote.spendMax} of ${input.mint.slice(0, 6)}… for at least ${fitted.quote.receiveMin} USDC units`);
console.log("route caps tried:", JSON.stringify(tried));

// --- run it on the fork
const watched = [playerUsdc, poolToken, DEVNET_LOAN, loan.card];
const sim = (
  await call<{
    value: {
      err: unknown;
      unitsConsumed?: number;
      logs?: string[];
      accounts?: ({ data: [string, string]; lamports: number } | null)[];
    };
  }>(FORK, "simulateTransaction", [
    Buffer.from(fitted.bytes).toString("base64"),
    {
      encoding: "base64",
      sigVerify: false,
      replaceRecentBlockhash: true,
      commitment: "confirmed",
      accounts: { encoding: "base64", addresses: watched },
    },
  ])
).value;
const amount = (acc: { data: [string, string] } | null | undefined) =>
  acc ? Buffer.from(acc.data[0], "base64").readBigUInt64LE(64) : undefined;
const owner = (acc: { data: [string, string] } | null | undefined) =>
  acc ? getAddressDecoder().decode(b64(acc.data[0]).subarray(1, 33)) : undefined;
const logs = sim.logs ?? [];
const checks = {
  "no error": sim.err === null,
  "the Repay ran": logs.some((l) => l.includes("Instruction: Reclaim")),
  "the Pool got 20.20": amount(sim.accounts?.[1]) === PRINCIPAL + FEE,
  "the Player keeps what the swap paid above the gap": (amount(sim.accounts?.[0]) ?? -1n) >= 0n,
  "the Loan closed": !sim.accounts?.[2] || sim.accounts[2].lamports === 0,
  "the Card is the Player's": owner(sim.accounts?.[3]) === player,
};
console.log(
  JSON.stringify(
    {
      bytes: fitted.bytes.length,
      unitsConsumed: sim.unitsConsumed,
      err: sim.err,
      playerUsdcAfter: amount(sim.accounts?.[0])?.toString(),
      checks,
      logTail: logs.slice(-6),
    },
    null,
    1,
  ),
);
const ok = Object.values(checks).every(Boolean);
console.log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
