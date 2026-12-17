// The operator board: Kasor's own private page for sales, pages and partner payouts. It runs on the operator's machine,
// never on the server, and listens on this machine only. It reads the server's record with CHECKOUT_RECORD_KEY, checks
// every row it would pay against the chain through its own RPC, and builds payout transactions the operator signs in
// the page with their own wallet: it holds no key.
//   KASOR_URL=<the Node server> CHECKOUT_RECORD_KEY_FILE=<file> BOARD_RPC_URL=<an RPC of the same network> \
//     NEXT_PUBLIC_NETWORK=devnet pnpm exec tsx scripts/operator-board.ts [--port 4750]
// BOARD_MIN_PAYOUT_USDC (default 1) is the least a wallet is paid in one round. BOARD_STATE_DIR (default
// ~/.local/state/kasor/operator-board/<network>) keeps the payouts sent, so one sent but not yet recorded is never
// paid again, and the rows already checked. A sent payout the chain does not show stays spoken for until the operator,
// having found no such transaction in an explorer after it expired, runs the board once with
// `--not-landed <signature>`: no RPC read proves a transaction absent. Linux only.

import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createSocketServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getBase58Decoder, getBase64Encoder } from "@solana/kit";
import { NETWORK, NETWORKS } from "../src/lib/config";
import { formatExact, parseUsdc, USDC_DECIMALS } from "../src/lib/money";
import { PACK_FEE_BPS } from "../src/server/checkout/fees";
import type { OperatorPage, OperatorSale } from "../src/server/checkout/operator";
import type { OwnerRipRecord, RipRecord } from "../src/server/checkout/routes";
import { BUYBACK_PAYERS } from "../src/server/checkout/runtime";
import { saleFromTransaction } from "../src/server/checkout/sale";
import { analyse, type Tally } from "../src/server/operator/analytics";
import { type ChainStatus, payoutFate } from "../src/server/operator/payoutFate";
import { buildPayout, signedPayout, usdcAccountOf } from "../src/server/operator/payoutTx";
import { inRounds, type Line, type Partner, payoutPlan } from "../src/server/operator/plan";
import { checkRow, repeated } from "../src/server/operator/verify";
import { jsonRpc } from "../src/server/purchases/clients";
import { READ_TX } from "../src/server/readTx";

const env = process.env;
const flag = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const PORT = Number(flag("port") ?? env.BOARD_PORT ?? 4750);
const KASOR_URL = env.KASOR_URL?.replace(/\/$/, "");
const KEY =
  env.CHECKOUT_RECORD_KEY ??
  (env.CHECKOUT_RECORD_KEY_FILE && readFileSync(env.CHECKOUT_RECORD_KEY_FILE, "utf8").trim());
const RPC_URL = env.BOARD_RPC_URL;
// A server behind the Worker answers only requests that carry the Worker's own secret, so the board carries it too.
const ORIGIN_AUTH = env.BOARD_ORIGIN_AUTH;
// One more address the page may be opened at: the HTTPS address a private network's proxy gives this machine.
const SHARED = env.BOARD_SHARED_ORIGIN ? new URL(env.BOARD_SHARED_ORIGIN) : undefined;
if (SHARED && (SHARED.protocol !== "https:" || SHARED.origin !== env.BOARD_SHARED_ORIGIN)) {
  console.error(
    "BOARD_SHARED_ORIGIN is an HTTPS origin with no path, such as https://laptop.example.ts.net:4753.",
  );
  process.exit(1);
}
if (!KASOR_URL || !KEY || !RPC_URL) {
  console.error("Set KASOR_URL, CHECKOUT_RECORD_KEY (or CHECKOUT_RECORD_KEY_FILE) and BOARD_RPC_URL.");
  process.exit(1);
}
const USDC_MINT = NETWORKS[NETWORK].usdcMint;
const MINIMUM = parseUsdc(env.BOARD_MIN_PAYOUT_USDC ?? "1");
const STATE = env.BOARD_STATE_DIR ?? join(homedir(), ".local/state/kasor/operator-board", NETWORK);
mkdirSync(STATE, { recursive: true, mode: 0o700 });
const SENT = join(STATE, "sent.jsonl");
const DEAD = join(STATE, "not-landed.json");
const CHECKED = join(STATE, "checked.json");

const rpc = jsonRpc(RPC_URL);
const chain = {
  status: async (signature: string) =>
    (
      await rpc<{ value: ChainStatus[] }>("getSignatureStatuses", [
        [signature],
        { searchTransactionHistory: true },
      ])
    ).value[0],
  finalizedHeight: async () => BigInt(await rpc<number>("getBlockHeight", [{ commitment: "finalized" }])),
};

// One board for one state folder: two would each plan from a journal the other is writing. The lock is a Linux abstract
// socket named after the folder: binding it is exclusive, and the kernel lets it go the moment its board exits.
await new Promise<void>((resolve) => {
  const name = createHash("sha256").update(realpathSync(STATE)).digest("hex").slice(0, 32);
  const lock = createSocketServer();
  lock.once("error", (error: NodeJS.ErrnoException) => {
    console.error(
      error.code === "EADDRINUSE"
        ? `Another operator board is using ${STATE}.`
        : `The board's lock: ${error.message}`,
    );
    process.exit(1);
  });
  lock.listen({ path: `\0kasor-operator-board-${name}` }, () => {
    lock.unref();
    resolve();
  });
});

/** Planning, building and sending run one at a time, so no round is built from a record another round is changing. */
let turn: Promise<unknown> = Promise.resolve();
const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
  const next = turn.then(work, work);
  turn = next.catch(() => undefined);
  return next;
};
const readJson = <T>(file: string, empty: T): T =>
  existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : empty;

type Sent = {
  signature: string;
  payer: string;
  lines: { wallet: string; amount: string }[];
  lastValidBlockHeight: string;
  at: number;
};
const sent = (): Sent[] =>
  existsSync(SENT)
    ? readFileSync(SENT, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Sent)
    : [];
const dead = new Set(readJson<string[]>(DEAD, []));
const markDead = (signature: string) => {
  dead.add(signature);
  writeFileSync(DEAD, JSON.stringify([...dead]));
};
const checked = new Set(readJson<string[]>(CHECKED, []));

const notLanded = flag("not-landed");
if (notLanded) {
  const payout = sent().find((s) => s.signature === notLanded);
  if (!payout) {
    console.error(`No payout sent from ${STATE} has the signature ${notLanded}.`);
    process.exit(1);
  }
  if (
    (await chain.finalizedHeight()) <= BigInt(payout.lastValidBlockHeight) ||
    (await chain.status(notLanded))
  ) {
    console.error("The chain shows this payout, or it can still land: nothing changed.");
    process.exit(1);
  }
  markDead(notLanded);
  console.log(`${notLanded} never landed: its wallets are paid again in the next round.`);
  process.exit(0);
}

async function kasor<T>(path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const response = await fetch(`${KASOR_URL}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${KEY}`,
      ...(ORIGIN_AUTH ? { "x-kasor-origin-auth": ORIGIN_AUTH } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  return { status: response.status, body: (await response.json().catch(() => ({}))) as T };
}

type RecordReply = {
  rips: RipRecord[];
  owed: Record<string, { rips: number; share: string }>;
  ownerRips: OwnerRipRecord[];
  payouts: { signature: string; payee: string; amount: string; recordedAt: number }[];
  paid: Record<string, string>;
};
type Feed = {
  sales: OperatorSale[];
  pages: OperatorPage[];
  blocked: { target: string; by: "setting" | "operator" }[];
};

const readTx = async (signature: string | null) =>
  signature ? saleFromTransaction(await rpc("getTransaction", [signature, READ_TX]), USDC_MINT) : undefined;

/** Each row checked against the chain, four at a time; a row that held once is not read again, as finalized history does not change. */
async function faultsOf(rows: OwnerRipRecord[]): Promise<Map<string, string>> {
  const faults = new Map<string, string>();
  for (const purchase of repeated(rows)) faults.set(purchase, "another row names the same payment or sale");
  const todo = rows.filter((r) => !faults.has(r.purchase));
  const keyOf = (r: OwnerRipRecord) =>
    [r.purchase, r.wallet, r.price, r.paymentSignature, r.saleSignature ?? ""].join(":");
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < todo.length) {
        const row = todo[next++];
        if (checked.has(keyOf(row))) continue;
        try {
          const result = checkRow(
            row,
            { payment: await readTx(row.paymentSignature), sale: await readTx(row.saleSignature) },
            BUYBACK_PAYERS[NETWORK],
          );
          if (result.ok) checked.add(keyOf(row));
          else faults.set(row.purchase, result.fault);
        } catch (error) {
          faults.set(
            row.purchase,
            `the chain could not be read (${error instanceof Error ? error.message : error})`,
          );
        }
      }
    }),
  );
  writeFileSync(CHECKED, JSON.stringify([...checked]));
  return faults;
}

/**
 * Payouts sent from this board the server has not recorded. One finalized is reported again; one that can never pay is
 * dropped; anything else stays open, and its wallets are not paid again. `reported` says the server's record changed.
 */
async function unsettled(recorded: Set<string>): Promise<{ open: Sent[]; reported: boolean }> {
  const open: Sent[] = [];
  let reported = false;
  for (const s of sent()) {
    if (recorded.has(s.signature) || dead.has(s.signature)) continue;
    const fate = await payoutFate(s.signature, chain);
    if (fate === "never") {
      markDead(s.signature);
      continue;
    }
    if (
      fate === "paid" &&
      (await kasor("/api/internal/checkout-payouts", { signature: s.signature })).status === 200
    ) {
      reported = true;
      continue;
    }
    open.push(s);
  }
  return { open, reported };
}

const sum = (values: bigint[]) => values.reduce((a, b) => a + b, 0n);
const tallies = (group: Record<string, Tally>) =>
  Object.entries(group).map(([key, t]) => ({
    key,
    packs: t.packs,
    volume: String(t.volume),
    sold: t.sold,
    soldFor: String(t.soldFor),
  }));

async function board(payer?: string) {
  const read = async () => {
    const [record, feed] = await Promise.all([
      kasor<RecordReply>("/api/internal/checkout-rips"),
      kasor<Feed>("/api/internal/operator"),
    ]);
    if (record.status !== 200 || feed.status !== 200)
      throw new Error(
        `Kasor's server answered ${record.status} and ${feed.status}: is the key this server's?`,
      );
    return { ...record.body, ...feed.body };
  };
  let now = await read();
  let settling = await unsettled(new Set(now.payouts.map((p) => p.signature)));
  // A payout just reported changed what the server has recorded as paid: plan from the record as it now stands.
  if (settling.reported) {
    now = await read();
    settling = await unsettled(new Set(now.payouts.map((p) => p.signature)));
  }
  const { ownerRips, payouts, paid, owed: owedApps, sales, pages, blocked } = now;
  const inFlight = settling.open;
  const faults = await faultsOf(ownerRips);
  const off = new Set(blocked.map((b) => b.target));
  const titles = new Map(pages.map((p) => [p.id, p]));
  /** A page is named by its title, or by its token's mint when its owner gave it none. */
  const nameOf = (id: string) => titles.get(id)?.title || titles.get(id)?.mint || id;
  const wallets = [...new Set([...ownerRips.map((r) => r.owner), ...Object.keys(paid)])];
  const accounts = await Promise.all(wallets.map((w) => usdcAccountOf(w, USDC_MINT)));
  const held = new Set<string>();
  for (let i = 0; i < accounts.length; i += 100) {
    const answer = await rpc<{ value: (unknown | null)[] }>("getMultipleAccounts", [
      accounts.slice(i, i + 100),
      { commitment: "confirmed", dataSlice: { offset: 0, length: 0 } },
    ]);
    for (const [at, account] of answer.value.entries()) if (account) held.add(wallets[i + at]);
  }
  const partners: (Partner & { pages: { id: string; title: string; rips: number; share: string }[] })[] =
    wallets.map((wallet) => {
      const rows = ownerRips.filter((r) => r.owner === wallet);
      const byPage = new Map<string, { rips: number; share: bigint }>();
      for (const r of rows) {
        const page = byPage.get(r.page) ?? { rips: 0, share: 0n };
        byPage.set(r.page, { rips: page.rips + 1, share: page.share + BigInt(r.share) });
      }
      return {
        wallet,
        owed: sum(rows.filter((r) => !faults.has(r.purchase)).map((r) => BigInt(r.share))),
        unverified: sum(rows.filter((r) => faults.has(r.purchase)).map((r) => BigInt(r.share))),
        paid: BigInt(paid[wallet] ?? 0),
        inFlight: sum(
          inFlight.flatMap((s) => s.lines.filter((l) => l.wallet === wallet).map((l) => BigInt(l.amount))),
        ),
        hasUsdcAccount: held.has(wallet),
        switchedOff:
          off.has(wallet) ||
          rows.some((r) => off.has(r.page)) ||
          pages.some((p) => p.owner === wallet && (off.has(p.id) || off.has(p.mint))),
        pages: [...byPage].map(([id, p]) => ({
          id,
          title: nameOf(id),
          rips: p.rips,
          share: String(p.share),
        })),
      };
    });
  const plan = payoutPlan(partners, { minimum: MINIMUM, payer });
  const analytics = analyse(sales, PACK_FEE_BPS);
  const view = {
    network: NETWORK,
    server: KASOR_URL,
    decimals: USDC_DECIMALS,
    minimum: String(MINIMUM),
    at: Date.now(),
    sales: {
      total: tallies({ all: analytics.total })[0],
      buyers: analytics.buyers,
      packFee: String(analytics.packFee),
      byDay: tallies(analytics.byDay),
      byPack: tallies(analytics.byPack),
      byChannel: tallies(analytics.byChannel),
      byPage: tallies(analytics.byPage).map((t) => ({ ...t, title: nameOf(t.key) })),
      byApp: tallies(analytics.byApp),
    },
    partners: partners.map((p) => ({
      ...p,
      owed: String(p.owed),
      unverified: String(p.unverified),
      paid: String(p.paid),
      inFlight: String(p.inFlight),
      toPay: String(plan.pay.find((l) => l.wallet === p.wallet)?.amount ?? 0n),
      skipped: plan.skipped.find((l) => l.wallet === p.wallet)?.why ?? null,
    })),
    apps: Object.entries(owedApps).map(([app, t]) => ({ app, rips: t.rips, share: t.share })),
    faults: ownerRips
      .filter((r) => faults.has(r.purchase))
      .map((r) => ({
        purchase: r.purchase,
        owner: r.owner,
        page: r.page,
        share: r.share,
        fault: faults.get(r.purchase),
      })),
    payouts,
    inFlight,
    pages: pages.map((p) => ({
      ...p,
      title: p.title || p.mint,
      off: [p.id, p.owner, p.mint].flatMap((t) => blocked.filter((b) => b.target === t)),
    })),
    totals: {
      owed: String(sum(partners.map((p) => p.owed))),
      paid: String(sum(partners.map((p) => p.paid))),
      toPay: String(sum(plan.pay.map((l) => l.amount))),
    },
  };
  return { view, plan };
}

type Built = { messageBytes: Uint8Array; payer: string; lines: Line[]; lastValidBlockHeight: bigint };
/** Only the newest round built can be sent: building again forgets the one before, so two rounds never pay one debt. */
let built = new Map<string, Built>();

async function build(payer: string) {
  const { plan } = await board(payer);
  if (plan.pay.length === 0) return { rounds: [] };
  const total = sum(plan.pay.map((l) => l.amount));
  const balance = await rpc<{ value: { amount: string } } | null>("getTokenAccountBalance", [
    await usdcAccountOf(payer, USDC_MINT),
    { commitment: "confirmed" },
  ]).catch(() => null);
  if (BigInt(balance?.value.amount ?? 0) < total)
    return {
      error: `This wallet holds ${formatExact(BigInt(balance?.value.amount ?? 0))} and the round pays ${formatExact(total)}.`,
    };
  const { value: latest } = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>(
    "getLatestBlockhash",
    [{ commitment: "confirmed" }],
  );
  built = new Map();
  const rounds = [];
  for (const [i, lines] of inRounds(plan.pay).entries()) {
    const tx = await buildPayout({
      payer,
      lines,
      usdcMint: USDC_MINT,
      decimals: USDC_DECIMALS,
      blockhash: latest.blockhash,
      lastValidBlockHeight: BigInt(latest.lastValidBlockHeight),
    });
    const id = `${latest.blockhash}-${i}`;
    built.set(id, {
      messageBytes: new Uint8Array(tx.messageBytes),
      payer,
      lines,
      lastValidBlockHeight: BigInt(latest.lastValidBlockHeight),
    });
    rounds.push({
      id,
      wire: tx.wire,
      lines: lines.map((l) => ({ wallet: l.wallet, amount: String(l.amount) })),
    });
  }
  return { rounds };
}

async function send(id: string, signedBase64: string) {
  const round = built.get(id);
  if (!round) return { error: "This round was replaced by a newer one. Build it again." };
  const wire = new Uint8Array(getBase64Encoder().encode(signedBase64));
  const signatureBytes = signedPayout(wire, round.messageBytes, round.payer);
  if (!signatureBytes)
    return { error: "The wallet did not sign the round as it was built. Nothing was sent." };
  built.delete(id);
  const signature = getBase58Decoder().decode(signatureBytes);
  // The round is sent only if the record, read again now, still owes every wallet in it exactly this: a page switched
  // off, a payout recorded or another round sent since it was built stops it here.
  const { plan } = await board(round.payer);
  const still = new Map(plan.pay.map((l) => [l.wallet, l.amount]));
  if (round.lines.some((l) => still.get(l.wallet) !== l.amount))
    return { error: "What is owed changed since this round was built. Nothing was sent; build it again." };
  const entry: Sent = {
    signature,
    payer: round.payer,
    lines: round.lines.map((l) => ({ wallet: l.wallet, amount: String(l.amount) })),
    lastValidBlockHeight: String(round.lastValidBlockHeight),
    at: Date.now(),
  };
  // Written and flushed to the disk before it is sent: a round whose answer is lost, or sent just before the machine
  // stops, is still known and is not paid again.
  const journal = openSync(SENT, "a", 0o600);
  writeSync(journal, `${JSON.stringify(entry)}\n`);
  fsyncSync(journal);
  closeSync(journal);
  const folder = openSync(STATE, "r");
  fsyncSync(folder);
  closeSync(folder);
  try {
    await rpc("sendTransaction", [signedBase64, { encoding: "base64", preflightCommitment: "confirmed" }]);
  } catch (error) {
    return {
      signature,
      error: `The send was refused or its answer lost (${error instanceof Error ? error.message : error}). These wallets stay spoken for until the chain shows it, or until you find no such transaction in an explorer after it expired and run the board once with --not-landed ${signature}.`,
    };
  }
  for (let look = 0; look < 60; look++) {
    const fate = await payoutFate(signature, chain).catch(() => "open" as const);
    if (fate === "never") {
      markDead(signature);
      return { signature, error: "It failed on chain. Nothing was paid; build the round again." };
    }
    if (fate === "paid") {
      const reported = await kasor("/api/internal/checkout-payouts", { signature });
      if (reported.status === 200) return { signature, state: "paid and recorded" };
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return {
    signature,
    state:
      "sent and not yet finalized: the board records it once it is (refresh). If an explorer never finds it, see On their way.",
  };
}

const page = join(dirname(fileURLToPath(import.meta.url)), "operator-board.html");
const body = (request: IncomingMessage) =>
  new Promise<Record<string, unknown>>((resolve) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
      if (text.length > 100_000) request.destroy();
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(text) as Record<string, unknown>);
      } catch {
        resolve({});
      }
    });
  });
const answer = (response: ServerResponse, status: number, value: unknown) => {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
};

/** Only the board's own page may ask: another site open in the same browser, or a name pointed at this address, is refused. */
const ownPage = (request: IncomingMessage) => {
  const origins = [
    `http://localhost:${PORT}`,
    `http://127.0.0.1:${PORT}`,
    ...(SHARED ? [SHARED.origin] : []),
  ];
  const origin = request.headers.origin;
  return (
    origins.some((o) => new URL(o).host === request.headers.host) &&
    (origin === undefined || origins.includes(origin))
  );
};

createServer(async (request, response) => {
  try {
    if (!ownPage(request)) return answer(response, 403, { error: "This board answers only its own page." });
    const url = new URL(request.url ?? "/", `http://localhost:${PORT}`);
    if (request.method === "GET" && url.pathname === "/") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return response.end(readFileSync(page));
    }
    if (request.method === "GET" && url.pathname === "/api/board")
      return answer(response, 200, (await inTurn(() => board())).view);
    if (request.method !== "POST" || request.headers["content-type"] !== "application/json")
      return answer(response, 404, { error: "Not found." });
    const asked = await body(request);
    if (url.pathname === "/api/payout/build" && typeof asked.payer === "string")
      return answer(response, 200, await inTurn(() => build(asked.payer as string)));
    if (
      url.pathname === "/api/payout/send" &&
      typeof asked.id === "string" &&
      typeof asked.signed === "string"
    )
      return answer(response, 200, await inTurn(() => send(asked.id as string, asked.signed as string)));
    if (
      url.pathname === "/api/switch" &&
      typeof asked.target === "string" &&
      typeof asked.blocked === "boolean"
    ) {
      const switched = await inTurn(() =>
        kasor("/api/internal/operator", { target: asked.target, blocked: asked.blocked }),
      );
      return answer(response, switched.status, switched.status === 200 ? { ok: true } : switched.body);
    }
    return answer(response, 404, { error: "Not found." });
  } catch (error) {
    answer(response, 502, { error: error instanceof Error ? error.message : String(error) });
  }
}).listen(PORT, "127.0.0.1", () => console.log(`operator board (${NETWORK}): http://localhost:${PORT}`));
