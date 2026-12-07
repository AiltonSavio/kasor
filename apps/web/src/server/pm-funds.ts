import { address, isSignerRole, isWritableRole } from "@solana/kit";
import {
  type Connection,
  type Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  sendAndConfirmTransaction,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import networks from "../lib/pm/networks.json";
import { faucetAirdrop } from "./drip-chain";

/** One market per template a day; each is seeded with `seed` USDC and keeps about this much SOL as rent. */
const MARKETS_PER_DAY = 2;
const RENT_SOL_PER_MARKET = 0.035;
const USDC_FLOOR_DAYS = 3;
const USDC_FILL_DAYS = 10;
const SOL_FLOOR_DAYS = 7;

export type Balances = { usdc: number; sol: number };

export type Funds = {
  read(): Promise<Balances>;
  /** Devnet only: absent wherever the creator's currency cannot be minted for free. */
  mintUsdc?(amount: number): Promise<string>;
};

// The epsilon keeps 0.49 / 0.07 from flooring to 6.
const daysOf = (held: number, perDay: number) => Math.floor(held / perDay + 1e-9);
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
const lasts = (n: number) => (n < 1 ? "under one day" : `about ${days(n)}`);

/**
 * Before the day's markets open: tops the creator's devnet USDC up from the faucet and logs `LOW FUNDS:` for whatever
 * is still short. SOL cannot be minted (devnet's RPC airdrop is closed), so low SOL is only logged. A failed top-up is
 * logged, not thrown, so the markets still try to open.
 */
export async function keepFunded(
  opts: Funds & { creator: string; seed: number; log: (line: string) => void },
): Promise<Balances> {
  const { creator, log } = opts;
  const usdcPerDay = opts.seed * MARKETS_PER_DAY;
  const solPerDay = RENT_SOL_PER_MARKET * MARKETS_PER_DAY;
  let held = await opts.read();
  log(
    `FUNDS ${creator} holds ${held.usdc.toFixed(2)} USDC (${days(daysOf(held.usdc, usdcPerDay))}) and ${held.sol.toFixed(3)} SOL (${days(daysOf(held.sol, solPerDay))}).`,
  );

  if (daysOf(held.usdc, usdcPerDay) < USDC_FLOOR_DAYS) {
    let usdcProblem = "";
    const amount = Math.ceil(usdcPerDay * USDC_FILL_DAYS - held.usdc);
    if (opts.mintUsdc)
      try {
        log(`FUNDS minted ${amount} USDC from the faucet: ${await opts.mintUsdc(amount)}`);
        held = await opts.read();
      } catch (e) {
        usdcProblem = `, and the faucet failed (${(e as Error).message})`;
      }
    if (daysOf(held.usdc, usdcPerDay) < USDC_FLOOR_DAYS)
      log(
        `LOW FUNDS: ${creator} holds ${held.usdc.toFixed(2)} USDC, ${lasts(daysOf(held.usdc, usdcPerDay))} of markets${usdcProblem}. Send USDC to ${creator}.`,
      );
  }

  if (daysOf(held.sol, solPerDay) < SOL_FLOOR_DAYS)
    log(
      `LOW FUNDS: ${creator} holds ${held.sol.toFixed(3)} SOL, ${lasts(daysOf(held.sol, solPerDay))} of markets. Send SOL to ${creator}.`,
    );
  return held;
}

/** The creator's balances, and its faucet where one exists: devnet, in the devnet USDC the faucet mints. */
export function creatorFunds(op: {
  network: string;
  mint: PublicKey;
  key: Keypair;
  conn: Connection;
}): Funds {
  const owner = op.key.publicKey;
  const read = async () => {
    const [lamports, tokens] = await Promise.all([
      op.conn.getBalance(owner, "confirmed"),
      op.conn.getParsedTokenAccountsByOwner(owner, { mint: op.mint }, "confirmed"),
    ]);
    const usdc = tokens.value.reduce(
      (sum, t) => sum + (t.account.data.parsed.info.tokenAmount.uiAmount ?? 0),
      0,
    );
    return { usdc, sol: lamports / LAMPORTS_PER_SOL };
  };
  if (op.network !== "devnet" || !op.mint.equals(new PublicKey(networks.devnet.loanMint))) return { read };

  const mintUsdc = async (amount: number) => {
    const me = address(owner.toBase58());
    const ix = await faucetAirdrop({ address: me }, me, BigInt(amount));
    const tx = new Transaction().add(
      new TransactionInstruction({
        programId: new PublicKey(ix.programAddress),
        data: Buffer.from(ix.data ?? []),
        keys: (ix.accounts ?? []).map((a) => ({
          pubkey: new PublicKey(a.address),
          isSigner: isSignerRole(a.role),
          isWritable: isWritableRole(a.role),
        })),
      }),
    );
    return sendAndConfirmTransaction(op.conn, tx, [op.key], { commitment: "confirmed" });
  };
  return { read, mintUsdc };
}
