import { type CollectorCryptSettleQuote, findCardMarginPda, type Loan, LoanState } from "@card-margin/sdk";
import { type Address, generateKeyPairSigner, type Instruction, type TransactionSigner } from "@solana/kit";
import { type Alert, type BotSettings, SettleBot } from "../src/bot";
import type { CollectorCrypt, QuoteOutcome } from "../src/cc";
import type { BotChain, LoanExit, SendResult } from "../src/chain";
import { type EmailStore, type Mailer, memoryEmailStore } from "../src/email";
import { type LogRecord, recordingLogger } from "../src/log";
import { memorySettleState, type SettleStateStore } from "../src/settle-state";
import { CARD, CUSTODY, coreAsset, devnetConfig, loanAddress, loanFor, REAL_QUOTE, USDC } from "./support";

export const T0 = 1_795_000_000;
export const FLOOR = 28_050_000n;
export const SETTINGS: BotSettings = {
  discoveryIntervalSecs: 120,
  retryBaseSecs: 15,
  retryMaxSecs: 300,
  minBotLamports: 50_000_000n,
  graceRetrySecs: 21_600,
  deadlineSlackSecs: 2,
  forfeitSlackSecs: 45,
};

export class Harness {
  now = T0;
  loans = new Map<Address, Loan>();
  sent: { feePayer: TransactionSigner; instructions: Instruction[] }[] = [];
  quoteCalls = 0;
  discoveryCalls = 0;
  getLoanCalls = 0;
  alerts: Alert[] = [];
  logger = recordingLogger();
  quote: () => QuoteOutcome = () => ({
    kind: "quote",
    quote: {
      ...REAL_QUOTE,
      price: "28050000",
      treasury: REAL_QUOTE.treasury,
    } as unknown as CollectorCryptSettleQuote,
  });
  sendResult: (n: number) => SendResult = () => ({ ok: true, signature: "SIG" });
  /** Called when a send succeeds: closes the Loan as the program would. */
  discoveryFails = false;
  alertFails = false;
  /** How the Loan ended, as the chain's history would show it; set by a test that ends the Loan. */
  exit: LoanExit | null = null;
  exitFails = false;
  exitAsked: bigint[] = [];
  balance = 1_000_000_000n;
  /** What `signatureStatus` answers for a signature; absent means `unknown`. */
  statuses = new Map<string, "confirmed" | "failed" | "unknown">();
  emails: EmailStore = memoryEmailStore();
  mails: { to: string; subject: string; text: string }[] = [];
  mailerFails: () => boolean = () => false;
  /** Whether the mailer really delivers; false is the logging sender's answer. */
  mailerDelivers = true;
  /** The Attestor signatures of Draws the chain shows as landed for their Loan. */
  landed = new Set<string>();
  settleState: SettleStateStore = memorySettleState();
  /** `send` throws after it has broadcast, as an RPC error in the confirm loop does. */
  sendThrowsAfterBroadcast = false;
  /** Cards whose account read throws, as a Loan whose job keeps failing does. */
  throwingCards = new Set<Address>();
  /** What the settle state held at the moment each transaction was broadcast. */
  stateAtBroadcast: (unknown | null)[] = [];
  /** Every Loan the chain knows, by Card: the first is the one `create` made. */
  cards = new Map<Address, Address>();
  loanAddr!: Address;
  player!: Address;
  bot!: SettleBot;
  signer!: TransactionSigner;

  static async create(loanOverrides: Partial<Loan> = {}, settings: Partial<BotSettings> = {}) {
    const h = new Harness();
    h.signer = await generateKeyPairSigner();
    h.loanAddr = await loanAddress();
    const player = (await generateKeyPairSigner()).address;
    h.player = player;
    h.loans.set(h.loanAddr, drawnLoan(player, loanOverrides));
    h.cards.set(CARD, h.loanAddr);
    h.bot = h.build(settings);
    return h;
  }

  /** The Loan `create` made. */
  loanOf(): Loan {
    const loan = this.loans.get(this.loanAddr);
    if (!loan) throw new Error("the Loan is gone");
    return loan;
  }

  /** A second Loan against another Card, drawn by the same Player. */
  async addLoan(card: Address, overrides: Partial<Loan> = {}) {
    const [loanAddr] = await findCardMarginPda("loan", card);
    this.loans.set(loanAddr, drawnLoan(this.player, { card, loanNumber: 50n, ...overrides }));
    this.cards.set(card, loanAddr);
    return loanAddr;
  }

  build(settings: Partial<BotSettings> = {}) {
    const chain: BotChain = {
      getConfig: async () => devnetConfig(this.signer.address),
      getLoan: async (a) => {
        this.getLoanCalls++;
        return this.loans.get(a) ?? null;
      },
      getAccount: async (a) => {
        if (this.throwingCards.has(a)) throw new Error("the account could not be read");
        return this.cards.has(a) ? coreAsset(CUSTODY) : null;
      },
      getLatestBlockhash: async () => ({ blockhash: "x" as never, lastValidBlockHeight: 1n }),
      listDrawnLoans: async () => {
        this.discoveryCalls++;
        if (this.discoveryFails) throw new Error("rpc down");
        return [...this.loans]
          .filter(([, l]) => l.state === LoanState.Drawn)
          .map(([address, loan]) => ({ address, loan }));
      },
      exitOf: async (_loan, loanNumber) => {
        this.exitAsked.push(loanNumber);
        if (this.exitFails) throw new Error("history unavailable");
        return this.exit;
      },
      getBalance: async () => this.balance,
      signatureStatus: async (signature) => this.statuses.get(signature) ?? "unknown",
      findAttestedDraw: async (_loan, attestorSignature) => this.landed.has(attestorSignature),
      send: async (input) => {
        this.sent.push(input);
        const pending = { signature: `BROADCAST${this.sent.length}`, lastValidBlockHeight: 5n };
        await input.beforeBroadcast?.(pending);
        this.stateAtBroadcast.push(
          await this.settleState.get(this.cardOfLastSend(input), this.loanNumberOfLastSend()),
        );
        if (this.sendThrowsAfterBroadcast) throw new Error("rpc error after the broadcast");
        const result = this.sendResult(this.sent.length);
        if (result.ok) {
          const touched = (input.instructions.at(-1)?.accounts ?? []).map((a) => a.address);
          for (const [card, loanAddr] of this.cards) if (touched.includes(card)) this.loans.delete(loanAddr);
        }
        return result;
      },
    };
    const cc: CollectorCrypt = {
      buybackWindow: async () => ({ kind: "no-buyback" }),
      requestQuote: async () => {
        this.quoteCalls++;
        return this.quote();
      },
    };
    return new SettleBot({
      chain,
      cc,
      bot: this.signer,
      logger: this.logger,
      settings: { ...SETTINGS, ...settings },
      now: () => this.now,
      random: () => 0.5,
      emails: this.emails,
      settleState: this.settleState,
      mailer: {
        name: this.mailerDelivers ? "test sender" : "logging (no email is sent)",
        send: async (message) => {
          if (this.mailerFails()) throw new Error(`could not send to ${message.to}`);
          if (this.mailerDelivers) this.mails.push(message);
          return { delivered: this.mailerDelivers };
        },
      } satisfies Mailer,
      postAlert: async (alert) => {
        if (this.alertFails) throw new Error("webhook answered 500");
        this.alerts.push(alert);
      },
    });
  }

  /** The Card a transaction names (its last instruction's accounts). */
  private cardOfLastSend(input: { instructions: Instruction[] }): Address {
    const touched = (input.instructions.at(-1)?.accounts ?? []).map((a) => a.address);
    return [...this.cards.keys()].find((c) => touched.includes(c)) ?? CARD;
  }

  private loanNumberOfLastSend(): bigint {
    return 2n;
  }

  at(offset: number) {
    this.now = T0 + offset;
  }
  events(name: string): LogRecord[] {
    return this.logger.records.filter((r) => r.event === name);
  }
}

export function drawnLoan(player: Address, overrides: Partial<Loan> = {}): Loan {
  return loanFor(player, {
    state: LoanState.Drawn,
    principal: 20n * USDC,
    fee: 200_000n,
    floor: FLOOR,
    drawnAt: BigInt(T0 - 900),
    deadline: BigInt(T0 + 600),
    windowEnd: BigInt(T0 + 3_600),
    recoveryAt: BigInt(T0 + 3_000),
    ...overrides,
  });
}
