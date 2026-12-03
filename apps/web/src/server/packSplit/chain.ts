// The chain behind the split runner (ticket 77, ADR 0007): reads every split the program holds and takes each step as one
// transaction from Kasor's server key, which also pays its fees.
import {
  buildSignedTransaction,
  type Config,
  fetchConfig,
  findConfigPda,
  findReimburseAuthorityPda,
  findReservePda,
  findSplitConfigPda,
  getCloseSplitInstructionAsync,
  getConfirmDeliveryInstructionAsync,
  getPackSplitDecoder,
  getRefundStakeInstructionAsync,
  getReimburseStakeInstructionAsync,
  getReleaseLateCardInstructionAsync,
  KASOR_PROGRAM_ADDRESS,
  PACK_SPLIT_DISCRIMINATOR,
  type PackSplit,
  rpcAttemptChain,
  SplitState,
  waitForAttempt,
} from "@kasor/sdk";
import {
  type Address,
  address,
  getBase58Decoder,
  getBase58Encoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  type Instruction,
  type KeyPairSigner,
  type Rpc,
  type Signature,
  type SolanaRpcApi,
} from "@solana/kit";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstructionAsync,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { jsonRpc } from "../purchases/clients";
import { recordMatches, type SplitRecord } from "./open";
import { payPackTransaction } from "./payPack";
import type { QuestionId } from "./pricing";
import type { Confirmation, SplitRunnerDeps, SplitStateName, SplitView } from "./runner";

const DEFAULT_KEY = "11111111111111111111111111111111";
/** How long the server says Collector Crypt's reservation stays payable. */
const RESERVATION_SECS = 60;

export type SplitChainOptions = {
  rpc: Rpc<SolanaRpcApi>;
  /** The same provider's URL, for the one read that must stay plain JSON: the delivery `checkDelivery` reads. */
  rpcUrl: string;
  server: KeyPairSigner;
  /** The server key's 64-byte secret, for the payment that is built with web3.js. */
  serverSecret: Uint8Array;
  /** Holds every split's shared payment accounts, so the payment fits one transaction. */
  lookupTable: Address;
  /** Collector Crypt's collection, which every split's Card belongs to. */
  collection: Address;
  records: { byQuestion(questionHex: string): SplitRecord | undefined };
  /** Called once a confirmation landed, so the outcome outlives the split's account. */
  onConfirmed?: (split: SplitView, confirmation: Confirmation) => void;
  now?: () => number;
};

export function splitChain(options: SplitChainOptions): SplitRunnerDeps["chain"] {
  const { rpc, server, records } = options;
  const now = options.now ?? Date.now;
  const held = new Map<string, PackSplit>();
  let config: Config | undefined;
  const base58 = getBase58Decoder();

  const configNow = async () => {
    config ??= (await fetchConfig(rpc, (await findConfigPda())[0])).data;
    return config;
  };
  const ata = async (owner: Address) =>
    (
      await findAssociatedTokenPda({
        owner,
        mint: (await configNow()).usdcMint,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      })
    )[0];
  const raw = (split: SplitView) => {
    const account = held.get(split.address);
    if (!account) throw new Error(`split ${split.id} was not read this tick`);
    return account;
  };
  const holderOf = (split: SplitView, answer: number) => {
    const holder = split.answers[answer]?.holder;
    if (!holder) throw new Error(`answer ${answer} of split ${split.id} has no holder`);
    return address(holder);
  };

  const justSent = rpcAttemptChain(rpc, "recent");
  async function confirmed(signature: Signature) {
    const decided = await waitForAttempt({ signature }, justSent, {
      looks: 60,
      everyMs: 1_000,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    });
    if (decided.outcome === "landed") return signature;
    if (decided.outcome === "not-landed" && decided.why === "refused")
      throw new Error(`transaction ${signature} failed: ${JSON.stringify(decided.err)}`);
    throw new Error(`transaction ${signature} was not confirmed`);
  }

  async function sendWire(wire: string) {
    let signature: Signature;
    try {
      signature = await rpc
        .sendTransaction(wire as never, { encoding: "base64", preflightCommitment: "confirmed" })
        .send();
    } catch (error) {
      // a refused simulation's program logs say which check failed; keep the last ones in the error
      const logs = (error as { context?: { logs?: unknown } }).context?.logs;
      if (!Array.isArray(logs)) throw error;
      throw new Error(`${String(error)}: ${logs.slice(-6).join(" | ")}`);
    }
    return confirmed(signature);
  }

  async function send(instructions: Instruction[]) {
    const blockhash = (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
    const signed = await buildSignedTransaction({ feePayer: server, instructions, blockhash });
    return sendWire(getBase64EncodedWireTransaction(signed));
  }

  const view = (at: Address, s: PackSplit): SplitView => {
    const question = Buffer.from(s.question).toString("hex");
    const found = records.byQuestion(question);
    // a record that does not hash to what the chain holds is treated as missing: the split is never decided from it
    const record =
      found &&
      recordMatches(found, {
        splitId: s.splitId,
        opener: s.opener,
        machine: s.machine,
        question: s.question,
        questionKind: s.questionKind,
      })
        ? found
        : undefined;
    const memo = Buffer.from(s.memo).toString("utf8").replace(/\0+$/, "");
    const count = s.answerCount;
    return {
      address: at,
      id: s.splitId,
      state: SplitState[s.state] as SplitStateName,
      machine: record?.machine,
      question: record?.questionId as QuestionId | undefined,
      bounds: s.questionKind === 1 ? s.bounds.slice(0, count) : [],
      buybackBps: s.buybackBps,
      ccFeePayer: s.ccFeePayer,
      pot: s.pot,
      answers: s.answers.slice(0, count).map((a) => ({
        price: a.price,
        holder: a.holder === DEFAULT_KEY ? undefined : a.holder,
        refunded: a.refunded,
      })),
      memo: memo.length > 0 ? memo : undefined,
      joinDeadline: Number(s.joinDeadline),
      buyDeadline: Number(s.buyDeadline),
      decideDeadline: Number(s.decideDeadline),
    };
  };

  /** A Player may have closed an emptied USDC account: each payout creates the account it pays into first. */
  const accountFor = async (owner: Address) =>
    getCreateAssociatedTokenIdempotentInstructionAsync({
      payer: server,
      owner,
      mint: (await configNow()).usdcMint,
    });

  return {
    async deliveryTransaction(signature) {
      // kit turns the answer's numbers into bigints; checkDelivery reads the JSON as the purchase flow's client returns it
      return jsonRpc(options.rpcUrl)("getTransaction", [
        signature,
        { encoding: "jsonParsed", commitment: "finalized", maxSupportedTransactionVersion: 0 },
      ]);
    },

    async cardAt(split, card) {
      try {
        const { value } = await rpc.getAccountInfo(address(card), { encoding: "base64" }).send();
        if (!value) return "unknown";
        // a Core asset's owner follows its one-byte key
        const owner = getBase58Decoder().decode(getBase64Encoder().encode(value.data[0]).slice(1, 33));
        if (owner === split.address) return "split";
        return owner === (await configNow()).treasury ? "treasury" : "unknown";
      } catch {
        return "unknown";
      }
    },

    async splits() {
      const accounts = await rpc
        .getProgramAccounts(KASOR_PROGRAM_ADDRESS, {
          commitment: "confirmed",
          encoding: "base64",
          filters: [
            {
              memcmp: {
                offset: 0n,
                bytes: base58.decode(PACK_SPLIT_DISCRIMINATOR) as never,
                encoding: "base58",
              },
            },
          ],
        })
        .send();
      held.clear();
      return accounts.map(({ pubkey, account }) => {
        const decoded = getPackSplitDecoder().decode(getBase64Encoder().encode(account.data[0]));
        held.set(pubkey, decoded);
        return view(address(pubkey), decoded);
      });
    },

    async buy(split, pack) {
      const s = raw(split);
      const c = await configNow();
      const pk = (a: Address) => new PublicKey(a);
      const serverKey = pk(server.address);
      const blockhash = (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value.blockhash;
      const tx = payPackTransaction({
        ccTransaction: new Uint8Array(Buffer.from(pack.transaction, "base64")),
        memo: pack.memo,
        program: pk(KASOR_PROGRAM_ADDRESS),
        server: serverKey,
        feePayer: serverKey,
        accounts: {
          config: pk((await findConfigPda())[0]),
          splitConfig: pk((await findSplitConfigPda())[0]),
          split: pk(split.address as Address),
          escrow: pk(await ata(split.address as Address)),
          reserve: pk((await findReservePda({ split: split.address as Address }))[0]),
          reimburseAuthority: pk((await findReimburseAuthorityPda())[0]),
          reimbursePool: pk(await ata((await findReimburseAuthorityPda())[0])),
          ccTreasury: pk(s.ccTreasury),
          usdcMint: pk(c.usdcMint),
        },
        expiry: Math.floor(now() / 1000) + RESERVATION_SECS,
        lookupTable: pk(options.lookupTable),
        recentBlockhash: blockhash,
      });
      tx.sign([Keypair.fromSecretKey(options.serverSecret)]);
      return sendWire(Buffer.from(tx.serialize()).toString("base64"));
    },

    async confirm(split, c) {
      const config = await configNow();
      const winner = holderOf(split, c.answer);
      const instructions: Instruction[] = [];
      if (c.quote) {
        instructions.push({
          programAddress: address(c.quote.ed25519Instruction.programId),
          data: getBase64Encoder().encode(c.quote.ed25519Instruction.data),
        });
      }
      const [reimburseAuthority] = await findReimburseAuthorityPda();
      instructions.push(
        await getConfirmDeliveryInstructionAsync({
          server,
          split: split.address as Address,
          card: address(c.card),
          collection: options.collection,
          winner,
          reimbursePool: await ata(reimburseAuthority),
          ccPolicy: config.ccPolicy,
          usdcMint: config.usdcMint,
          answer: c.answer,
          quote: c.quote
            ? {
                price: BigInt(c.quote.price),
                expiresAt: BigInt(c.quote.expiresAt),
                quoteId: BigInt(c.quote.quoteId),
                destinationOwner: address(c.quote.destinationOwner),
                memo: c.quote.memo,
              }
            : null,
          ed25519IxIndex: 0,
          deliverySignature: getBase58Encoder().encode(c.deliverySignature),
        }),
      );
      const signature = await send(instructions);
      options.onConfirmed?.(split, c);
      return signature;
    },

    async refund(split, answer) {
      const holder = holderOf(split, answer);
      const at = split.address as Address;
      return send([
        await accountFor(holder),
        await getRefundStakeInstructionAsync({
          caller: server,
          split: at,
          escrow: await ata(at),
          holder,
          holderToken: await ata(holder),
          usdcMint: (await configNow()).usdcMint,
          answer,
        }),
      ]);
    },

    async reimburse(split, answer) {
      const holder = holderOf(split, answer);
      const at = split.address as Address;
      const opener = raw(split).opener;
      return send([
        await accountFor(holder),
        await accountFor(opener),
        await getReimburseStakeInstructionAsync({
          caller: server,
          split: at,
          escrow: await ata(at),
          holder,
          holderToken: await ata(holder),
          opener,
          reimbursePool: await ata((await findReimburseAuthorityPda())[0]),
          openerToken: await ata(opener),
          usdcMint: (await configNow()).usdcMint,
          answer,
        }),
      ]);
    },

    async releaseLateCard(split, card) {
      return send([
        await getReleaseLateCardInstructionAsync({
          payer: server,
          split: split.address as Address,
          card: address(card),
          collection: options.collection,
          treasury: (await configNow()).treasury,
        }),
      ]);
    },

    async close(split) {
      const at = split.address as Address;
      const opener = raw(split).opener;
      return send([
        await accountFor(opener),
        await getCloseSplitInstructionAsync({
          caller: server,
          split: at,
          opener,
          escrow: await ata(at),
          openerToken: await ata(opener),
          reimbursePool: await ata((await findReimburseAuthorityPda())[0]),
          usdcMint: (await configNow()).usdcMint,
        }),
      ]);
    },
  };
}
