// DEV ONLY. Signs with a throwaway devnet keypair whose file path is in DEV_WALLET_KEYPAIR (server-side env, never
// NEXT_PUBLIC_, never committed). In a production build (NODE_ENV=production) every method answers 404.
import { readFileSync } from "node:fs";
import {
  createKeyPairFromBytes,
  getAddressFromPublicKey,
  getTransactionDecoder,
  getTransactionEncoder,
  partiallySignTransaction,
} from "@solana/kit";

export const dynamic = "force-dynamic";

const disabled = () => Response.json({ error: "Not found" }, { status: 404 });

async function loadKeyPair() {
  const path = process.env.DEV_WALLET_KEYPAIR;
  if (!path) return undefined;
  return createKeyPairFromBytes(new Uint8Array(JSON.parse(readFileSync(path, "utf8"))));
}

export async function GET() {
  if (process.env.NODE_ENV === "production") return disabled();
  const keyPair = await loadKeyPair();
  // No key configured is an ordinary answer, not an error: the browser would log a 404 as a console error.
  if (!keyPair) return Response.json({ address: null });
  return Response.json({ address: await getAddressFromPublicKey(keyPair.publicKey) });
}

export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") return disabled();
  const keyPair = await loadKeyPair();
  if (!keyPair) return disabled();
  const { transaction } = (await request.json()) as { transaction?: string };
  if (!transaction) return Response.json({ error: "transaction missing" }, { status: 400 });
  const decoded = getTransactionDecoder().decode(Uint8Array.from(Buffer.from(transaction, "base64")));
  const signed = await partiallySignTransaction([keyPair], decoded);
  return Response.json({
    transaction: Buffer.from(getTransactionEncoder().encode(signed)).toString("base64"),
  });
}
