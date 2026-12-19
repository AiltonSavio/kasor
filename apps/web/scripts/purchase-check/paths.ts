import { address, getAddressDecoder } from "@solana/kit";
import { QueryClient } from "@tanstack/react-query";
import {
  listedTokens,
  type Pressed,
  pressedSwap,
  quoteInput,
  signedSwapPays,
} from "../../src/lib/checkout/inputSwap";
import { destinationOf } from "../../src/lib/checkout/payment";
import { paymentPorts } from "../../src/lib/checkoutRun/paymentPorts";
import { browserPorts } from "../../src/lib/checkoutRun/ports";
import { openCheckout } from "../../src/lib/checkoutRun/session";
import type { ShelfPorts } from "../../src/lib/checkoutRun/shelf";
import { walletPayments } from "../../src/lib/checkoutRun/walletPayments";
import { CC_API, NETWORK, NETWORKS } from "../../src/lib/config";
import { buybackRead } from "../../src/lib/data/cards";
import { checkoutInputRead, saleRouteRead } from "../../src/lib/data/checkout";
import { publicPageRead } from "../../src/lib/data/community";
import { purchasesRead } from "../../src/lib/data/purchases";
import { mintIdentityRead } from "../../src/lib/data/tokenPacks";
import { tokenVerdictsRead } from "../../src/lib/data/tokenVerdicts";
import { holderKey } from "../../src/lib/holderKey";
import { formatUsdc } from "../../src/lib/money";
import { composer, fitPackSwap } from "../../src/lib/packOneApproval";
import { packTerms } from "../../src/lib/ripAgain";
import { DECLINED } from "../../src/lib/rpcRetry";
import { parseSaleQuote, SaleSwapUnfit } from "../../src/lib/saleSwap";
import { INITIAL_SHEET, PRICE_MOVED, type SheetState, sheetReduce } from "../../src/lib/tokenPay";
import { quoteSwap } from "../../src/lib/tokenSwap";
import { saleIssuer } from "../../src/server/checkout/saleIssue";
import type { VerdictsReport } from "../../src/server/tokenVerdicts";
import { type Held, type heldCards as HeldCardsOf, heldCards, sellingHeld } from "./heldCard";
import { type PathReport, runPath, type StepState, Stopped, wordsOf } from "./report";
import { rpcCall, type Site } from "./site";
import { type Simulated, watchWallet } from "./watchWallet";

export type PayCase = { kind: "pay"; with: "usdc" | "token"; mint: string; price: number; wallet: string };
export type SellCase = { kind: "sell"; for: "usdc" | "token"; mint: string; wallet?: string; card?: string };
export type SheetCase = { kind: "sheet"; mint: string; price: number; wallet: string };
export type Case = PayCase | SellCase | SheetCase;
/** `oneApproval`: the page as it is where one approval is switched on, the swap inside the Pack's payment. */
export type Options = { waitMs: number; presses: number; oneApproval?: boolean };

export const titleOf = (c: Case) =>
  c.kind === "sheet"
    ? `The sheet of tokens for a $${c.price} gap: token ${short(c.mint)}, wallet ${short(c.wallet)}`
    : c.kind === "pay"
      ? `Pay a $${c.price} Pack with ${c.with === "usdc" ? "USDC" : "the token"}: page ${short(c.mint)}, wallet ${short(c.wallet)}`
      : `Sell a Card for ${c.for === "usdc" ? "USDC" : `the token ${short(c.mint)}`}`;

type Say = (state: StepState, what: string, words: string) => void;
type HeldCards = ReturnType<typeof HeldCardsOf>;
const USDC = NETWORKS[NETWORK].usdcMint;
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
function short(a: string) {
  return `${a.slice(0, 4)}…${a.slice(-4)}`;
}
const units = (amount: bigint, decimals: number) => {
  const whole = amount / 10n ** BigInt(decimals);
  const rest = (amount % 10n ** BigInt(decimals)).toString().padStart(decimals, "0").slice(0, 4);
  return `${whole}.${rest}`.replace(/\.?0+$/, "");
};
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const failure = (run: Simulated) =>
  `${JSON.stringify(run.error)}${run.logs.length ? ` (${run.logs.slice(-3).join(" | ")})` : ""}`;

/** Gives back every Pack this run reserved, and says what it leaves behind. */
export async function release(site: Site, say: Say) {
  for (const id of site.reserved()) {
    const headers = { "content-type": "application/json", "x-kasor-holder": await holderKey() };
    await fetch("/api/purchases/cancel", {
      method: "POST",
      headers,
      body: JSON.stringify({ id, network: site.network }),
    }).catch(() => undefined);
    const read = await fetch(`/api/purchases/${id}?network=${site.network}`, { headers });
    const { purchase } = (await read.json().catch(() => ({}))) as {
      purchase?: { hold?: string; payment?: string };
    };
    if (
      purchase &&
      purchase.hold !== "live" &&
      purchase.hold !== "reserving" &&
      purchase.payment === "unsigned"
    )
      say("pass", "the reserved Pack is given back", `purchase ${short(id)} reads ${purchase.hold}, unpaid`);
    else
      say(
        "fail",
        "the reserved Pack is given back",
        `purchase ${id} still reads ${JSON.stringify(purchase)}`,
      );
  }
}

/** The sheet of tokens as it opens for a wallet, and its row for the token: the row's own words when it can't pay. */
async function sheetOf(say: Say, tokens: () => Promise<VerdictsReport>, mint: string, pageToken = "") {
  let sheet = sheetReduce(INITIAL_SHEET, { type: "open" });
  try {
    sheet = sheetReduce(sheet, { type: "loaded", report: await tokens(), pageToken });
  } catch (error) {
    throw new Stopped("the sheet lists the wallet's tokens", wordsOf(error));
  }
  if (sheet.step === "no-funds")
    throw new Stopped(
      "the sheet lists the wallet's tokens",
      `The wallet holds no ${sheet.ticker} and ${formatUsdc(sheet.held)} of the ${formatUsdc(sheet.due)} in USDC.`,
    );
  if (sheet.step !== "list")
    throw new Stopped("the sheet lists the wallet's tokens", `It shows "${sheet.step}".`);
  const token = sheet.report.tokens.find((t) => t.mint === mint);
  if (!token) throw new Stopped("the sheet lists the token", "The wallet's tokens do not include it.");
  if (token.verdict === "cant-pay")
    throw new Stopped("the sheet lists the token", `${token.symbol} · Can't pay · ${token.reason}`);
  say(
    "pass",
    "the sheet lists the token",
    `${token.symbol} can pay. ${token.reason} (holds ${units(BigInt(token.amount), token.decimals)})`,
  );
  return { sheet, token };
}

/**
 * The sheet alone, for a gap of `price` dollars: the server's verdict on a held token, with no Pack and no checkout.
 * A devnet server answers it too, since it reads the wallet on mainnet, so a branch's verdicts are checked locally.
 */
export function sheetPath(c: SheetCase): Promise<PathReport> {
  return runPath(titleOf(c), async (say) => {
    const data = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const due = BigInt(c.price) * 1_000_000n;
    await sheetOf(
      say,
      async () =>
        listedTokens(await data.fetchQuery(tokenVerdictsRead(c.wallet, due, "en-US", true, c.mint)), c.mint),
      c.mint,
    );
  });
}

/** A Pack bought on a token's page, as the page's own code walks it, to the wallet and no further. */
export function payPath(site: Site, c: PayCase, options: Options): Promise<PathReport> {
  return runPath(titleOf(c), async (say) => {
    const wallet = watchWallet(site.base, c.wallet, { mints: [...new Set([USDC, c.mint])] });
    const data = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const page = await data.fetchQuery(publicPageRead(c.mint)).catch(() => null);
    const ports = browserPorts(data, undefined, wallet);
    const run = openCheckout(ports);
    const real = paymentPorts(data, wallet);
    let shown: { due: bigint; whole: boolean } | undefined;
    /** The USDC the wallet would hold once the swap it was shown had landed. */
    let afterSwap: bigint | undefined;
    const io: ShelfPorts = {
      ...real,
      async live() {
        const now = await real.live();
        return afterSwap === undefined ? now : { ...now, balance: afterSwap };
      },
      connect() {},
      requireWallet() {},
      resumeAt() {},
      drop() {},
      resume() {},
      retryPayments() {},
      show: (due) => {
        shown = { due, whole: false };
      },
      begin: () => ({ setStage() {}, expect() {}, fail() {}, deliver() {} }),
    };
    /** The token page as it stands now: the shelf is worked out again from fresh reads, as a render does. */
    const page_ = async () => {
      const { packs, balance } = await io.live();
      const pack = packs
        .filter((p) => !page || page.draft.packs.includes(p.code))
        .find((p) => p.price === c.price);
      if (!pack)
        throw new Stopped("the page offers the Pack", `No $${c.price} Pack is on this token's page.`);
      const id = ports.cache.id();
      const input =
        ports.swapsLive && id ? await data.fetchQuery({ ...checkoutInputRead(id), staleTime: 0 }) : undefined;
      const shelf = run.shelf(
        {
          mint: c.mint,
          code: pack.code,
          community: page ? { page: page.id, revision: page.revision, source: "page" } : undefined,
          wallet: c.wallet,
          balance,
          packs,
          hydrated: true,
          heldElsewhere: false,
          // The wallet's own purchase record, as the page reads it: a payment still open holds the Rip button back.
          payments: walletPayments(
            c.wallet,
            (await data.fetchQuery({ ...purchasesRead(c.wallet), staleTime: 0 })).purchases,
            Date.now(),
          ),
          input,
        },
        io,
      );
      return { pack, balance, shelf };
    };

    try {
      let view = await page_();
      const due = packTerms(view.pack).price;
      const { ripButton } = view.shelf;
      const held = `the wallet holds ${formatUsdc(view.balance)} USDC`;
      if (ripButton.disabled)
        throw new Stopped(
          "the Rip button",
          `"${ripButton.label}"${ripButton.hint ? `: ${ripButton.hint}` : ""} (${held})`,
          c.with === "token" && !ports.swapsLive ? "skip" : "fail",
        );
      say("pass", "the Rip button", `"${ripButton.label}" for ${view.pack.name}, ${held}`);

      await view.shelf.rip();
      view = await page_();
      const offered = shown as { due: bigint; whole: boolean } | undefined;
      if (c.with === "usdc") {
        if (offered) throw new Stopped("pressing Rip", `The page offers a token instead: ${held}.`);
        packPayment(say, wallet.asked(), view.shelf.notice, due, true);
        return;
      }
      if (!offered) {
        const paid = wallet.asked().length > 0;
        throw new Stopped(
          "pressing Rip",
          paid ? `The page pays in USDC: ${held}.` : (view.shelf.notice ?? "The page did nothing."),
          paid ? "skip" : "fail",
        );
      }
      say("pass", "pressing Rip", "the page checked the Pack and opened the sheet of tokens");

      const onlyMint = view.shelf.mint;
      const symbol = destinationOf(onlyMint)
        ? await data.fetchQuery(mintIdentityRead(onlyMint)).then(
            (t) => t?.symbol,
            () => undefined,
          )
        : undefined;
      const tokens = async () =>
        listedTokens(
          await data.fetchQuery(tokenVerdictsRead(c.wallet, offered.due, "en-US", offered.whole, onlyMint)),
          onlyMint,
        );
      const opened = await sheetOf(say, tokens, c.mint, symbol);
      const { token } = opened;
      let sheet: SheetState = opened.sheet;

      const listed = sheet.report;
      sheet = sheetReduce(sheet, { type: "pick", mint: token.mint });
      try {
        const input = quoteInput(listed, token);
        const fit = options.oneApproval
          ? await fitPackSwap({ player: wallet.address, mint: address(USDC), price: due }, (maxAccounts) =>
              quoteSwap({ ...input, maxAccounts }),
            )
          : { quote: await quoteSwap(input), single: undefined };
        sheet = sheetReduce(sheet, { type: "quoted", mint: token.mint, ...fit });
      } catch (error) {
        throw new Stopped("the quote the sheet shows", wordsOf(error));
      }
      if (sheet.step !== "quote") throw new Stopped("the quote the sheet shows", `It shows "${sheet.step}".`);
      const first = sheet.quote;
      say(
        "pass",
        "the quote the sheet shows",
        `spends at most ${units(first.spendMax, token.decimals)} ${token.symbol}, pays at least ${formatUsdc(first.receiveMin)}, moves the price ${(first.impact * 100).toFixed(2)}%${options.oneApproval ? (sheet.single ? ", one approval" : ", two approvals: the swap does not fit beside the Pack's payment") : ""}`,
      );
      if (!ports.swapsLive)
        throw new Stopped("pressing the swap button", "Swaps do not run on this network.", "skip");

      let swapped: Simulated | undefined;
      let onSheet = sheet;
      const started = Date.now();
      /** Presses whose swap the chain refused, and presses that ran: one refusal in a path is the market. */
      let refused = 0;
      let landed = 0;
      const tally = () => `${refused} of ${refused + landed} presses refused on the chain`;
      for (let press = 1, moved = false; landed < options.presses; press++) {
        await sleep(options.waitMs);
        const after = `press ${press}, ${((Date.now() - started) / 1000).toFixed(0)} s after the quote`;
        view = await page_();
        let read: VerdictsReport | undefined;
        const behind = {
          check: view.shelf.check,
          tokens: async () => {
            read = await tokens();
            return read;
          },
        };
        let pressed: Pressed;
        try {
          pressed = await pressedSwap(onSheet, wallet.address, behind);
        } catch (error) {
          throw new Stopped(after, wordsOf(error));
        }
        if (pressed.step === "review") {
          // The sheet shows the new amounts and waits for one more press. Asked twice running, no press gets through.
          if (moved) throw new Stopped(after, `${PRICE_MOVED} (a second time running)`);
          const next = sheetReduce(sheetReduce(onSheet, { type: "step", step: "preparing" }), {
            type: "requoted",
            report: read ?? onSheet.report,
            token: pressed.token,
            quote: pressed.quote,
            single: pressed.single,
          });
          if (next.step !== "quote") throw new Stopped(after, `The sheet shows "${next.step}".`);
          onSheet = next;
          moved = true;
          say("pass", after, `the sheet shows new amounts and waits for one more press: "${PRICE_MOVED}"`);
          continue;
        }
        moved = false;
        if (pressed.step === "single") {
          // The page reserves the Pack, builds the swap around its payment and asks the wallet once; the watch-only
          // wallet runs that one transaction on the chain and declines, and the page gives the Pack back.
          await view.shelf.pay(composer(pressed.quote, wallet.address));
          const asked = wallet.asked();
          const [paid] = asked;
          if (asked.length !== 1 || !paid)
            throw new Stopped(after, `The wallet was asked ${asked.length} times, not once.`);
          if (paid.error) refused++;
          if (paid.error && refused === 1) {
            say(
              "skip",
              after,
              `the payment was refused on the chain, so it is pressed again: ${failure(paid)}`,
            );
            continue;
          }
          if (paid.error)
            throw new Stopped(after, `The payment fails on the chain (${tally()}): ${failure(paid)}`);
          landed++;
          if (paid.signers !== 1 || paid.feePayer !== c.wallet)
            throw new Stopped(after, "The payment is not signed by the wallet alone.");
          const kept = paid.change[USDC] ?? 0n;
          if (kept < 0n)
            throw new Stopped(
              after,
              `The payment would spend ${formatUsdc(-kept)} of the wallet's own USDC.`,
            );
          say(
            "pass",
            after,
            `the wallet is asked once, for the swap and the Pack together: ${units(-(paid.change[c.mint] ?? 0n), token.decimals)} ${token.symbol} for the ${formatUsdc(due)} Pack, ${formatUsdc(kept)} left over as USDC (run on the chain unsigned, ${paid.bytes} bytes, ${paid.units} units)`,
          );
          continue;
        }
        const least = pressed.swap.receiveMin ?? 0n;
        const run = await wallet.simulate(pressed.swap.transaction);
        wallet.asked();
        if (run.error) refused++;
        if (run.error && refused === 1) {
          // A swap the market moved past fails on the chain and the buyer keeps her tokens and presses again. One
          // such refusal is the market, and is said; a second in the same run is a fault.
          say("skip", after, `the swap was refused on the chain, so it is pressed again: ${failure(run)}`);
          continue;
        }
        swapped = run;
        const rose = swapped.change[USDC] ?? 0n;
        const spent = -(swapped.change[c.mint] ?? 0n);
        if (swapped.error)
          throw new Stopped(after, `The swap fails on the chain (${tally()}): ${failure(swapped)}`);
        landed++;
        if (swapped.signers !== 1 || swapped.feePayer !== c.wallet)
          throw new Stopped(after, "The swap is not signed by the wallet alone.");
        if (rose < least || view.balance + rose < due)
          throw new Stopped(after, `The swap would pay ${formatUsdc(rose)}, too little for the Pack.`);
        try {
          await signedSwapPays(due, behind, least);
        } catch (error) {
          throw new Stopped(`${after}, once the wallet has approved`, wordsOf(error));
        }
        say(
          "pass",
          after,
          `the wallet is asked to approve a swap of ${units(spent, token.decimals)} ${token.symbol} for ${formatUsdc(rose)} (run on the chain unsigned: ${swapped.units} units)`,
        );
      }

      say("pass", "the presses that ran on the chain", tally());
      if (sheet.single) return;
      // The Pack is paid for once the swap lands. Nothing landed, so the page is told the balance the swap would leave.
      afterSwap = view.balance + (swapped?.change[USDC] ?? 0n);
      view = await page_();
      await view.shelf.pay();
      view = await page_();
      packPayment(say, wallet.asked(), view.shelf.notice, due, false);
    } finally {
      await release(site, say);
    }
  });
}

/** What the page did with the Pack's own payment, which the watch-only wallet declined. */
function packPayment(say: Say, asked: Simulated[], notice: string | undefined, due: bigint, funded: boolean) {
  const [payment] = asked;
  if (!payment) throw new Stopped("the Pack payment", notice ?? "The page asked the wallet for nothing.");
  if (asked.length > 1) throw new Stopped("the Pack payment", `The wallet was asked ${asked.length} times.`);
  if (!funded) {
    // The second transaction's inputs: issued for this wallet, and all it lacks is the USDC the swap would bring.
    if (!payment.error)
      throw new Stopped("the Pack payment", "Run on the chain it goes through with no USDC to pay it.");
    if (!payment.logs.some((line) => line.includes(TOKEN_PROGRAM)))
      throw new Stopped("the Pack payment", `It fails before the USDC is moved: ${failure(payment)}`);
    say(
      "pass",
      "the Pack payment",
      `the server issued it for this wallet (${payment.bytes} bytes); run now it stops at the USDC transfer, for the USDC the swap would bring`,
    );
    say(
      "skip",
      "the Pack payment paid on the chain",
      "it spends the USDC the swap pays, and no swap was sent, so it cannot be run to the end",
    );
  } else if (payment.error)
    throw new Stopped("the Pack payment", `It fails on the chain: ${failure(payment)}`);
  else if (payment.change[USDC] !== -due)
    throw new Stopped(
      "the Pack payment",
      `It moves ${formatUsdc(-(payment.change[USDC] ?? 0n))} USDC, not the Pack's ${formatUsdc(due)}.`,
    );
  else
    say(
      "pass",
      "the Pack payment",
      `the wallet is asked to approve ${formatUsdc(due)} (run on the chain unsigned: ${payment.units} units)`,
    );
  if (notice !== DECLINED)
    throw new Stopped("the page after the wallet says no", notice ?? "It says nothing.");
}

type Json = Record<string, unknown>;
async function ask(url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  return { status: response.status, body: (await response.json().catch(() => ({}))) as Json };
}
const buybackQuote = (seller: string, card: string) =>
  ask("/api/cc/buyback", { playerAddress: seller, nftAddress: card, sellerProgram: "kasor" });

/** A sale no larger than this stands for the Card a $25 Pack gives: a rare Card's sale moves a small token's price. */
const ORDINARY_SALE = 60_000_000n;
/** The sale's fee and a new token account's rent: many holders keep little more. */
const SALE_NEEDS_LAMPORTS = 2_500_000;
const priceIn = (code: string) => Number(/_(\d+)$/.exec(code)?.[1] ?? Number.MAX_SAFE_INTEGER);

/**
 * A Card its winner still holds and Collector Crypt quotes, of an ordinary price, from the newest pulls of Collector
 * Crypt's machines, those priced nearest $25 first. (Kasor's own Packs have too few Cards still held to look there.)
 */
export async function findCard(site: Site, moved: ReadonlySet<string> = new Set()): Promise<Held> {
  const until = Date.now() + 20_000;
  const machines = await ask(`${CC_API}/api/machines`);
  const listed = (machines.body.machines ?? machines.body.data ?? []) as { code?: string }[];
  const codes = listed
    .flatMap((m) => (m.code ? [m.code] : []))
    .sort((a, b) => Math.abs(priceIn(a) - 25) - Math.abs(priceIn(b) - 25));
  const now = Math.floor(Date.now() / 1000);
  for (const code of codes) {
    if (Date.now() > until) throw new Stopped("a Card to sell", "None was found in 20 seconds.", "skip");
    const winners = await ask(`${CC_API}/api/getAllWinners?packType=${code}&count=20`);
    const pulls = ((winners.body.data ?? []) as { nft_address?: string; winner?: string }[]).filter(
      (w) => w.nft_address,
    );
    const pulled = pulls.map((w) => w.nft_address as string);
    const assets = await Promise.all(
      pulled.map((id) =>
        rpcCall<{ interface?: string; ownership?: { owner?: string } }>(site.base, "getAsset", { id }).catch(
          () => undefined,
        ),
      ),
    );
    for (const [i, asset] of assets.entries()) {
      const card = pulled[i] as string;
      const holder = asset?.ownership?.owner;
      // A Card that has left its winner mostly sits with a marketplace, which Collector Crypt does not quote.
      if (moved.has(card) || !holder || holder !== pulls[i]?.winner || asset?.interface !== "MplCoreAsset")
        continue;
      // The search index can lag a sale: the chain itself says who holds the Card now.
      if (!(await holdsOnChain(site, { card, wallet: holder }))) continue;
      const quote = await buybackQuote(holder, card);
      if (quote.status !== 200) continue;
      try {
        if (parseSaleQuote(quote.status, quote.body, { network: NETWORK, now }).price > ORDINARY_SALE)
          continue;
      } catch {
        continue;
      }
      const sol = await rpcCall<{ value: number }>(site.base, "getBalance", [holder]);
      if (sol.value >= SALE_NEEDS_LAMPORTS) return { card, wallet: holder };
    }
  }
  throw new Stopped(
    "a Card to sell",
    "No recent pull is a Card its winner still holds and can sell.",
    "skip",
  );
}

/** Whether `wallet` holds the Core Card now, read from the Card's own account: its owner follows its one-byte key. */
export async function holdsOnChain(site: Site, { card, wallet }: Held): Promise<boolean> {
  const account = await rpcCall<{ value: { data: [string, string] } | null }>(site.base, "getAccountInfo", [
    card,
    { encoding: "base64", commitment: "confirmed" },
  ]);
  if (!account.value) return false;
  const data = Buffer.from(account.value.data[0], "base64");
  return data.length >= 33 && getAddressDecoder().decode(data.subarray(1, 33)) === wallet;
}

/**
 * A held Card sold for USDC, or for a token in the same transaction, as the checkout server issues the sale. The
 * Card is someone else's: one that moves during the check is set aside and another is sold (`heldCard.ts`).
 */
export function sellPath(site: Site, c: SellCase, cards: HeldCards) {
  return runPath(titleOf(c), (say) =>
    sellingHeld(
      c.card && c.wallet ? fixedCard({ card: c.card, wallet: c.wallet }) : cards,
      (held) => holdsOnChain(site, held),
      (held) => sellHeld(site, c, held, say),
      (held) =>
        say(
          "skip",
          "the Card to sell",
          `${short(held.card)} is no longer with ${short(held.wallet)}, so it is set aside`,
        ),
    ),
  );
}

/** A Card named in the cases file: set aside once it has moved, with nothing to take its place. */
const fixedCard = (held: Held) =>
  heldCards(async (moved) => {
    if (moved.has(held.card))
      throw new Stopped("a Card to sell", `${short(held.card)} has left ${short(held.wallet)}.`, "skip");
    return held;
  });

async function sellHeld(site: Site, c: SellCase, { card, wallet: seller }: Held, say: Say) {
  const mint = c.for === "usdc" ? USDC : c.mint;
  const data = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const price = await data.fetchQuery(buybackRead(card));
  if (!price?.available)
    throw new Stopped("the Card's Buyback Price", "Collector Crypt offers none now.", "skip");
  if (price.paused) throw new Stopped("the Card's Buyback Price", "Selling is paused for this price.");
  say(
    "pass",
    "the Card's Buyback Price",
    `${formatUsdc(price.price)} for ${short(card)}, held by ${short(seller)}`,
  );
  if (c.for === "token") {
    const route = await data.fetchQuery(saleRouteRead(mint, price.price));
    if (!route)
      throw new Stopped(
        "Sell for the token is offered",
        "No swap into this token is available right now. You keep the USDC.",
      );
    say("pass", "Sell for the token is offered", "a swap route takes the sale's USDC");
  }
  say(
    "skip",
    "the checkout's own sale route",
    "it answers only the device that bought the Card, so the sale is built here with the server's own builder",
  );
  const issue = saleIssuer({
    network: NETWORK,
    // Browsers are not served the fee read; the sale is run on the chain below either way.
    rpc: async <T>(method: string, params: unknown[]) =>
      (method === "getFeeForMessage" ? { value: 5000 } : await rpcCall<T>(site.base, method, params)) as T,
    buybackQuote,
    saleTable: process.env.SALE_LOOKUP_TABLE,
    log: () => {},
  });
  let issued: Awaited<ReturnType<typeof issue>>;
  try {
    issued = await issue({ wallet: seller, card, mint });
  } catch (error) {
    if (error instanceof SaleSwapUnfit && c.for === "token" && !process.env.SALE_LOOKUP_TABLE)
      throw new Stopped(
        "the sale and its swap as one transaction",
        `${error.message} Without Kasor's sale table (SALE_LOOKUP_TABLE) it takes two approvals: the sale, then the swap.`,
        "skip",
      );
    throw new Stopped("the sale as the server issues it", wordsOf(error));
  }
  const wallet = watchWallet(site.base, seller, { mints: [...new Set([USDC, mint])], accounts: [card] });
  const run = await wallet.simulate(issued.transaction);
  if (run.error) throw new Stopped("the sale on the chain", `It fails: ${failure(run)}`);
  const owner = run.after[card] && getAddressDecoder().decode(run.after[card].data.subarray(1, 33));
  if (!owner || owner === address(seller))
    throw new Stopped("the sale on the chain", "The Card stays in the wallet.");
  const usdc = run.change[USDC] ?? 0n;
  if (c.for === "usdc") {
    if (usdc !== issued.sale)
      throw new Stopped(
        "the sale on the chain",
        `It pays ${formatUsdc(usdc)}, not the quoted ${formatUsdc(issued.sale)}.`,
      );
    say(
      "pass",
      "the sale on the chain",
      `the Card leaves and ${formatUsdc(usdc)} arrives (run unsigned: ${run.units} units)`,
    );
    return;
  }
  const received = run.change[mint] ?? 0n;
  if (usdc !== 0n || received < issued.minOut)
    throw new Stopped(
      "the sale and its swap on the chain",
      `USDC changes by ${usdc} and the token by ${received}, under the quote's least ${issued.minOut}.`,
    );
  say(
    "pass",
    "the sale and its swap on the chain",
    `one approval: the Card leaves, all ${formatUsdc(issued.sale)} is swapped and ${received} token units arrive, at least the quoted ${issued.minOut} (run unsigned: ${run.units} units)`,
  );
}
