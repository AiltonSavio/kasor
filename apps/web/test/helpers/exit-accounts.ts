import {
  type ExitChain,
  findConfigPda,
  findLoanPda,
  findPnftMetadataAddress,
  getConfigEncoder,
  getLoanEncoder,
  KASOR_PROGRAM_ADDRESS,
  LoanState,
  type LookupTables,
  MPL_CORE_PROGRAM_ADDRESS,
  STANDARD_COMPRESSED,
  STANDARD_CORE,
  STANDARD_LEGACY,
  STANDARD_PNFT,
  TOKEN_METADATA_PROGRAM_ADDRESS,
} from "@kasor/sdk";
import { type Address, address, getAddressEncoder } from "@solana/kit";
import { COLLECTION, USDC_MINT } from "../../src/lib/config";
import type { OpenLoan } from "../../src/lib/loans";

export const EXIT_POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
export const EXIT_CC_PROGRAM = address("CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF");
export const EXIT_RENT_DESTINATION = address("8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR");
export const EXIT_TREASURY = address("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z");
const SYSTEM = address("11111111111111111111111111111111");
const STANDARD = {
  core: STANDARD_CORE,
  pnft: STANDARD_PNFT,
  legacy: STANDARD_LEGACY,
  compressed: STANDARD_COMPRESSED,
  unsupported: 9,
} as const;

/** What is on chain for one Loan: the Loan as the program stores it, and the accounts an Exit of it reads. */
export type ExitWorld = {
  loan: OpenLoan;
  /** The Card's Metadata, for a pNFT or a Legacy NFT; `null` for a Card that has none. */
  metadata?: Uint8Array | null;
  /** The policy account's data; `null` for a policy that cannot be read. Defaults to one naming `EXIT_RENT_DESTINATION`. */
  policy?: Uint8Array | null;
};

type Account = { owner: Address; data: Uint8Array };

export function policyData(): Uint8Array {
  const data = new Uint8Array(1_932);
  data.set(getAddressEncoder().encode(EXIT_RENT_DESTINATION), 1_676);
  return data;
}

export async function exitAccount(asked: string, world: ExitWorld): Promise<Account | null> {
  const { loan } = world;
  const [loanAddress] = await findLoanPda({ card: loan.card });
  const [configAddress] = await findConfigPda();
  if (asked === loanAddress) {
    return {
      owner: KASOR_PROGRAM_ADDRESS,
      data: new Uint8Array(
        getLoanEncoder().encode({
          version: 3,
          bump: 255,
          custodyBump: 255,
          state: loan.state === "drawn" ? LoanState.Drawn : LoanState.Deposited,
          standard: STANDARD[loan.standard],
          loanNumber: loan.loanNumber,
          pool: SYSTEM,
          player: loan.player,
          card: loan.card,
          principal: loan.principal,
          fee: loan.fee,
          floor: loan.floor,
          windowEnd: loan.windowEnd,
          deadline: loan.deadline,
          depositedAt: loan.depositedAt,
          drawnAt: loan.drawnAt,
          recoveryAt: loan.recoveryAt,
        }),
      ),
    };
  }
  if (asked === configAddress) {
    return {
      owner: KASOR_PROGRAM_ADDRESS,
      data: new Uint8Array(
        getConfigEncoder().encode({
          version: 2,
          bump: 255,
          poolBump: 255,
          paused: false,
          admin: EXIT_TREASURY,
          attestor: EXIT_TREASURY,
          usdcMint: USDC_MINT,
          ccProgram: EXIT_CC_PROGRAM,
          ccPolicy: EXIT_POLICY,
          limits: {
            maxDrawBps: 7_500,
            feeBps: 100,
            minDraw: 10_000_000n,
            maxLoan: 200_000_000n,
            maxOutstanding: 1_000_000_000n,
            windowBufferSecs: 14_400n,
            minTimeLeftSecs: 7_200n,
            maxWindowSecs: 2_678_400n,
            longestLoanSecs: 900n,
          },
          outstandingPrincipal: 0n,
          funded: 100_000_000n,
          nextLoanNumber: loan.loanNumber + 1n,
          treasury: EXIT_TREASURY,
          forfeitedUnpaid: 0n,
        }),
      ),
    };
  }
  if (asked === EXIT_POLICY) {
    const data = world.policy === undefined ? policyData() : world.policy;
    return data ? { owner: EXIT_CC_PROGRAM, data } : null;
  }
  if (loan.standard === "core" && asked === loan.card) {
    const data = new Uint8Array(120);
    data[0] = 1;
    data.set(getAddressEncoder().encode(loan.card), 1);
    data[33] = 2;
    data.set(getAddressEncoder().encode(COLLECTION), 34);
    return { owner: MPL_CORE_PROGRAM_ADDRESS, data };
  }
  if (loan.standard !== "core" && asked === (await findPnftMetadataAddress(loan.card))) {
    return world.metadata ? { owner: TOKEN_METADATA_PROGRAM_ADDRESS, data: world.metadata } : null;
  }
  return null;
}

/** The same account as an RPC's `getAccountInfo` answers it. */
export async function rpcAccount(asked: string, world: ExitWorld) {
  const account = await exitAccount(asked, world);
  return account
    ? { owner: account.owner, data: [Buffer.from(account.data).toString("base64"), "base64"] as const }
    : null;
}

export function memoryExitChain(world: ExitWorld, tables: LookupTables | null = null): ExitChain {
  return {
    getAccount: (asked) => exitAccount(asked, world),
    getLatestBlockhash: async () => ({
      blockhash: "4NCYB3kRT8sCNodPNuCZo8VUh4xqpxM4iPDvpnZhYfPw" as never,
      lastValidBlockHeight: 1n,
    }),
    simulateTransaction: async () => ({ ok: true }),
    lookupTableFor: async () => tables,
  };
}
