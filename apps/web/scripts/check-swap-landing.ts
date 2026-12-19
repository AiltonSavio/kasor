// Mainnet, read-only: does a token payment's swap land, and if not, why. For a public holder of each token it quotes
// the gap the way the press does (`quoteSwap`), builds the swap with Jupiter, and runs it on the chain unsigned at
// several delays after the quote, twice each time: as built (1% price limit), and with a wide limit, which shows how far
// the price it ran at was from the quote. Nothing is signed or sent. `EVERY_ROUTE=1` asks every route, Raydium CLMM
// included, as the payment did before it was left out.
//   [MAINNET_RPC_URL=<a mainnet RPC>] [RUNS=5] [DELAYS=0,4,10] [ONLY=two] [EVERY_ROUTE=1] NEXT_PUBLIC_NETWORK=mainnet \
//     pnpm exec tsx scripts/check-swap-landing.ts
import { address, getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { JUPITER_SWAP, jupiterGet, quoteSwap, type SwapQuote, swapTransaction } from "../src/lib/tokenSwap";

const RPC = process.env.MAINNET_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SHORT = 25_000_000n;
const HOLDERS: [string, string, string][] = [
  [
    "Fartcoin",
    "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    "Bb7H8QK6CQsmkfrcA5vULesS1RmegWosgkrrYyd1UEpv",
  ],
  ["TWO", "7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump", "2FzvoBDxMa6Za2mhiduW81JiCvnutMEdK4L2BnA7ZJNc"],
];
const RUNS = Number(process.env.RUNS ?? 5);
const DELAYS = (process.env.DELAYS ?? "0,4,10").split(",").map(Number);
const everyRoute = process.env.EVERY_ROUTE === "1";
const only = process.env.ONLY?.toLowerCase();
const WIDE_BPS = 3000;

// biome-ignore lint/suspicious/noExplicitAny: loose JSON from the RPC
async function rpc(method: string, params: unknown): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = (await res.json().catch(() => ({}))) as { result?: unknown; error?: { code?: number } };
    if ((res.status === 429 || body.error?.code === 429) && attempt < 6) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
    return body.result;
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function ata(owner: string, mint: string) {
  const info = await rpc("getAccountInfo", [
    mint,
    { encoding: "base64", dataSlice: { offset: 0, length: 0 } },
  ]);
  const [account] = await findAssociatedTokenPda({
    owner: address(owner),
    mint: address(mint),
    tokenProgram: address(info?.value?.owner ?? TOKEN_PROGRAM_ADDRESS),
  });
  return account;
}
const amountOf = (a: { data: [string, string] } | null) => {
  const b = Buffer.from(a?.data[0] ?? "", "base64");
  return b.length >= 72 ? b.readBigUInt64LE(64) : 0n;
};

/** The compute unit limit a built transaction asks for. */
function unitLimit(tx: Uint8Array) {
  const m = getCompiledTransactionMessageDecoder().decode(getTransactionDecoder().decode(tx).messageBytes);
  if (!("instructions" in m)) return undefined;
  for (const ix of m.instructions) {
    const program = m.staticAccounts[ix.programAddressIndex];
    if (program === "ComputeBudget111111111111111111111111111111" && ix.data?.[0] === 2)
      return Buffer.from(ix.data).readUInt32LE(1);
  }
  return undefined;
}

async function simulate(tx: Uint8Array, watched: string[]) {
  const before = await rpc("getMultipleAccounts", [watched, { encoding: "base64", commitment: "processed" }]);
  const run = await rpc("simulateTransaction", [
    Buffer.from(tx).toString("base64"),
    {
      encoding: "base64",
      sigVerify: false,
      replaceRecentBlockhash: true,
      commitment: "processed",
      accounts: { encoding: "base64", addresses: watched },
    },
  ]);
  const err = run.value.err;
  const logs: string[] = run.value.logs ?? [];
  const code = logs
    .find((l) => /custom program error|exceeded CUs/.test(l))
    ?.replace(/^Program (\w{4})\w+ /, "$1… ");
  const change = watched.map((_, i) =>
    err ? 0n : amountOf(run.value.accounts?.[i] ?? null) - amountOf(before.value[i] ?? null),
  );
  return { err, code, units: run.value.unitsConsumed as number, change, slot: run.context.slot as number };
}

const widened = (q: SwapQuote): SwapQuote => {
  const raw = { ...(q.raw as Record<string, string | number>) };
  const exactOut = q.mode === "ExactOut";
  const estimate = BigInt(exactOut ? (raw.inAmount as string) : (raw.outAmount as string));
  raw.slippageBps = WIDE_BPS;
  raw.otherAmountThreshold = (
    exactOut ? (estimate * BigInt(10000 + WIDE_BPS)) / 10000n : (estimate * BigInt(10000 - WIDE_BPS)) / 10000n
  ).toString();
  return { ...q, raw };
};

for (const [name, mint, holder] of HOLDERS) {
  if (only && !name.toLowerCase().includes(only)) continue;
  const tokenAta = await ata(holder, mint);
  const usdcAta = await ata(holder, USDC);
  const held = amountOf((await rpc("getAccountInfo", [tokenAta, { encoding: "base64" }])).value);
  console.log(`\n${name}: holder ${holder.slice(0, 4)}…, holds ${held}`);
  const landed = new Map<number, [ok: number, runs: number]>(DELAYS.map((d) => [d, [0, 0]]));
  for (let run = 1; run <= RUNS; run++) {
    // The CoinGecko estimate the sheet would pass: here the reverse quote's amount, which is close enough.
    const reverse = await fetch(
      `${JUPITER_SWAP}/quote?inputMint=${USDC}&outputMint=${mint}&amount=${SHORT}&swapMode=ExactIn&slippageBps=100`,
    ).then((r) => r.json() as Promise<{ outAmount: string }>);
    const quote = await quoteSwap(
      { inputMint: mint, spendable: held, short: SHORT, estimate: BigInt(reverse.outAmount) },
      (url) => jupiterGet(everyRoute ? url.replace(/&excludeDexes=[^&]*/, "") : url),
    );
    const quotedAt = Date.now();
    const raw = quote.raw as {
      inAmount: string;
      outAmount: string;
      routePlan: { swapInfo: { label: string; ammKey: string } }[];
    };
    const [narrow, wide] = await Promise.all([
      swapTransaction(quote, address(holder)),
      swapTransaction(widened(quote), address(holder)),
    ]);
    const route = raw.routePlan.map((s) => `${s.swapInfo.label}(${s.swapInfo.ammKey.slice(0, 4)})`).join(">");
    console.log(
      `  run ${run}: ${quote.mode} via ${route}, quoted ${raw.inAmount} in -> ${raw.outAmount} out, ${narrow.transaction.length} bytes, compute limit ${unitLimit(narrow.transaction)}`,
    );
    for (const delay of DELAYS) {
      const wait = quotedAt + delay * 1000 - Date.now();
      if (wait > 0) await sleep(wait);
      const [n, w] = await Promise.all([
        simulate(narrow.transaction, [tokenAta, usdcAta]),
        simulate(wide.transaction, [tokenAta, usdcAta]),
      ]);
      const [spent, got] = [-(w.change[0] ?? 0n), w.change[1] ?? 0n];
      const count = landed.get(delay) ?? [0, 0];
      landed.set(delay, [count[0] + (n.err ? 0 : 1), count[1] + 1]);
      const move =
        quote.mode === "ExactOut"
          ? Number(spent - BigInt(raw.inAmount)) / Number(raw.inAmount)
          : Number(BigInt(raw.outAmount) - got) / Number(raw.outAmount);
      console.log(
        `    +${((Date.now() - quotedAt) / 1000).toFixed(1)}s  1% limit: ${n.err ? `FAIL ${n.code ?? JSON.stringify(n.err)}` : "ok"} (${n.units} units, slot ${n.slot})` +
          `  | wide: ${w.err ? `FAIL ${w.code ?? JSON.stringify(w.err)}` : `spent ${spent} got ${got}, moved ${(move * 100).toFixed(2)}% against her`} (${w.units} units, slot ${w.slot})`,
      );
    }
  }
  console.log(
    `  ${name}${everyRoute ? ", every route" : ""}: landed at the 1% limit ` +
      [...landed].map(([d, [ok, runs]]) => `${ok} of ${runs} at +${d}s`).join(", "),
  );
}
