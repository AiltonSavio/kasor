import {
  type Attempt,
  buildSignedTransaction,
  type CompressedCard,
  type Config,
  compressedHandoverRefusal,
  fetchConfig,
  findAssociatedTokenPda,
  findConfigPda,
  findPnftMetadataAddress,
  findPnftTokenAddress,
  findReimburseAuthorityPda,
  findReservePda,
  findSplitConfigPda,
  getCloseSplitInstructionAsync,
  getConfirmDeliveryInstructions,
  getPackSplitDecoder,
  getRefundStakeInstructionAsync,
  getReimburseStakeInstructionAsync,
  getReleaseLateInstructions,
  getSplitHandoverTableAddresses,
  KASOR_PROGRAM_ADDRESS,
  PACK_SPLIT_DISCRIMINATOR,
  type PackSplit,
  readCompressedCard,
  resolveAttempt,
  rpcAttemptChain,
  type SplitCard,
  SplitState,
  splitCardOf,
  TOKEN_PROGRAM_ADDRESS,
  type TreeShape,
  treeShapeOf,
  waitForAttempt,
} from "@kasor/sdk";
import {
  type Address,
  address,
  getBase58Decoder,
  getBase58Encoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getSignatureFromTransaction,
  type Instruction,
  type KeyPairSigner,
  type Rpc,
  type Signature,
  type SolanaRpcApi,
  signTransaction,
} from "@solana/kit";
import { getCreateAssociatedTokenIdempotentInstructionAsync } from "@solana-program/token";
import { parseLookupTable } from "@/lib/lookupTable";
import { jsonRpc } from "../purchases/clients";
import { recordMatches, type SplitRecord } from "./open";
import { payPackTransaction } from "./payPack";
import type { QuestionId } from "./pricing";
import type { SplitRunnerDeps, SplitStateName, SplitView } from "./runner";
import { seatTokens } from "./seatTokens";

const DEFAULT_KEY = "11111111111111111111111111111111";
const RESERVATION_SECS = 60;
const CORE_PROGRAM = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";

export type SplitChainOptions = {
  rpc: Rpc<SolanaRpcApi>;
  rpcUrl: string;
  server: KeyPairSigner;
  lookupTable: Address;
  collection: Address;
  records: { byQuestion(questionHex: string): SplitRecord | undefined };
  /** Whether an address is a token's. Throws when it cannot be told now. */
  isToken: (mint: string) => Promise<boolean>;
  now?: () => number;
};

export type SplitChain = SplitRunnerDeps["chain"] & {
  /** When a transaction landed, in Unix milliseconds; undefined until it is finalized. */
  landedAt(signature: string): Promise<number | undefined>;
  /** When an account was last in a finalized transaction, in Unix milliseconds. */
  movedAt(account: string): Promise<number | undefined>;
};

export function splitChain(options: SplitChainOptions): SplitChain {
  const { rpc, server, records } = options;
  const now = options.now ?? Date.now;
  const held = new Map<string, PackSplit>();
  const seats = seatTokens({ rpc, isToken: options.isToken });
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
  const sentEarlier = rpcAttemptChain(rpc, "history");
  async function confirmed(signature: Signature) {
    const decided = await waitForAttempt({ signature }, justSent, { more: (looks) => looks < 60 });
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
      const logs = (error as { context?: { logs?: unknown } }).context?.logs;
      if (!Array.isArray(logs)) throw error;
      throw new Error(`${String(error)}: ${logs.slice(-6).join(" | ")}`);
    }
    return confirmed(signature);
  }

  let table: Address[] | undefined;
  /**
   * The Pack Split lookup table's entries: a pNFT confirmation with a long Quote memo fits a packet only through it. Kept
   * only once they hold the handover's addresses, so a table extended while the server runs is read again.
   */
  async function lookupTables() {
    const complete = async (entries: Address[]) =>
      getSplitHandoverTableAddresses((await configNow()).ccPolicy).every((a) => entries.includes(a));
    if (!table || !(await complete(table))) {
      const { value } = await rpc
        .getAccountInfo(options.lookupTable, { commitment: "confirmed", encoding: "base64" })
        .send();
      if (!value)
        throw new Error(`PACK_SPLIT_LOOKUP_TABLE names ${options.lookupTable}, which does not exist`);
      table = parseLookupTable(getBase64Encoder().encode(value.data[0]) as Uint8Array);
    }
    return { [options.lookupTable]: table };
  }

  /** `sending` is told the signature after signing and before the send, so a send whose answer is lost can be found. */
  async function send(
    instructions: Instruction[],
    withTable = false,
    sending?: (attempt: Required<Attempt>) => void,
  ) {
    const blockhash = (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
    const signed = await buildSignedTransaction({
      feePayer: server,
      instructions,
      blockhash,
      ...(withTable ? { lookupTables: await lookupTables() } : {}),
    });
    sending?.({
      signature: getSignatureFromTransaction(signed),
      lastValidBlockHeight: blockhash.lastValidBlockHeight,
    });
    return sendWire(getBase64EncodedWireTransaction(signed));
  }

  const accountOf = async (at: Address) =>
    (await rpc.getAccountInfo(at, { commitment: "confirmed", encoding: "base64" }).send()).value;

  const das = jsonRpc(options.rpcUrl);
  const shapes = new Map<Address, TreeShape>();
  /** A tree's shape never changes, so its million-byte account is read once. */
  async function shapeOf(tree: Address) {
    let shape = shapes.get(tree);
    if (!shape) {
      const account = await accountOf(tree);
      if (!account) throw new Error(`the tree ${tree} does not exist`);
      shape = treeShapeOf(getBase64Encoder().encode(account.data[0]) as Uint8Array);
      shapes.set(tree, shape);
    }
    return shape;
  }
  /** A compressed Card's leaf and proof as the DAS API has them now; both answers must be of the same moment. */
  async function compressedNow(card: Address): Promise<CompressedCard> {
    const [asset, proof] = await Promise.all([
      das<{ compression?: { tree?: string } }>("getAsset", { id: card }),
      das<{ tree_id?: string }>("getAssetProof", { id: card }),
    ]);
    const tree = proof?.tree_id;
    const read = tree ? readCompressedCard(asset, proof, await shapeOf(address(tree))) : undefined;
    if (!read) throw new Error(`the DAS API's leaf and proof of ${card} do not agree yet`);
    return read;
  }
  const compressedFor = async (card: SplitCard) =>
    card.standard === "compressed" ? { compressed: await compressedNow(card.address) } : {};
  /** The amount a token account holds: bytes 64..72 of its data, or 0 when it does not exist. */
  const tokenAmount = async (at: Address) => {
    const account = await accountOf(at);
    if (!account) return 0n;
    const data = getBase64Encoder().encode(account.data[0]);
    return data.length >= 72 ? new DataView(data.buffer, data.byteOffset).getBigUint64(64, true) : 0n;
  };

  const view = (at: Address, s: PackSplit): SplitView => {
    const question = Buffer.from(s.question).toString("hex");
    const found = records.byQuestion(question);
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
      ...(record?.context && { context: record.context }),
      question: record?.questionId as QuestionId | undefined,
      bounds: s.questionKind === 1 ? s.bounds.slice(0, count) : [],
      cuts: record?.cuts,
      buybackBps: s.buybackBps,
      ccFeePayer: s.ccFeePayer,
      pot: s.pot,
      answers: s.answers.slice(0, count).map((a) => ({
        price: a.price,
        holder: a.holder === DEFAULT_KEY ? undefined : a.holder,
        refunded: a.refunded,
      })),
      memo: memo.length > 0 ? memo : undefined,
      ...(s.state === SplitState.Done && { decided: { card: s.card, answer: s.trueAnswer } }),
      joinDeadline: Number(s.joinDeadline),
      buyDeadline: Number(s.buyDeadline),
      decideDeadline: Number(s.decideDeadline),
    };
  };

  /** A view with the token each Player but the opener signed for: the opener's is the page's. */
  async function withTokens(split: SplitView, opener: string): Promise<SplitView> {
    if (!split.context) return split;
    const joined = split.answers.flatMap(({ holder }, answer) =>
      holder && holder !== opener ? [{ split: split.address as Address, holder, answer }] : [],
    );
    const tokens = await seats.read(joined);
    const answers = [...split.answers];
    joined.forEach(({ answer }, i) => {
      const token = tokens[i];
      if (token !== null)
        answers[answer] = { ...answers[answer], ...(token ? { token } : { tokenUnread: true }) };
    });
    return { ...split, answers };
  }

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

    async cardOf(card) {
      const at = address(card);
      const account = await accountOf(at);
      if (!account || account.owner === SYSTEM_PROGRAM) {
        return splitCardOf(at, { owner: account?.owner, asset: await das("getAsset", { id: at }) });
      }
      const metadata =
        account.owner === TOKEN_PROGRAM_ADDRESS ? await accountOf(await findPnftMetadataAddress(at)) : null;
      return splitCardOf(at, {
        owner: account.owner,
        ...(metadata ? { metadata: getBase64Encoder().encode(metadata.data[0]) as Uint8Array } : {}),
      });
    },

    async landedAt(signature) {
      const tx = await rpc
        .getTransaction(signature as Signature, {
          commitment: "finalized",
          encoding: "json",
          maxSupportedTransactionVersion: 0,
        })
        .send();
      if (!tx?.meta || tx.meta.err !== null || tx.blockTime === null) return undefined;
      return Number(tx.blockTime) * 1000;
    },

    async movedAt(account) {
      const [last] = await rpc
        .getSignaturesForAddress(address(account), { commitment: "finalized", limit: 1 })
        .send();
      return last?.blockTime ? Number(last.blockTime) * 1000 : undefined;
    },

    async quotePolicy() {
      const { ccProgram, ccPolicy, usdcMint } = await configNow();
      const policy = await accountOf(ccPolicy);
      return {
        ccProgram,
        usdcMint,
        policyData:
          policy?.owner === ccProgram ? new Uint8Array(getBase64Encoder().encode(policy.data[0])) : null,
      };
    },

    async cardAt(split, card) {
      try {
        const treasury = (await configNow()).treasury;
        if (card.standard === "compressed") {
          const asset = await das<{ ownership?: { owner?: string } }>("getAsset", { id: card.address });
          const owner = asset?.ownership?.owner;
          if (owner === split.address) return "split";
          return owner === treasury ? "treasury" : "unknown";
        }
        if (card.standard !== "core") {
          const held = async (owner: Address) => tokenAmount(await findPnftTokenAddress(owner, card.address));
          if ((await held(split.address as Address)) === 1n) return "split";
          return (await held(treasury)) === 1n ? "treasury" : "unknown";
        }
        const value = await accountOf(card.address);
        if (!value || value.owner !== CORE_PROGRAM) return "unknown";
        // a Core asset's owner follows its one-byte key
        const owner = getBase58Decoder().decode(getBase64Encoder().encode(value.data[0]).slice(1, 33));
        if (owner === split.address) return "split";
        return owner === treasury ? "treasury" : "unknown";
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
      seats.keep(accounts.map((a) => a.pubkey));
      return Promise.all(
        accounts.map(({ pubkey, account }) => {
          const decoded = getPackSplitDecoder().decode(getBase64Encoder().encode(account.data[0]));
          held.set(pubkey, decoded);
          return withTokens(view(address(pubkey), decoded), decoded.opener);
        }),
      );
    },

    async buy(split, pack) {
      const s = raw(split);
      const c = await configNow();
      const blockhash = (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value.blockhash;
      const tx = payPackTransaction({
        ccTransaction: new Uint8Array(Buffer.from(pack.transaction, "base64")),
        memo: pack.memo,
        program: KASOR_PROGRAM_ADDRESS,
        server: server.address,
        feePayer: server.address,
        accounts: {
          config: (await findConfigPda())[0],
          splitConfig: (await findSplitConfigPda())[0],
          split: split.address as Address,
          escrow: await ata(split.address as Address),
          reserve: (await findReservePda({ split: split.address as Address }))[0],
          reimburseAuthority: (await findReimburseAuthorityPda())[0],
          reimbursePool: await ata((await findReimburseAuthorityPda())[0]),
          ccTreasury: s.ccTreasury,
          usdcMint: c.usdcMint,
        },
        expiry: Math.floor(now() / 1000) + RESERVATION_SECS,
        lookupTable: options.lookupTable,
        recentBlockhash: blockhash,
      });
      const signed = await signTransaction([server.keyPair], tx);
      return sendWire(getBase64EncodedWireTransaction(signed));
    },

    attempt: (attempt) => resolveAttempt(attempt, sentEarlier),

    async confirm(split, c, sending) {
      const config = await configNow();
      const [reimburseAuthority] = await findReimburseAuthorityPda();
      const quote = c.quote;
      const compressed = await compressedFor(c.card);
      const refusal =
        compressed.compressed && compressedHandoverRefusal(compressed.compressed, split.address as Address);
      if (refusal)
        throw new Error(
          `split ${split.id} cannot hand over the compressed Card ${c.card.address}: ${refusal}`,
        );
      const instructions = await getConfirmDeliveryInstructions({
        server,
        split: split.address as Address,
        card: c.card,
        ...compressed,
        collection: options.collection,
        winner: holderOf(split, c.answer),
        answer: c.answer,
        ...(quote
          ? {
              quote: {
                args: {
                  price: BigInt(quote.price),
                  expiresAt: BigInt(quote.expiresAt),
                  quoteId: BigInt(quote.quoteId),
                  destinationOwner: address(quote.destinationOwner),
                  memo: quote.memo,
                },
                verification: {
                  programAddress: address(quote.ed25519Instruction.programId),
                  data: getBase64Encoder().encode(quote.ed25519Instruction.data),
                },
              },
            }
          : {}),
        deliverySignature: getBase58Encoder().encode(c.deliverySignature) as Uint8Array,
        reimbursePool: await ata(reimburseAuthority),
        ccPolicy: config.ccPolicy,
        usdcMint: config.usdcMint,
      });
      return send(instructions, c.card.standard !== "core", sending);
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
      const instructions = await getReleaseLateInstructions({
        payer: server,
        split: split.address as Address,
        card,
        ...(await compressedFor(card)),
        collection: options.collection,
        treasury: (await configNow()).treasury,
      });
      return send(instructions, card.standard !== "core");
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
