import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decodePnftMetadata, FOUNDATION_RULE_SET_ADDRESS, transactionInstructions } from "@kasor/sdk";
import { type Address, address, getTransactionDecoder } from "@solana/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenLoan } from "../src/lib/loans";

const hoisted = vi.hoisted(() => ({
  metadata: undefined as Uint8Array | undefined,
  simulated: [] as Uint8Array[],
  sent: [] as Uint8Array[],
  acceptCall: 0,
  memo: "m",
  failingProgram: "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
  simulateThrows: false,
  state: "drawn" as "drawn" | "deposited",
}));

vi.mock("../src/lib/chain", async (importActual) => {
  const actual = await importActual<typeof import("../src/lib/chain")>();
  return {
    ...actual,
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
      simulateTransaction: (b64: string) => ({
        send: async () => {
          const bytes = new Uint8Array(Buffer.from(b64, "base64"));
          hoisted.simulated.push(bytes);
          const accepted = hoisted.simulated.length - 1 === hoisted.acceptCall;
          if (hoisted.simulateThrows)
            throw new Error("429 Too Many Requests: rate limited by api.devnet.solana.com");
          return {
            value: {
              err: accepted ? null : { InstructionError: [0, "x"] },
              logs: accepted
                ? []
                : [
                    `Program ${hoisted.failingProgram} invoke [1]`,
                    `Program ${hoisted.failingProgram} failed: custom program error: 0x1`,
                  ],
            },
          };
        },
      }),
      getAccountInfo: (asked: string) => ({
        send: async () => {
          const { rpcAccount } = await import("./helpers/exit-accounts");
          return {
            value: await rpcAccount(asked, { loan: LOAN(hoisted.state), metadata: hoisted.metadata ?? null }),
          };
        },
      }),
    },
  };
});
vi.mock("../src/lib/lookupTable", async () => {
  const { getPnftLookupTableAddresses } = await import("@kasor/sdk");
  const { USDC_MINT } = await import("../src/lib/config");
  const actual = await vi.importActual<typeof import("../src/lib/lookupTable")>("../src/lib/lookupTable");
  const { parseLookupTable } = actual;
  const table = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");
  const cc = JSON.parse(
    readFileSync(
      `${fileURLToPath(new URL("../../../programs/kasor/tests/fixtures/pnft/", import.meta.url))}cc_lookup_table.devnet.json`,
      "utf8",
    ),
  ).data;
  return {
    ...actual,
    loadPnftLookupTable: async () => ({
      [table]: await getPnftLookupTableAddresses({
        collectorCryptEntries: parseLookupTable(Buffer.from(cc, "base64")),
        usdcMint: USDC_MINT,
        rentVault: address("HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk"),
      }),
    }),
  };
});
vi.mock("../src/lib/draw", () => ({
  requestCustodyQuote: async () => ({
    price: "51000000",
    expiresAt: 1_795_364_000,
    quoteId: "123456789",
    destinationOwner: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
    memo: hoisted.memo,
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

const holds = async (bytes: Uint8Array, key: Address) => {
  const { loadPnftLookupTable } = await import("../src/lib/lookupTable");
  return transactionInstructions(getTransactionDecoder().decode(bytes), await loadPnftLookupTable()).some(
    (instruction) => (instruction.accounts ?? []).some((meta) => meta.address === key),
  );
};

const fixtures = fileURLToPath(new URL("../../../programs/kasor/tests/fixtures/pnft/", import.meta.url));
const real = new Uint8Array(
  Buffer.from(JSON.parse(readFileSync(`${fixtures}pnft_metadata.devnet.json`, "utf8")).data, "base64"),
);
const MINT = decodePnftMetadata(real)?.mint as Address;
const PLAYER = address("2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow");

function undefinedStandard(): Uint8Array {
  const d = new Uint8Array(real);
  const view = new DataView(d.buffer);
  let o = 1 + 32 + 32;
  for (let i = 0; i < 3; i++) o += 4 + view.getUint32(o, true);
  o += 2;
  o += d[o] === 1 ? 1 + 4 + view.getUint32(o + 1, true) * 34 : 1;
  o += 2;
  o += d[o] === 1 ? 2 : 1;
  d[o + 1] = 9;
  return d;
}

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

beforeEach(() => {
  hoisted.metadata = undefinedStandard();
  hoisted.simulated = [];
  hoisted.sent = [];
  hoisted.acceptCall = 0;
  hoisted.memo = "m";
  hoisted.failingProgram = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
  hoisted.simulateThrows = false;
  hoisted.state = "drawn";
});

describe("the fixture is one the strict reader refuses", () => {
  it("is refused by the strict decoder", () => {
    expect(decodePnftMetadata(undefinedStandard())).toBeNull();
    expect(decodePnftMetadata(real)).not.toBeNull();
  });
});

describe("an exit on a Metadata only the lenient reader places", () => {
  it("Repay sends, built with the Foundation's rule set when the network accepts it", async () => {
    const { reclaimWithDebt } = await import("../src/lib/exits");
    await expect(reclaimWithDebt(wallet, LOAN("drawn"))).resolves.toBe("sig");
    expect(hoisted.sent).toHaveLength(1);
    expect(await holds(hoisted.sent[0] as Uint8Array, FOUNDATION_RULE_SET_ADDRESS)).toBe(true);
  });

  it("Take back sends too", async () => {
    hoisted.state = "deposited";
    const { reclaimUndrawn } = await import("../src/lib/exits");
    await expect(reclaimUndrawn(wallet, MINT)).resolves.toBe("sig");
    expect(await holds(hoisted.sent[0] as Uint8Array, FOUNDATION_RULE_SET_ADDRESS)).toBe(true);
  });

  it("Give up sends too, built with the Foundation's rule set", async () => {
    const { playerSettle } = await import("../src/lib/exits");
    await expect(playerSettle(wallet, LOAN("drawn"))).resolves.toMatchObject({ signature: "sig" });
    expect(hoisted.simulated).toHaveLength(1);
  });

  it("Give up falls back to none when only that simulates, and sends the attempt the network accepted", async () => {
    hoisted.acceptCall = 1;
    const { playerSettle } = await import("../src/lib/exits");
    await playerSettle(wallet, LOAN("drawn"));
    expect(hoisted.simulated).toHaveLength(2);
    expect(
      Buffer.from(hoisted.sent[0] as Uint8Array).equals(Buffer.from(hoisted.simulated[1] as Uint8Array)),
    ).toBe(true);
    expect(
      Buffer.from(hoisted.simulated[0] as Uint8Array).equals(Buffer.from(hoisted.simulated[1] as Uint8Array)),
    ).toBe(false);
  });

  it("Give up refuses a Quote memo over 100 bytes with a plain sentence, before anything is signed or simulated", async () => {
    hoisted.memo = "x".repeat(101);
    const { playerSettle } = await import("../src/lib/exits");
    const error = await playerSettle(wallet, LOAN("drawn")).catch((e: Error) => e);
    expect((error as Error).message).toMatch(/cannot be given up right now/);
    expect((error as Error).message).not.toMatch(/pNFT|Settle|bytes/);
    expect(hoisted.simulated).toHaveLength(0);
    expect(hoisted.sent).toHaveLength(0);
    hoisted.memo = "x".repeat(100);
    await expect(playerSettle(wallet, LOAN("drawn"))).resolves.toMatchObject({ signature: "sig" });
  });

  it("a failure that is not Token Metadata's or Auth Rules' is not the rule set's: Repay, Give up and Take back go on with the Foundation's build", async () => {
    hoisted.failingProgram = "6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq";
    hoisted.acceptCall = -1;
    const { reclaimWithDebt, playerSettle, reclaimUndrawn } = await import("../src/lib/exits");
    for (const [state, run] of [
      ["drawn", () => reclaimWithDebt(wallet, LOAN("drawn"))],
      ["drawn", () => playerSettle(wallet, LOAN("drawn"))],
      ["deposited", () => reclaimUndrawn(wallet, MINT)],
    ] as const) {
      hoisted.state = state;
      hoisted.simulated = [];
      hoisted.sent = [];
      await expect(run()).resolves.toBeTruthy();
      expect(hoisted.simulated).toHaveLength(1);
      expect(hoisted.sent).toHaveLength(1);
    }
  });

  it("an error from the network while simulating is a plain sentence, not the network's own text", async () => {
    hoisted.simulateThrows = true;
    const { reclaimWithDebt } = await import("../src/lib/exits");
    const error = await reclaimWithDebt(wallet, LOAN("drawn")).catch((e: Error) => e);
    expect((error as Error).message).toMatch(/Try again in a moment/);
    expect((error as Error).message).not.toMatch(/429|rate limited|solana\.com/);
    expect(hoisted.sent).toHaveLength(0);
  });

  it("stops with a plain sentence when the network accepts neither", async () => {
    hoisted.acceptCall = -1;
    const { reclaimWithDebt } = await import("../src/lib/exits");
    const { CANNOT_BE_MOVED } = await import("../src/lib/exitChain");
    await expect(reclaimWithDebt(wallet, LOAN("drawn"))).rejects.toThrow(CANNOT_BE_MOVED);
    expect(hoisted.simulated).toHaveLength(2);
    expect(hoisted.sent).toHaveLength(0);
  });

  it("stops with a plain sentence when the Card has no Metadata", async () => {
    hoisted.metadata = undefined;
    const { reclaimWithDebt } = await import("../src/lib/exits");
    const { DETAILS_UNREADABLE } = await import("../src/lib/exitChain");
    await expect(reclaimWithDebt(wallet, LOAN("drawn"))).rejects.toThrow(DETAILS_UNREADABLE);
    expect(hoisted.sent).toHaveLength(0);
  });
});

describe("Take back never pays", () => {
  it("refuses a drawn Loan before the wallet is asked, whether it was drawn before or after the screen read it", async () => {
    hoisted.metadata = real;
    hoisted.state = "drawn";
    const { reclaimUndrawn } = await import("../src/lib/exits");
    const { LOAN_CHANGED } = await import("../src/lib/exitChain");
    const signTransaction = vi.fn(async (b: Uint8Array) => b);
    const asked = { name: "W", address: PLAYER, signTransaction } as never;
    await expect(reclaimUndrawn(asked, MINT)).rejects.toThrow(LOAN_CHANGED);
    const loans = await import("../src/lib/loans");
    vi.spyOn(loans, "fetchLoanForCard").mockResolvedValueOnce(LOAN("drawn"));
    await expect(reclaimUndrawn(asked, MINT)).rejects.toThrow(LOAN_CHANGED);
    expect(signTransaction).not.toHaveBeenCalled();
    expect(hoisted.sent).toHaveLength(0);
  });
});
