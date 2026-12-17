// A Rip on a hosted Kasor, stopped where the wallet would ask for approval: a throwaway wallet opens a token's checkout,
// asks for one Pack, and the transaction the server hands its wallet is read here: the token it pays in, how much and
// to which account. Nothing is signed or sent, and the hold is cancelled at the end. On mainnet the vault reserves the
// Pack for that hold, as it does for a visitor who closes the wallet's window.
//   BASE_URL=https://kasor.app [MINT=<token a sale pays out in>] [PACK=<pack code>] pnpm exec tsx scripts/check-rip-approval.ts
// Exit 1 when the server refuses the Pack or the payment is not the Pack's price in USDC from the throwaway wallet.
import {
  type Address,
  generateKeyPairSigner,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from "@solana/kit";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TOKEN_PROGRAMS = new Set([
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
]);
const TRANSFER = 3;
const TRANSFER_CHECKED = 12;

const base = process.env.BASE_URL?.replace(/\/$/, "");
if (!base) {
  console.error("set BASE_URL to the site's address");
  process.exit(2);
}
const network = (await fetch(`${base}/`)).headers.get("x-kasor-network");
const read = async (path: string, init?: RequestInit) => {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
function fail(what: string, detail: unknown): never {
  console.log(`FAIL  ${what}  ${JSON.stringify(detail)}`);
  process.exit(1);
}

const packs = (await read("/api/packs")).body.packs as { code: string; price: number; name: string }[];
const pack = packs.find((p) => p.code === (process.env.PACK ?? packs[0]?.code));
if (!pack) fail("a Pack on sale", process.env.PACK ?? "none");
const { tokens } = (await read("/api/tokens/claimed")).body as { tokens: { mint: string }[] };
const mint = process.env.MINT ?? tokens[0]?.mint;
const wallet = (await generateKeyPairSigner()).address;
const holder = crypto.randomUUID();
console.log(
  `${network}: ${pack.name} (${pack.code}) at ${pack.price} USDC, for wallet ${wallet}, selling for ${mint}`,
);

const opened = await read("/api/checkout/sessions", {
  method: "POST",
  body: JSON.stringify({ destination: mint, wallet }),
});
const session = opened.body.session?.id ?? opened.body.id;
if (opened.status !== 201 || typeof session !== "string") fail("a token's checkout opens", opened);

const reserved = await read("/api/cc/generatePack", {
  method: "POST",
  headers: { "x-kasor-holder": holder },
  body: JSON.stringify({
    playerAddress: wallet,
    packType: pack.code,
    price: String(Math.round(pack.price * 1_000_000)),
    network,
    attempt: crypto.randomUUID(),
    checkout: session,
  }),
});
const purchase = reserved.body.purchase?.id;
const cancel = () =>
  typeof purchase === "string"
    ? read("/api/purchases/cancel", {
        method: "POST",
        headers: { "x-kasor-holder": holder },
        body: JSON.stringify({ id: purchase, network }),
      })
    : undefined;
if (reserved.status !== 200 || typeof reserved.body.transaction !== "string") {
  await cancel();
  fail("the server issues the Pack's transaction", reserved);
}

const { messageBytes } = getTransactionDecoder().decode(Buffer.from(reserved.body.transaction, "base64"));
const message = getCompiledTransactionMessageDecoder().decode(messageBytes);
if (message.version !== "legacy" && message.version !== 0) fail("a legacy or v0 message", message.version);
const accounts = message.staticAccounts;
const at = (index: number): Address | string => accounts[index] ?? `lookup-table account ${index}`;
const payments = message.instructions
  .filter((ix) => TOKEN_PROGRAMS.has(at(ix.programAddressIndex)) && ix.data !== undefined)
  .flatMap((ix) => {
    const data = ix.data as Uint8Array;
    const ids = ix.accountIndices ?? [];
    const amount = new DataView(data.buffer, data.byteOffset + 1, 8).getBigUint64(0, true);
    if (data[0] === TRANSFER_CHECKED) return [{ amount, mint: at(ids[1]), to: at(ids[2]), from: at(ids[3]) }];
    if (data[0] === TRANSFER) return [{ amount, mint: "(not named)", to: at(ids[1]), from: at(ids[2]) }];
    return [];
  });
await cancel();
const signers = accounts.slice(0, message.header.numSignerAccounts);
console.log(`signers: ${signers.join(", ")}`);
for (const p of payments)
  console.log(
    `pays ${Number(p.amount) / 1e6} of ${p.mint} from ${p.from}'s account to token account ${p.to}`,
  );

const price = BigInt(Math.round(pack.price * 1_000_000));
const paid = payments.filter((p) => p.mint === USDC && p.from === wallet);
if (!signers.includes(wallet)) fail("the throwaway wallet is asked to sign", signers);
if (paid.length !== 1 || paid[0].amount !== price)
  fail(
    `one payment of ${pack.price} USDC from the wallet`,
    payments.map((p) => ({ ...p, amount: String(p.amount) })),
  );
console.log(
  `PASS  the wallet would approve ${pack.price} USDC to ${paid[0].to}, the account the server checked; hold cancelled`,
);
