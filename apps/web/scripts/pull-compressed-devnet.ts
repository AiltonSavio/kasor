// Opens one devnet pack after another with one wallet until a pull is a compressed Card, and records every pull.
//
//   KEY_FILE=<throwaway devnet key with SOL and USDC> DAS_URL=<devnet RPC with the DAS API> RECORDS=<jsonl file> \
//     [PACK=eipokemon_250] [MAX=40] pnpm exec tsx scripts/pull-compressed-devnet.ts
//
// Collector Crypt builds and sends each payment; the Card stays in the wallet. Stops at the first compressed Card, at
// MAX pulls, or when the wallet cannot pay for the next pack.

import { appendFileSync, readFileSync } from "node:fs";
import {
  createKeyPairSignerFromBytes,
  getBase64Decoder,
  getBase64Encoder,
  getTransactionDecoder,
  getTransactionEncoder,
  partiallySignTransaction,
} from "@solana/kit";

const CC = process.env.CC_API_BASE ?? "https://dev-gacha.collectorcrypt.com";
const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing`);
  return value;
};
const signer = await createKeyPairSignerFromBytes(
  new Uint8Array(JSON.parse(readFileSync(need("KEY_FILE"), "utf8"))),
);
const das = need("DAS_URL");
const records = need("RECORDS");
const pack = process.env.PACK ?? "eipokemon_250";
const max = Number(process.env.MAX ?? "40");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function post(path: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${CC}/api/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

async function getAsset(id: string): Promise<Record<string, unknown> | undefined> {
  const res = await fetch(das, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAsset", params: { id } }),
  });
  return ((await res.json()) as { result?: Record<string, unknown> }).result;
}

for (let pull = 1; pull <= max; pull++) {
  const generated = await post("generatePack", {
    playerAddress: signer.address,
    packType: pack,
    turbo: false,
  });
  const memo = generated.json.memo;
  const transaction = generated.json.transaction;
  if (typeof memo !== "string" || typeof transaction !== "string") {
    console.error(
      `pull ${pull}: generatePack answered ${generated.status} ${JSON.stringify(generated.json)}`,
    );
    process.exit(1);
  }
  const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(transaction)));
  const signed = await partiallySignTransaction([signer.keyPair], tx);
  const submitted = await post("submitTransaction", {
    signedTransaction: getBase64Decoder().decode(getTransactionEncoder().encode(signed)),
    network: "devnet",
  });
  if (typeof submitted.json.signature !== "string") {
    console.error(
      `pull ${pull}: submitTransaction answered ${submitted.status} ${JSON.stringify(submitted.json)}`,
    );
    process.exit(1);
  }
  let card: string | undefined;
  let rarity: unknown;
  for (let attempt = 0; attempt < 60 && !card; attempt++) {
    const opened = await post("openPack", { memo });
    if (typeof opened.json.nft_address === "string") {
      card = opened.json.nft_address;
      rarity = opened.json.rarity;
    } else await sleep(2_000);
  }
  if (!card) {
    console.error(`pull ${pull}: the pack did not open (payment ${submitted.json.signature})`);
    process.exit(1);
  }
  const asset = await getAsset(card);
  const compression = asset?.compression as { compressed?: boolean } | undefined;
  const standard = compression?.compressed ? "compressed" : String(asset?.interface ?? "unknown");
  const name = (
    (asset?.content as { metadata?: { name?: string } } | undefined)?.metadata?.name ?? ""
  ).trim();
  const record = {
    at: new Date().toISOString(),
    pull,
    pack,
    card,
    standard,
    rarity,
    name,
    payment: submitted.json.signature,
  };
  appendFileSync(records, `${JSON.stringify(record)}\n`);
  console.log(`pull ${pull}: ${standard} ${card} ${name}`);
  if (standard === "compressed") process.exit(0);
}
console.log(`no compressed Card in ${max} pulls`);
process.exit(3);
