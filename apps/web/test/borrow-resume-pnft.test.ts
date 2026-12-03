import { STANDARD_PNFT } from "@kasor/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  custodyHolds,
  DEVNET_REVIEWED_REVISION,
  FOUNDATION_RULE_SET_ADDRESS,
  PNFT_METADATA,
  PNFT_MINT,
  PNFT_MINT_ACCOUNT,
  PNFT_RULE_SET,
} from "../../service/test/pnft-fixtures";
import { ata, loanAddress, loanFor, NOW, world } from "../../service/test/support";
import { openBorrowSession } from "../src/lib/borrowSession/session";
import type { PreflightAnswer } from "../src/lib/draw";
import { borrow, fakePorts, fakeWallet, until } from "./helpers/borrow-ports";
import { deployCcBuyback, ELF, hashOf } from "./helpers/cc-buyback";

const hoisted = vi.hoisted(() => ({ world: undefined as unknown }));

vi.mock("@kasor/service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@kasor/service")>();
  const support = await import("../../service/test/support");
  return {
    ...original,
    loadOurPnftTable: async () => ({}),
    createChain: () => support.fakeChain((hoisted.world as { state: never }).state),
  };
});

const { preflight } = await import("../src/server/attestor");
const { resetAttestorDepsForTests } = await import("../src/server/attestor");

const ENV = {
  ALLOWED_PLAYERS: "*",
  CC_ALLOWANCE_CHECK: "off",
  PNFT_REVIEWED_RULE_SET_REVISION: String(DEVNET_REVIEWED_REVISION),
  PNFT_LOOKUP_TABLE: "HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8",
  CC_BUYBACK_PROGRAM_HASH: hashOf(ELF),
  ALERT_WEBHOOK_URL: "https://hooks.example.com/resume",
};
let saved: Record<string, string | undefined> = {};

beforeEach(async () => {
  saved = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));
  Object.assign(process.env, ENV);
  const w = await world();
  const { findKasorPda } = await import("@kasor/sdk");
  const [custody] = await findKasorPda("custody", PNFT_MINT);
  const held = await custodyHolds(custody);
  w.state.loans = new Map([
    [await loanAddress(PNFT_MINT), loanFor(w.player.address, { card: PNFT_MINT, standard: STANDARD_PNFT })],
  ]);
  w.state.accounts = new Map([
    [await ata(w.player.address), w.state.accounts.get(await ata(w.player.address)) as never],
    [PNFT_MINT, PNFT_MINT_ACCOUNT],
    [PNFT_METADATA.address, PNFT_METADATA],
    [FOUNDATION_RULE_SET_ADDRESS, PNFT_RULE_SET],
    [held.token.address, held.token],
    [held.record.address, held.record],
  ]);
  deployCcBuyback(w.state);
  hoisted.world = w;
  resetAttestorDepsForTests();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Number(NOW) * 1000);
});
afterEach(() => {
  vi.useRealTimers();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("continuing a pNFT borrow after the Deposit", () => {
  it("is not stopped by the preflight, and reaches the Quote for the Draw without depositing again", async () => {
    const w = hoisted.world as { player: { address: string } };
    const ask = async (input: {
      player: string;
      principal: bigint;
      price?: bigint;
      card?: string;
    }): Promise<PreflightAnswer> => {
      const answer = await preflight({
        player: input.player,
        principal: input.principal.toString(),
        ...(input.price !== undefined ? { price: input.price.toString() } : {}),
        ...(input.card !== undefined ? { card: input.card } : {}),
      });
      return answer.ok
        ? { refused: false }
        : { refused: true, reason: answer.reason, message: answer.message };
    };
    const f = fakePorts({ loan: { state: "deposited", player: w.player.address, loanNumber: 7n } as never });
    let quotesAsked = 0;
    f.ports.attestor.preflight = ask;
    f.ports.card.read = async () =>
      ({
        address: PNFT_MINT,
        name: "Card",
        standard: "pnft",
        borrowable: true,
        ruleSet: FOUNDATION_RULE_SET_ADDRESS,
      }) as never;
    f.ports.custody.quote = async () => {
      quotesAsked++;
      throw new Error("REACHED_THE_QUOTE");
    };
    const reveal = {
      card: { address: PNFT_MINT, name: "Card", imageUrl: "", insuredValue: 50, rarity: "Common" },
      buyback: 51_000_000n,
      buybackEndsAt: new Date(Number(NOW + 3n * 86_400n) * 1000),
      packType: "x",
    } as never;
    const choice = {
      kind: "perps",
      principal: 30_000_000n,
      market: "SOL",
      side: "long",
      leverage: 3,
      minDeadline: NOW + 2n * 86_400n,
    } as never;
    const session = openBorrowSession(PNFT_MINT, f.ports, fakeWallet(w.player.address).wallet);
    await until(session, (s) => s.at === "idle");
    expect(session.state).toEqual({ at: "idle", deposited: true });
    session.act({ ...borrow(choice), reveal });
    const outcome = await until(session, (s) => s.at === "stopped");
    expect(outcome).toMatchObject({
      at: "stopped",
      borrowed: false,
      message: expect.stringContaining("REACHED_THE_QUOTE"),
    });
    expect(quotesAsked).toBe(1);
    expect(f.log).not.toContain("deposit");
  });
});
