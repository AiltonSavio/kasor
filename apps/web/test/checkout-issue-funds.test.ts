import { ASSOCIATED_TOKEN_PROGRAM_ADDRESS } from "@kasor/sdk";
import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  getAddressEncoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { expect, it } from "vitest";
import { solCheck } from "@/server/checkout/issueFunds";
import { saleIssuer } from "@/server/checkout/saleIssue";
import { CARD, USDC } from "./helpers/checkout";
import { newPlayer } from "./support/packs";

async function setup(balance: number, exists: boolean, standard = "core") {
  const ana = await newPlayer();
  const rpc = async <T>(method: string, params: unknown[]) => {
    switch (method) {
      case "getLatestBlockhash":
        return {
          value: { blockhash: "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM", lastValidBlockHeight: 100 },
        } as T;
      case "getBalance":
        return { value: balance } as T;
      case "getMinimumBalanceForRentExemption":
        expect(params[0]).toBe(165);
        return 900000 as T;
      case "getMultipleAccounts":
        return {
          value: (params[0] as string[]).map(() =>
            exists ? { lamports: 900000, data: ["AQ==", "base64"] } : null,
          ),
        } as T;
      case "getFeeForMessage":
        return { value: 5000 } as T;
      case "simulateTransaction":
        return { value: { err: balance < 5000 ? "InsufficientFundsForFee" : null } } as T;
      default:
        throw Error(method);
    }
  };
  const sol = solCheck(rpc);
  const issue = saleIssuer({
    network: "devnet",
    rpc,
    sol,
    now: () => 1800000000000,
    buybackQuote: async () => ({
      status: 200,
      body: {
        success: true,
        refundAmount: 31000000,
        quote: {
          ed25519Instruction: {
            programId: "Ed25519SigVerify111111111111111111111111111",
            keys: [],
            data: Buffer.alloc(144, 7).toString("base64"),
          },
          quoteMarker: "E9p5LCr4rk1ctyUZ1hqvqbxgy1soueHKpT7m66V8Bi3H",
          quoteId: "123",
          price: "31000000",
          expiresAt: 1800000600,
          paymentMint: USDC,
          destinationOwner: "Low6UekJP3QrFVMfNRTL8CPK2SiGFhvp57sgF2pkmVu",
          ccProgram: "CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF",
          memo: "pack",
          standard,
          treasury: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
          rentVault: "HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk",
          tokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
        },
      },
    }),
  });
  return {
    sol,
    issue,
    wallet: ana.address,
    run: () => issue({ wallet: ana.address, card: CARD, mint: USDC }),
  };
}
it.each([true, false])(
  "prices the USDC account only when absent (exists %s) and builds just the sale",
  async (exists) => {
    const t = await setup(905000, exists);
    const issued = await t.run();
    const message = getCompiledTransactionMessageDecoder().decode(
      getTransactionDecoder().decode(issued.transaction).messageBytes,
    );
    if (message.version !== 0) throw Error("expected a v0 sale");
    expect(message.instructions).toHaveLength(6);
    expect(issued.minOut).toBe(31000000n);
    expect(await t.sol(t.wallet, issued.transaction, issued.feeLamports)).toEqual({
      balance: 905000,
      need: exists ? 5000 : 905000,
    });
  },
);
it("reports the fee plus rent even if simulation would refuse the fee payer", async () => {
  const t = await setup(0, false);
  await expect(t.run()).rejects.toMatchObject({ need: 905000 });
});

it("counts both missing accounts including a table address and deduplicates repeated setup", async () => {
  const wallet = (await newPlayer()).address;
  const table = (await newPlayer()).address;
  const ata = (await newPlayer()).address;
  const second = (await newPlayer()).address;
  const token = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
  const setup = (account: Address) => ({
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
    data: Uint8Array.of(1),
    accounts: [
      { address: wallet, role: AccountRole.WRITABLE_SIGNER },
      { address: account, role: AccountRole.WRITABLE },
      { address: wallet, role: AccountRole.READONLY },
      { address: address(USDC), role: AccountRole.READONLY },
      { address: address("11111111111111111111111111111111"), role: AccountRole.READONLY },
      { address: token, role: AccountRole.READONLY },
    ],
  });
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(wallet, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: "11111111111111111111111111111111" as Blockhash, lastValidBlockHeight: 100n },
        m,
      ),
    (m) => appendTransactionMessageInstructions([setup(ata), setup(second), setup(ata)], m),
    (m) => compressTransactionMessageUsingAddressLookupTables(m, { [table]: [ata, token] }),
  );
  const bytes = new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
  const encoded = Buffer.concat([
    Buffer.alloc(56),
    Buffer.from(getAddressEncoder().encode(ata)),
    Buffer.from(getAddressEncoder().encode(token)),
  ]).toString("base64");
  const sol = solCheck(async <T>(method: string, params: unknown[]) => {
    if (method === "getBalance") return { value: 2000000 } as T;
    if (method === "getMinimumBalanceForRentExemption") return 900000 as T;
    if ((params[0] as string[])[0] === table) return { value: [{ data: [encoded, "base64"] }] } as T;
    expect(params[0]).toEqual([ata, second]);
    return { value: [null, null] } as T;
  });
  expect(await sol(wallet, bytes, 5000)).toEqual({ balance: 2000000, need: 1805000 });
});

it("makes an unsupported standard known locally from the first buyback answer", async () => {
  const t = await setup(905000, false, "pnft");
  await expect(t.run()).rejects.toThrow("do not fit");
  expect(t.issue.knownNonCore(CARD)).toBe(true);
  expect(t.issue.knownNonCore(USDC)).toBe(false);
});
