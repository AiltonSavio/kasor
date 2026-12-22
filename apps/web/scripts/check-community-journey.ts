// The community journey on devnet, with two Players in two separate browsers and a fresh demo wallet each. Every step
// starts on the token's own page, presses what a Player presses, and then checks the room against the chain: Entries,
// orders, the draw, each Card's owner, the receipts on both screens and the weekly totals.
//   BASE_URL=https://beta.kasor.app KEYS_DIR=<private folder> OUT_DIR=<folder for the evidence> \
//     DEVNET_RPC_URL=<an RPC that answers getAsset> STEP=friends pnpm exec tsx scripts/check-community-journey.ts
// STEP, one run each, in this order:
//   friends  Ana invites Ben to BONK's room. Her browser is closed once both have paid, and opened again at the end.
//   public   Ana from BONK's page and Ben from WIF's find each other.
//   again    Both press Play again on the result of `public`.
//   back     Ana opens a private room and takes her Entry back.
//   split    On a local server running the Split lane, with PACK=pokemon_50 on a page that offers Split: Ana opens a
//            two-Answer Split from Games and Ben takes the other Answer. WIF's page must not offer it.
//   alone    Cat opens a private room that nobody joins. It ends here; run `alone-end` 31 minutes later.
// The wallets' keys stay in KEYS_DIR and are never printed. It spends test USDC and marks its rooms as test traffic.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  decodeRoom,
  fetchSplitConfig,
  findSlotUsdcAddress,
  findSplitConfigPda,
  ROOM_KIND_FUNDED,
  readAssignmentProof,
} from "@kasor/sdk";
import { type Address, address, createSolanaRpc } from "@solana/kit";
import { NETWORKS } from "../src/lib/config";
import type { Week } from "../src/lib/games/board";
import type { ResultAnswer } from "../src/lib/games/result";
import type { RoomResult } from "../src/lib/games/rooms";
import { formatShareDollars } from "../src/lib/money";
import type { SplitSummary } from "../src/lib/packSplit/types";
import { gamesPath, mintPath, resultPath, roomPath } from "../src/lib/routes";
import { roomAccounts, roomRpc, tokenBalance } from "../src/server/rooms/chain";
import {
  connectDemoWallet,
  openTab,
  requireBaseUrl,
  STORIES_SEEN,
  setPhoneMetrics,
  sleep,
  startChromium,
} from "./cdp.mjs";
import { type RoomFacts, roomChecks } from "./journey-evidence";
import { chainEvidence } from "./split-evidence";

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const PACK = process.env.PACK ?? "eionepiece_25";
const { origin, hostname } = new URL(requireBaseUrl(process.env.BASE_URL));
// It spends devnet funds: never the judges' site.
assert(["localhost", "beta.kasor.app"].includes(hostname), `Not a test server: ${hostname}`);
function required(name: string) {
  const value = process.env[name];
  assert(value, `${name} is missing`);
  return value;
}
const [keys, out, step] = [required("KEYS_DIR"), required("OUT_DIR"), required("STEP")];
mkdirSync(keys, { recursive: true, mode: 0o700 });
mkdirSync(out, { recursive: true });
const rpcUrl = required("DEVNET_RPC_URL");
const rpc = roomRpc(rpcUrl);
const usdcMint = address(NETWORKS.devnet.usdcMint);
const statePath = join(keys, "rooms.json");
const rooms: Record<string, { id: string; wallets: string[]; before: string[] }> = existsSync(statePath)
  ? JSON.parse(readFileSync(statePath, "utf8"))
  : {};
function keep(name: string, room: { id: string; wallets: string[]; before: bigint[] }) {
  rooms[name] = { ...room, before: room.before.map(String) };
  writeFileSync(statePath, JSON.stringify(rooms), { mode: 0o600 });
}
const say = (...words: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...words);
const get = async <T>(path: string): Promise<T> => {
  const res = await fetch(origin + path, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
  assert(res.ok, `${path} answered ${res.status}`);
  return res.json() as Promise<T>;
};
const read = (id: string) => get<RoomResult>(`/api/rooms?id=${id}`);
async function until<T>(what: string, ask: () => Promise<T | undefined | false>, ms = 120_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(1500)) {
    const found = await ask().catch(() => undefined);
    if (found) return found;
  }
  throw new Error(`Timed out: ${what}`);
}
async function usdcOf(wallets: string[]) {
  const accounts = await Promise.all(wallets.map((w) => findSlotUsdcAddress(address(w), usdcMint)));
  return (await roomAccounts(rpc, accounts)).map((a) => tokenBalance(a, usdcMint));
}
const standings = async () =>
  Object.fromEntries((await get<Week>("/api/games/board")).rows.map((r) => [r.mint, r.total]));

const control = (text: string) =>
  `[...document.querySelectorAll("button, a")].find((e) => e.offsetParent !== null && !e.disabled && e.textContent.replace(/\\s+/g, " ").includes(${JSON.stringify(text)}))`;
const says = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;

/** One Player's own browser. The same name comes back with the same wallet, in a new and empty browser. */
async function player(name: "ana" | "ben" | "cat") {
  const chrome = await startChromium({ name: `journey-${name}` });
  const tab = await openTab(chrome.cdpUrl, "about:blank");
  if (name === "ben")
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
  else await setPhoneMetrics(tab);
  const file = join(keys, `${name}.json`);
  const seed = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  const wallet = seed
    ? `if (!localStorage.getItem("kasor:demo-wallet")) { localStorage.setItem("kasor:demo-wallet", ${JSON.stringify(seed)}); localStorage.setItem("kasor:wallet", "demo"); }`
    : "";
  await tab.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `if (location.origin === ${JSON.stringify(origin)}) { ${STORIES_SEEN} localStorage.setItem("kasor:test-traffic", "1"); ${wallet} }`,
  });
  const see = async (expression: string, what: string, ms = 60_000) => {
    if (await tab.waitFor(`Boolean(${expression})`, ms)) return;
    await tab.shot(join(out, `${step}-failed-${name}.png`));
    throw new Error(
      `${name} never saw ${what} at ${await tab.js("location.pathname")}:\n${await tab.js("document.body.innerText.slice(0, 700)")}`,
    );
  };
  const go = async (path: string) => {
    await tab.send("Page.navigate", { url: new URL(path, origin).href });
    await sleep(500);
    await see(
      `location.origin === ${JSON.stringify(origin)} && document.readyState === "complete"`,
      "the page load",
    );
  };
  const press = async (text: string, ms?: number) => {
    await see(control(text), text, ms);
    await tab.js(`(${control(text)}).click()`);
  };
  const connected = async () => {
    if (seed) await see(`document.querySelector(".account-menu")`, "the wallet connected");
    else {
      await connectDemoWallet(tab);
      const made = await tab.js(`localStorage.getItem("kasor:demo-wallet")`);
      writeFileSync(file, made, { mode: 0o600 });
    }
    return (await tab.js(`localStorage.getItem("kasor:demo-wallet-address")`)) as string;
  };
  /** From the token's page to the lobby, as a Player arrives. */
  const lobby = async (mint: string) => {
    await go(`${mintPath(mint)}?pack=${PACK}`);
    const own = await connected();
    await press("Play together");
    await press("Start a room");
    await see(control("Invite a friend for"), "the lobby");
    return own;
  };
  const receipts = async () => {
    await press("Receipts and proof");
    const rows = `[...document.querySelectorAll('dialog[open] a[href*="/tx/"]')].map((a) => a.href)`;
    await see(`${rows}.length`, "receipts");
    const links = (await tab.js(rows)) as string[];
    await tab.js(`document.querySelector("dialog[open] .dialog-x").click()`);
    return links.map((href) => new URL(href).pathname.split("/").at(-1) as string);
  };
  const roomId = async () => {
    const id = `new URLSearchParams(location.search).get("id")`;
    await see(id, "the room's address");
    return (await tab.js(id)) as string;
  };
  const shot = (what: string) => tab.shot(join(out, `${step}-${what}-${name}.png`));
  return { name, tab, see, go, press, connected, lobby, receipts, roomId, shot, close: chrome.stop };
}
type Player = Awaited<ReturnType<typeof player>>;

/** The invitation, taken from what Share hands over. It is used here and never printed. */
async function invitation({ tab, press, see }: Player) {
  await tab.js(
    `(() => { window.__link = ""; navigator.share = undefined; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { window.__link = t; } } }); })()`,
  );
  await press("Share invite");
  await see("window.__link", "the invitation");
  return (await tab.js("window.__link")) as string;
}
async function funded(wallets: string[]) {
  return until("the starter funds", async () => {
    const held = await usdcOf(wallets);
    return held.every((b) => b >= 37_500_000n) && held;
  });
}
const bothPaid = (id: string) =>
  until("both Entries", async () => {
    const { play } = await read(id);
    return play?.entries.every((e) => e === "paid") && play.stage;
  });

type ParsedTx = {
  blockTime: number;
  meta: { err: unknown; preTokenBalances: Balance[]; postTokenBalances: Balance[] };
  transaction: { message: { accountKeys: { pubkey: string }[] } };
};
type Balance = { accountIndex: number; mint: string; owner: string; uiTokenAmount: { amount: string } };
async function transaction(what: string, signature: string) {
  const tx = await until(`${what} to be final`, async () => {
    const config = { encoding: "jsonParsed", commitment: "finalized", maxSupportedTransactionVersion: 0 };
    return (await rpc("getTransaction", [signature, config])) as ParsedTx | undefined;
  });
  const usdc: Record<string, bigint> = {};
  for (const [sign, balances] of [
    [-1n, tx.meta.preTokenBalances],
    [1n, tx.meta.postTokenBalances],
  ] as const)
    for (const b of balances) {
      if (b.mint !== usdcMint) continue;
      const amount = sign * BigInt(b.uiTokenAmount.amount);
      // Named by its owner and by the account, since a treasury may be known by either.
      for (const key of [b.owner, tx.transaction.message.accountKeys[b.accountIndex].pubkey])
        usdc[key] = (usdc[key] ?? 0n) + amount;
    }
  const at = new Date(tx.blockTime * 1000).toISOString();
  return { what, signature, at, finalized: true, failed: tx.meta.err !== null, usdc };
}

/** Who holds a Card: asked again for a minute while it is not `expected`, and then whoever it is. */
async function ownerOf(card: string, expected: string) {
  let owner = "";
  for (const end = Date.now() + 60_000; owner !== expected && Date.now() < end; ) {
    if (owner) await sleep(5000);
    owner = ((await rpc("getAsset", { id: card })) as { ownership: { owner: string } }).ownership.owner;
  }
  return owner;
}

const pair = <T>(list: T[]) => {
  assert.equal(list.length, 2);
  return list as [T, T];
};
const plain = (value: unknown) =>
  JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2);

/** Checks a finished room and writes its evidence. Both Players are on the room's page. */
async function check(
  name: string,
  id: string,
  before: bigint[],
  opening: Record<string, number>,
  both: Player[],
) {
  const { room, play } = await read(id);
  assert(room && play?.stage === "finished" && play.proof, "The room has not finished");
  const result = await until("the score", async () => {
    const answer = (await get<ResultAnswer>(`/api/rooms?result=${id}`)).result;
    return answer?.delta?.state === "scored" && answer;
  });
  const [totals, proof, account, history] = await Promise.all([
    standings(),
    readAssignmentProof(createSolanaRpc(rpcUrl), Uint8Array.from(Buffer.from(id, "hex")), ROOM_KIND_FUNDED),
    roomAccounts(rpc, [address(play.room)]),
    rpc("getSignaturesForAddress", [play.room, { limit: 100, commitment: "finalized" }]) as Promise<
      { signature: string; err: unknown }[]
    >,
  ]);
  assert(proof && account[0], "The room is not on the chain");
  const onChain = decodeRoom(Buffer.from(account[0].data[0], "base64"));
  const vault = onChain.parties.vaultTreasury;
  const named = new Map(play.receipts.map((r) => [r.signature, r.what]));
  const read1 = await Promise.all(
    [...new Set([...named.keys(), ...history.filter((h) => !h.err).map((h) => h.signature)])].map((s) =>
      transaction(named.get(s) ?? "other", s),
    ),
  );
  // A purchase the site did not name still counts as one.
  const transactions = read1.map((t) => {
    const at = t.what === "other" ? onChain.packs.findIndex((p) => p.price === t.usdc[vault]) : -1;
    return at < 0 ? t : { ...t, what: `pay${at}` };
  });
  const seats = pair(room.seats);
  const packs = await Promise.all(
    play.packs.map(async ({ order, seat, card }, i) => {
      assert(order && seat !== undefined && card, "A Pack has no Card");
      const cents = result.pulls.find((p) => p.pack === i)?.cents;
      assert(cents != null, "A Card has no verified value");
      // The index that answers for compressed Cards can run behind the chain.
      const owner = await ownerOf(card.address, room.seats[seat].player);
      return { order, seat, card: card.address, name: card.name, cents, owner };
    }),
  );
  const facts: RoomFacts = {
    entry: BigInt(room.terms.entry),
    prices: pair(onChain.packs.map((p) => p.price)),
    seats,
    before: pair(before),
    after: pair(await usdcOf(seats.map((s) => s.player))),
    packs: pair(packs),
    proof: {
      verified: proof.verified,
      seats: pair(onChain.packs.map((p) => proof.assignments?.findIndex((a) => a.code === p.code) ?? -1)),
    },
    transactions: transactions.filter((t) => t.what !== "other"),
    vault,
    shown: pair(await Promise.all(both.map((p) => p.receipts()))),
    added: Object.fromEntries((result.delta?.rows ?? []).map((r) => [r.mint, r.added])),
    totals: { before: opening, after: totals },
  };
  const checks = roomChecks(facts);
  await Promise.all(both.map((p) => p.shot("room")));
  await Promise.all(
    both.map(async (p, seat) => {
      await p.go(resultPath(id, seat));
      const cents = packs.find((pack) => pack.seat === seat)?.cents;
      assert(cents !== undefined, "A Seat has no Card");
      const value = formatShareDollars(BigInt(cents) * 10_000n).replace(/\.00$/, "");
      await p.see(says("You got"), "their result");
      await p.see(
        `document.querySelector(".result-value")?.textContent === ${JSON.stringify(value)}`,
        "their Card's value",
      );
      await p.shot("result");
    }),
  );
  const evidence = {
    step: name,
    site: origin,
    room: id,
    account: play.room,

    result: `${origin}${resultPath(id)}`,
    checks,
    ...facts,
    proof: { address: play.proof, ...facts.proof, checks: proof.checks },
    others: transactions.filter((t) => t.what === "other"),
  };
  writeFileSync(join(out, `${step}.json`), plain(evidence));
  for (const c of checks) say(c.ok ? "PASS" : "FAIL", c.name, c.detail);
  if (checks.some((c) => !c.ok)) process.exitCode = 1;
  return facts;
}
const finished = (id: string) =>
  until("both Cards delivered", async () => (await read(id)).play?.stage === "finished", 180_000);
const settled = (p: Player) => p.see(says("now in your wallet"), "the Card in their wallet", 60_000);

async function friends() {
  const [ana, ben] = await Promise.all([player("ana"), player("ben")]);
  const opening = await standings();
  const wallet = await ana.lobby(BONK);
  const [held] = await funded([wallet]);
  await ana.press("Invite a friend for");
  await ana.see(control("Share invite"), "the way to share", 40_000);
  const [id, link] = [await ana.roomId(), await invitation(ana)];
  await ben.go(link);
  const other = await ben.connected();
  const [benHeld] = await funded([other]);
  await ben.shot("invited");
  await ben.press("Join for");
  const stage = await bothPaid(id);
  ana.close();
  say("both paid, Ana's browser closed while the room was", stage);
  await finished(id);
  await settled(ben);
  const back = await player("ana");
  await back.go(roomPath(BONK, PACK, id));
  await settled(back);
  keep("friends", { id, wallets: [wallet, other], before: [held, benHeld] });
  const facts = await check("friends", id, [held, benHeld], opening, [back, ben]);
  // Coming back again pays nothing and scores nothing.
  await Promise.all([back.go(roomPath(BONK, PACK, id)), ben.go(resultPath(id, 1))]);
  await settled(back);
  await sleep(3000);
  assert.deepEqual(await usdcOf([wallet, other]), facts.after);
  const again = (await get<ResultAnswer>(`/api/rooms?result=${id}`)).result?.delta;
  assert.deepEqual(Object.fromEntries(again?.rows.map((r) => [r.mint, r.added]) ?? []), facts.added);
  assert.deepEqual((await standings())[BONK], facts.totals.after[BONK]);
  say("PASS opening the room and its result again cost nothing and scored nothing");
}
async function publicMatch() {
  const [ana, ben] = await Promise.all([player("ana"), player("ben")]);
  const opening = await standings();
  const wallets = await Promise.all([ana.lobby(BONK), ben.lobby(WIF)]);
  const before = await funded(wallets);
  await ana.press("Find a Player for");
  await ana.see(says("Finding a Player"), "the queue", 40_000);
  await ben.press("Find a Player for");
  const id = await ben.roomId();
  assert.equal(await ana.roomId(), id, "They were not matched with each other");
  await bothPaid(id);
  await finished(id);
  await Promise.all([settled(ana), settled(ben)]);
  keep("public", { id, wallets, before });
  await check("public", id, before, opening, [ana, ben]);
}

async function again() {
  const last = rooms.public;
  assert(last, "Run STEP=public first");
  const [ana, ben] = await Promise.all([player("ana"), player("ben")]);
  const opening = await standings();
  await Promise.all([ana, ben].map((p, seat) => p.go(resultPath(last.id, seat))));
  const before = await funded(last.wallets);
  await ana.press("Play again");
  await ana.see(control("Play again for"), "the price of another game");
  assert.deepEqual(await usdcOf(last.wallets), before, "Looking at another game cost something");
  await ana.press("Play again for");
  await ana.see(control("Share invite"), "the way to share", 40_000);
  await ben.press("Play again");
  await ben.press("Play again for", 60_000);
  const id = await ben.roomId();
  assert.notEqual(id, last.id, "The rematch reused the room");
  await bothPaid(id);
  await finished(id);
  await Promise.all([settled(ana), settled(ben)]);
  const { room } = await read(id);
  assert.deepEqual(
    last.wallets.map((w) => room?.seats.find((s) => s.player === w)?.mint),
    [BONK, WIF],
    "A Player changed token",
  );
  keep("again", { id, wallets: last.wallets, before });
  await check("again", id, before, opening, [ana, ben]);
}

/** Ana opens a two-Answer Split from Games and Ben takes the other Answer. */
async function playSplit(ana: Player, ben: Player) {
  await ben.go(gamesPath(WIF, PACK));
  const other = await ben.connected();
  await ana.go(gamesPath(BONK, PACK));
  await funded([await ana.connected(), other]);
  const offered = `document.querySelector('[data-game="split"][data-state="available"] a')`;
  await ana.see(offered, "Split in Games");
  await ana.tab.js(`${offered}.click()`);
  await ana.see(`document.querySelector(".split-question select")`, "the questions");
  await ana.tab.js(
    `(() => { const s = document.querySelector(".split-question select"); const o = [...s.options].find((x) => x.textContent.includes("Single or dual")); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, o.value); s.dispatchEvent(new Event("change", { bubbles: true })); })()`,
  );
  await ana.press("Single type");
  await ana.press("Take Single");
  const link = await invitation(ana);
  await ben.go(link);
  const seat = `document.querySelector('button.split-seat[aria-label^="Take "]:not(:disabled)')`;
  await ben.see(seat, "the other Answer");
  await ben.shot("invited");
  await ben.tab.js(`(${seat}).click()`);
  return new URL(link).pathname.split("/").at(-1) as string;
}
/** Checked with the same chain evidence as `pack-split-devnet.ts`. SPLIT=<address> checks one already played. */
async function split() {
  const [ana, ben] = await Promise.all([player("ana"), player("ben")]);
  await ben.go(gamesPath(WIF, PACK));
  // The page's own words once it has read WIF's design, not the state it starts in.
  await ben.see(
    `document.querySelector('[data-game="split"] .games-state')?.textContent === "Off on this page"`,
    "Split off for WIF",
  );
  await ben.shot("shut-for-wif");
  // A Split's server keeps its own Leaderboard. One already played has to be the only game on it.
  const opening = process.env.SPLIT ? {} : await standings();
  const account = process.env.SPLIT ?? (await playSplit(ana, ben));
  say("split", account);
  const done = await until("the Split to finish", async () => {
    const { split: s } = await get<{ split: SplitSummary }>(`/api/split/${account}`);
    return s.outcome && s.score && s.state === "Closed" && s;
  });
  const history = (await rpc("getSignaturesForAddress", [account, { limit: 50 }])) as {
    signature: string;
    err: unknown;
  }[];
  const [opened, joined] = history.filter((h) => !h.err).reverse();
  const { data } = await fetchSplitConfig(createSolanaRpc(rpcUrl), (await findSplitConfigPda())[0]);
  const evidence = await chainEvidence(rpcUrl, done, data.ccFeePayer, opened.signature, joined.signature);
  const transactions = await Promise.all(history.map((h) => transaction("split", h.signature)));
  const holders = done.answers.map((a) => a.holder as string);
  const paid = holders.map((h) => -transactions.reduce((sum, t) => sum + (t.usdc[h] ?? 0n), 0n));
  const verdict = `document.querySelector(".split-verdict")?.textContent.trim()`;
  const said = await Promise.all(
    [ana, ben].map(async (p) => {
      await p.go(`/splits/${account}`);
      const own = await p.connected();
      const ended = `${verdict} && !document.querySelector(".split-result.waiting")`;
      // Whoever has not seen the end yet is given the Pack to tear open first.
      await p.see(`${control("Skip")} || (${ended})`, "the Pack or how it ended");
      await p.tab.js(`(${control("Skip")})?.click()`);
      await p.see(ended, "how it ended");
      await p.shot("result");
      return [own, (await p.tab.js(verdict)) as string] as const;
    }),
  );
  const scored = done.score && "scored" in done.score ? done.score.scored.insuredValueCents : undefined;
  const totals = await until("the Leaderboard", async () => {
    const now = await standings();
    return now[BONK] !== opening[BONK] && now;
  });
  writeFileSync(
    join(out, `${step}.json`),
    plain({
      site: origin,
      split: account,
      ...evidence,
      answers: done.answers,
      paid,
      after: await usdcOf(holders),
      said,
      score: done.score,
      opening,
      totals,
      transactions,
    }),
  );
  assert.deepEqual(
    paid.map(String),
    done.answers.map((a) => a.price),
    "A Player paid something else than their Answer",
  );
  for (const [own, words] of said)
    assert.equal(words, own === evidence.winner ? "Yours" : "Not this time", `${own} read "${words}"`);
  assert(scored, "The Split was not scored");
  assert.equal((totals[BONK] ?? 0) - (opening[BONK] ?? 0), scored, "The Leaderboard moved by another amount");
  say("PASS one order, one verified Answer:", evidence.trueAnswer, "won", evidence.card);
  say(
    "PASS each paid their Answer's price",
    paid.map((p) => Number(p) / 1e6),
  );
  say("PASS the Leaderboard added the Card once", scored);
}

/** Opens a private room and pays its first Entry. */
async function openAlone(p: Player) {
  const wallet = await p.lobby(BONK);
  const [before] = await funded([wallet]);
  await p.press("Invite a friend for");
  await p.see(control("Take my Entry back"), "the way back", 40_000);
  const id = await p.roomId();
  await until("the Entry to leave", async () => (await usdcOf([wallet]))[0] === before - 37_500_000n);
  say("Entry paid; room", id);
  return { id, wallets: [wallet], before: [before] };
}
async function refunded(
  name: string,
  id: string,
  wallets: Address[] | string[],
  before: bigint,
  opening: object,
) {
  const { play } = await until("the refund", async () => {
    const answer = await read(id);
    return answer.play?.stage === "refunded" && answer;
  });
  const [after] = await until("the USDC back", async () => {
    const held = await usdcOf(wallets as string[]);
    return held[0] === before && held;
  });
  const totals = await standings();
  const transactions = await Promise.all((play?.receipts ?? []).map((r) => transaction(r.what, r.signature)));
  const facts = { step: name, site: origin, room: id, account: play?.room, wallets, before, after };
  writeFileSync(join(out, `${step}.json`), plain({ ...facts, opening, totals, transactions }));
  say("PASS the whole Entry came back", transactions.map((t) => `${t.what} ${t.signature}`).join(" "));
}
async function takeBack() {
  const ana = await player("ana");
  const opening = await standings();
  const { id, wallets, before } = await openAlone(ana);
  await ana.press("Take my Entry back");
  await refunded("back", id, wallets, before[0], opening);
  await ana.see(says("back in your wallet"), "the refund");
  await ana.shot("refunded");
}
async function alone() {
  const cat = await player("cat");
  keep("alone", await openAlone(cat));
  await cat.shot("waiting");
}
async function aloneEnd() {
  const { id, wallets, before } = rooms.alone ?? {};
  assert(id, "Run STEP=alone first");
  const { play } = await read(id);
  assert((play?.cutoff ?? 0) < Date.now(), "The room is still open to a second Player");
  await refunded("alone", id, wallets, BigInt(before[0]), {});
  const cat = await player("cat");
  await cat.go(roomPath(BONK, PACK, id));
  await cat.see(says("back in your wallet"), "the refund");
  await cat.shot("refunded");
}

const steps: Record<string, () => Promise<void>> = {
  friends,
  public: publicMatch,
  again,
  back: takeBack,
  split,
  alone,
  "alone-end": aloneEnd,
};
const run = steps[step];
assert(run, `STEP is one of ${Object.keys(steps).join(", ")}`);
const genesis = await rpc("getGenesisHash", []);
assert.equal(genesis, "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG", "Not devnet");
try {
  await run();
  say("done", step);
} catch (error) {
  console.error("FAILED", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
process.exit();
