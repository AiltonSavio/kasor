// Closing new pNFT lending must never block a way out. Repay, Take back and Give up on a pNFT Loan already open work while
// the capabilities answer says `pnft: false`, for each reason it can be false: the reviewed revision has moved, the deployed
// cc_buyback differs, the gate is off, or one read of the chain failed. The capabilities here are the server's real answer.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decodePnftMetadata, getPnftLookupTableAddresses } from "@card-margin/sdk";
import { type Address, address, getAddressEncoder } from "@solana/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOUNDATION_RULE_SET_ADDRESS, PNFT_RULE_SET } from "../../service/test/pnft-fixtures";
import { NOW, world } from "../../service/test/support";
import type { OpenLoan } from "../src/lib/loans";
import { deployCcBuyback, ELF, hashOf } from "./helpers/cc-buyback";

const TABLE = "HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8";
const hoisted = vi.hoisted(() => ({
  world: undefined as unknown,
  failNextRead: false,
  tableReads: 0,
  tableReadFails: 0,
  sent: [] as Uint8Array[],
  tableData: new Uint8Array(),
  metadata: new Uint8Array(),
}));

vi.mock("@card-margin/service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@card-margin/service")>();
  const support = await import("../../service/test/support");
  return {
    ...original,
    loadSigner: async () => ({ signer: (hoisted.world as { attestor: unknown }).attestor, looseMode: false }),
    loadLookupTable: async () => ({}),
    loadOurPnftTable: async () => {
      hoisted.tableReads++;
      if (hoisted.tableReadFails > 0) {
        hoisted.tableReadFails--;
        throw new Error("rpc down");
      }
      return {};
    },
    createChain: () => {
      const chain = support.fakeChain((hoisted.world as { state: never }).state);
      return {
        ...chain,
        getAccount: async (a: Address) => {
          if (hoisted.failNextRead) {
            hoisted.failNextRead = false;
            hoisted.tableReads = 0;
            hoisted.tableReadFails = 0;
            throw new Error("rpc down");
          }
          return chain.getAccount(a);
        },
      };
    },
  };
});

vi.mock("../src/lib/chain", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/chain")>()),
  sendAndConfirm: async (bytes: Uint8Array) => {
    hoisted.sent.push(bytes);
    return "sig";
  },
  rpc: {
    getLatestBlockhash: () => ({
      send: async () => ({
        value: { blockhash: "4NCYB3kRT8sCNodPNuCZo8VUh4xqpxM4iPDvpnZhYfPw", lastValidBlockHeight: 1n },
      }),
    }),
    getMultipleAccounts: () => ({
      send: async () => ({
        value: [{ data: [Buffer.from(hoisted.metadata).toString("base64"), "base64"] }],
      }),
    }),
    getAccountInfo: (a: string) => ({
      send: async () => ({
        value: {
          data: [
            Buffer.from(a === TABLE ? hoisted.tableData : new Uint8Array(8)).toString("base64"),
            "base64",
          ],
        },
      }),
    }),
  },
}));
vi.mock("@card-margin/sdk", async (importActual) => ({
  ...(await importActual<typeof import("@card-margin/sdk")>()),
  policyRentDestination: () => "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr",
}));
vi.mock("../src/lib/draw", () => ({
  requestCustodyQuote: async () => ({
    price: "51000000",
    expiresAt: 1_795_364_000,
    quoteId: "123456789",
    destinationOwner: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
    memo: "m",
    ed25519Instruction: {
      programId: "Ed25519SigVerify111111111111111111111111111",
      data: Buffer.alloc(176).toString("base64"),
    },
    treasury: "2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow",
    quoteMarker: "HWHWmyw9qKAisv7W4cjo5wpakoWVA8Nj42WWyjHS3Jyv",
    rentVault: "HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk",
  }),
}));
vi.mock("../src/lib/loans", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/loans")>()),
  fetchLoanForCard: async () => LOAN("deposited"),
}));

const { attestorCapabilities, resetAttestorDepsForTests } = await import("../src/server/attestor");
const { parseLookupTable } =
  await vi.importActual<typeof import("../src/lib/lookupTable")>("../src/lib/lookupTable");

const fixtures = fileURLToPath(
  new URL("../../../programs/card_margin/tests/fixtures/pnft/", import.meta.url),
);
const flat = (file: string) => JSON.parse(readFileSync(`${fixtures}${file}.json`, "utf8")).data as string;
const MINT = decodePnftMetadata(new Uint8Array(Buffer.from(flat("pnft_metadata.devnet"), "base64")))
  ?.mint as Address;
const PLAYER = address("2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow");
const LOAN = (state: "deposited" | "drawn"): OpenLoan => ({
  address: address("HWHWmyw9qKAisv7W4cjo5wpakoWVA8Nj42WWyjHS3Jyv"),
  state,
  standard: "pnft",
  card: MINT,
  player: PLAYER,
  loanNumber: 7n,
  principal: 30_000_000n,
  fee: 300_000n,
  floor: 0n,
  windowEnd: 0n,
  deadline: 0n,
  depositedAt: 0n,
  drawnAt: 0n,
  recoveryAt: 0n,
});
const wallet = { name: "W", address: PLAYER, signTransaction: async (b: Uint8Array) => b } as never;

const ENV = {
  ALLOWED_PLAYERS: "*",
  CC_ALLOWANCE_CHECK: "off",
  ATTESTOR_KEY_FILE: "/not/read.json",
  PNFT_REVIEWED_RULE_SET_REVISION: "2",
  PNFT_LOOKUP_TABLE: TABLE,
  CC_BUYBACK_PROGRAM_HASH: hashOf(ELF),
  ALERT_WEBHOOK_URL: "https://hooks.example.com/exits",
};
let saved: Record<string, string | undefined> = {};

beforeEach(async () => {
  saved = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));
  Object.assign(process.env, ENV);
  const w = await world();
  deployCcBuyback(w.state);
  w.state.accounts.set(FOUNDATION_RULE_SET_ADDRESS, PNFT_RULE_SET);
  hoisted.world = w;
  hoisted.failNextRead = false;
  hoisted.sent = [];
  hoisted.metadata = new Uint8Array(Buffer.from(flat("pnft_metadata.devnet"), "base64"));
  const entries = await getPnftLookupTableAddresses({
    collectorCryptEntries: parseLookupTable(Buffer.from(flat("cc_lookup_table.devnet"), "base64")),
    usdcMint: (await import("../src/lib/config")).USDC_MINT,
    rentVault: address("HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk"),
  });
  hoisted.tableData = Buffer.concat([
    Buffer.alloc(56),
    ...entries.map((e) => Buffer.from(getAddressEncoder().encode(e))),
  ]);
  resetAttestorDepsForTests();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Number(NOW) * 1000);
  vi.stubGlobal("fetch", async () => Response.json(await attestorCapabilities()));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const reasons: [string, () => void][] = [
  [
    "the reviewed revision has moved",
    () => {
      process.env.PNFT_REVIEWED_RULE_SET_REVISION = "3";
    },
  ],
  [
    "the deployed cc_buyback differs",
    () => {
      process.env.CC_BUYBACK_PROGRAM_HASH = hashOf(new Uint8Array([9, 9, 9]));
    },
  ],
  [
    "the gate is off",
    () => {
      delete process.env.PNFT_REVIEWED_RULE_SET_REVISION;
      delete process.env.CC_BUYBACK_PROGRAM_HASH;
    },
  ],
  [
    "one read of the chain failed",
    () => {
      hoisted.failNextRead = true;
    },
  ],
];

describe("an exit on a pNFT Loan with new pNFT lending closed", () => {
  for (const [why, close] of reasons) {
    describe(`because ${why}`, () => {
      beforeEach(async () => {
        close();
        expect((await attestorCapabilities()).pnft, "lending is closed").toBe(false);
      });

      it("Repay works", async () => {
        const { reclaimWithDebt } = await import("../src/lib/exits");
        await expect(reclaimWithDebt(wallet, LOAN("drawn"))).resolves.toBe("sig");
      });

      it("Take back works", async () => {
        const { reclaimUndrawn } = await import("../src/lib/txs");
        await expect(reclaimUndrawn(wallet, MINT)).resolves.toBe("sig");
      });

      it("Give up works, with our table", async () => {
        const { playerSettle } = await import("../src/lib/exits");
        await expect(playerSettle(wallet, LOAN("drawn"))).resolves.toMatchObject({ signature: "sig" });
        expect(hoisted.sent).toHaveLength(1);
      });
    });
  }
});

describe("a failed read of our lookup table is not a verdict", () => {
  it("Give up works when the server's read of the table fails once, and the next answer reads again", async () => {
    hoisted.tableReadFails = 1;
    const { playerSettle } = await import("../src/lib/exits");
    await expect(playerSettle(wallet, LOAN("drawn"))).resolves.toMatchObject({ signature: "sig" });
    const first = await attestorCapabilities();
    expect(first.pnftTable).toBe(TABLE);
    expect(hoisted.tableReads).toBeGreaterThanOrEqual(2);
  });

  it("is read again by the next ask instead of being kept for minutes", async () => {
    hoisted.tableReadFails = 1;
    await attestorCapabilities();
    const afterFailure = hoisted.tableReads;
    await attestorCapabilities();
    expect(hoisted.tableReads).toBe(afterFailure + 1);
  });
});
