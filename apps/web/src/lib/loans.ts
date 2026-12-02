import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  findLoanPda,
  getLoanDecoder,
  LOAN_DISCRIMINATOR,
  LoanState,
  STANDARD_LEGACY,
  STANDARD_PNFT,
} from "@card-margin/sdk";
import { type Address, address, getBase58Decoder } from "@solana/kit";
import { fromBase64, rpc } from "./chain";

/** What a Card the program can hold is: a Core asset, a programmable NFT, or a legacy Token Metadata NFT. */
export type CardStandard = "core" | "pnft" | "legacy";

export type OpenLoan = {
  address: Address;
  state: "deposited" | "drawn";
  /** What the Card is: the Loan's own byte, 0 for a Core asset, 1 for a programmable NFT and 2 for a legacy NFT. */
  standard: CardStandard | "unsupported";
  card: Address;
  player: Address;
  loanNumber: bigint;
  principal: bigint;
  fee: bigint;
  floor: bigint;
  windowEnd: bigint;
  deadline: bigint;
  depositedAt: bigint;
  drawnAt: bigint;
  /** From here anyone may settle at any price that covers principal plus fee: the window end minus one hour. */
  recoveryAt: bigint;
};

/** Where the Player's address sits in a Loan account: 8 discriminator, 5 single bytes, 8 loan number, 32 pool. */
export const PLAYER_OFFSET = 53n;

const STANDARD_OF: Record<number, CardStandard> = {
  0: "core",
  [STANDARD_PNFT]: "pnft",
  [STANDARD_LEGACY]: "legacy",
};

export function decodeLoanAccount(loanAddress: Address, data: Uint8Array): OpenLoan {
  const loan = getLoanDecoder().decode(data);
  return {
    address: loanAddress,
    state: loan.state === LoanState.Drawn ? "drawn" : "deposited",
    standard: STANDARD_OF[loan.standard] ?? "unsupported",
    card: loan.card,
    player: loan.player,
    loanNumber: loan.loanNumber,
    principal: loan.principal,
    fee: loan.fee,
    floor: loan.floor,
    windowEnd: loan.windowEnd,
    deadline: loan.deadline,
    depositedAt: loan.depositedAt,
    drawnAt: loan.drawnAt,
    recoveryAt: loan.recoveryAt,
  };
}

const base58 = getBase58Decoder();

/** Every Loan the program holds for this Player, read from the chain so a reload always finds them. */
export async function fetchPlayerLoans(player: Address): Promise<OpenLoan[]> {
  const accounts = await rpc
    .getProgramAccounts(CARD_MARGIN_PROGRAM_ADDRESS, {
      commitment: "confirmed",
      encoding: "base64",
      filters: [
        { memcmp: { offset: 0n, bytes: base58.decode(LOAN_DISCRIMINATOR) as never, encoding: "base58" } },
        { memcmp: { offset: PLAYER_OFFSET, bytes: player as never, encoding: "base58" } },
      ],
    })
    .send();
  return accounts.map(({ pubkey, account }) =>
    decodeLoanAccount(address(pubkey), fromBase64(account.data[0])),
  );
}

/** The Loan for one Card, if it exists. */
export async function fetchLoanForCard(card: Address): Promise<OpenLoan | undefined> {
  const [loanAddress] = await findLoanPda({ card });
  const { value } = await rpc
    .getAccountInfo(loanAddress, { commitment: "confirmed", encoding: "base64" })
    .send();
  return value ? decodeLoanAccount(loanAddress, fromBase64(value.data[0])) : undefined;
}

export type LoanAction = "continue-or-return" | "view";

/**
 * What the app offers for a Loan found on chain. A Deposited Loan means the Player stopped after the first approval
 * (or reloaded): offer to continue to the Draw or to take the Card back. A Drawn Loan opens its Loan screen.
 */
export function loanAction(loan: Pick<OpenLoan, "state">): LoanAction {
  return loan.state === "deposited" ? "continue-or-return" : "view";
}
