import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import {
  CONFIRM_DELIVERY_COMPRESSED_DISCRIMINATOR,
  CONFIRM_DELIVERY_DISCRIMINATOR,
  CONFIRM_DELIVERY_LEGACY_DISCRIMINATOR,
  CONFIRM_DELIVERY_PNFT_DISCRIMINATOR,
  type ConfirmDeliveryInstructionData,
  findPnftTokenAddress,
  getConfirmDeliveryCompressedInstructionDataDecoder,
  getConfirmDeliveryInstructionDataDecoder,
  KASOR_PROGRAM_ADDRESS,
  PAY_PACK_DISCRIMINATOR,
} from "@kasor/sdk";
import { address, getBase58Decoder, getBase58Encoder } from "@solana/kit";
import { MEMO_PROGRAM } from "../src/lib/composedPayment";
import { CORE_PROGRAM } from "../src/lib/config";
import type { SplitSummary } from "../src/lib/packSplit/types";
import { jsonRpc } from "../src/server/purchases/clients";
import { checkDelivery } from "../src/server/purchases/delivery";

type Call = ReturnType<typeof jsonRpc>;
type Parsed = {
  meta: { err: unknown };
  transaction: {
    message: { instructions: { programId: string; accounts?: string[]; data?: string; parsed?: string }[] };
  };
};
const confirmations = {
  core: CONFIRM_DELIVERY_DISCRIMINATOR,
  pnft: CONFIRM_DELIVERY_PNFT_DISCRIMINATOR,
  legacy: CONFIRM_DELIVERY_LEGACY_DISCRIMINATOR,
  compressed: CONFIRM_DELIVERY_COMPRESSED_DISCRIMINATOR,
};
async function ownerOf(call: Call, card: string, standard: keyof typeof confirmations, winner: string) {
  if (standard === "compressed") {
    const asset = await call<{ ownership: { owner: string } }>("getAsset", { id: card });
    return asset.ownership.owner;
  }
  if (standard === "core") {
    const { value } = await call<{ value: { owner: string; data: [string, string] } }>("getAccountInfo", [
      card,
      { encoding: "base64", commitment: "confirmed" },
    ]);
    assert(value?.owner === CORE_PROGRAM, "Card is not a Core asset");
    return getBase58Decoder().decode(Buffer.from(value.data[0], "base64").subarray(1, 33));
  }
  const ata = await findPnftTokenAddress(address(winner), address(card));
  const { value } = await call<{
    value: {
      data: { parsed: { info: { owner: string; mint: string; tokenAmount: { amount: string } } } };
    } | null;
  }>("getAccountInfo", [ata, { encoding: "jsonParsed", commitment: "confirmed" }]);
  const info = value?.data.parsed.info;
  assert(
    info?.mint === card && info.tokenAmount.amount === "1",
    "Winner's token account does not hold the Card",
  );
  return info.owner;
}

export async function chainEvidence(
  url: string,
  summary: SplitSummary,
  feePayer: string,
  opening: string,
  joining: string,
) {
  const call = jsonRpc(url);
  const { address: split, outcome, answers } = summary;
  assert(outcome?.standard && Object.hasOwn(confirmations, outcome.standard), "No confirmed Card standard");
  const winner = answers[outcome.answer]?.holder;
  assert(winner, "No holder for the true Answer");
  const read = async (sig: string) => {
    const tx = await call<Parsed | null>("getTransaction", [
      sig,
      { encoding: "jsonParsed", commitment: "confirmed", maxSupportedTransactionVersion: 0 },
    ]);
    assert(tx?.meta && tx.meta.err === null, `Missing or failed transaction ${sig}`);
    return tx;
  };
  const history = await call<{ signature: string; err: unknown }[]>("getSignaturesForAddress", [
    split,
    { commitment: "confirmed", limit: 1000 },
  ]);
  const start = history.findIndex((row) => row.signature === opening);
  assert(
    start >= 0 && history.slice(0, start).some((row) => row.signature === joining),
    "Incomplete Split transaction history",
  );
  const pays: { signature: string; memo: string }[] = [];
  const deliveries: string[] = [];
  for (const { signature, err } of history.slice(0, start + 1)) {
    if (err) continue;
    const instructions = (await read(signature)).transaction.message.instructions;
    for (const ix of instructions) {
      if (ix.programId !== KASOR_PROGRAM_ADDRESS || ix.accounts?.[1] !== split || !ix.data) continue;
      const data = Buffer.from(getBase58Encoder().encode(ix.data));
      const kind = data.subarray(0, 8);
      if (kind.equals(Buffer.from(PAY_PACK_DISCRIMINATOR))) {
        const memos = instructions.filter((i) => i.programId === MEMO_PROGRAM);
        assert(memos.length === 1 && typeof memos[0].parsed === "string", "Expected one payment memo");
        pays.push({ signature, memo: memos[0].parsed });
      }
      if (kind.equals(Buffer.from(confirmations[outcome.standard]))) {
        // The three uncompressed instructions share the same argument layout.
        const decoder: ReturnType<typeof getConfirmDeliveryInstructionDataDecoder> =
          outcome.standard === "compressed"
            ? getConfirmDeliveryCompressedInstructionDataDecoder()
            : getConfirmDeliveryInstructionDataDecoder();
        const confirmed: ConfirmDeliveryInstructionData = decoder.decode(data);
        assert.equal(confirmed.answer, outcome.answer, "True Answer disagrees with chain");
        deliveries.push(getBase58Decoder().decode(confirmed.deliverySignature));
      }
    }
  }
  assert.equal(pays.length, 1, `Expected exactly one successful pay_pack, found ${pays.length}`);
  assert.equal(deliveries.length, 1, "Expected one confirmed handover");
  const { memo } = pays[0];
  const [id] = memo.split(":");
  const longForm = /:open:v\d{1,10}:c[0-9a-f]{64}$/.test(memo);
  assert(longForm || memo === `${id}:open`, "Unexpected payment memo");
  const delivery = deliveries[0];
  const proof = checkDelivery(await read(delivery), {
    memo: id,
    card: outcome.card,
    wallet: split,
    feePayer,
  });
  if (!proof.ok) throw Error(`Delivery does not match the paid Pack: ${proof.reason}`);
  let owner = await ownerOf(call, outcome.card, outcome.standard, winner);
  for (let i = 0; i < 12 && owner !== winner && outcome.standard === "compressed"; i++) {
    await sleep(5000);
    owner = await ownerOf(call, outcome.card, outcome.standard, winner);
  }
  assert.equal(owner, winner, `Card owner ${owner} differs from winner ${winner}`);
  return {
    payCount: pays.length,
    pay: pays[0],
    longForm,
    delivery,
    card: outcome.card,
    trueAnswer: answers[outcome.answer].label,
    winner,
    owner,
  };
}
