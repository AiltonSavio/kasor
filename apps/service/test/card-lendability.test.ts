import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type CardStandard,
  COLLECTOR_CRYPT_PNFT_COLLECTION,
  findConfigPda,
  findKasorPda,
  findPnftTokenAddress,
  findPoolTokenAddress,
  getCompressedLookupTableAddresses,
  getConfigEncoder,
  getLoanEncoder,
  getPnftLookupTableAddresses,
  KASOR_PROGRAM_ADDRESS,
  LoanState,
  quoteStandardName,
  readCompressedCard,
  STANDARD_COMPRESSED,
  STANDARD_CORE,
  STANDARD_LEGACY,
  STANDARD_PNFT,
} from "@kasor/sdk";
import { type Address, address, getAddressEncoder, lamports } from "@solana/kit";
import type { LiteSVM } from "litesvm";
import { describe, expect, it } from "vitest";
import { type AttestDeps, attestDraw, preflightDraw, resetProgramHashCacheForTests } from "../src/attestor";
import { CORE_PROGRAM } from "../src/core";
import { UPGRADEABLE_LOADER } from "../src/program-hash";
import {
  LEGACY_METADATA,
  LEGACY_MINT,
  LEGACY_MINT_ACCOUNT,
  legacyToken,
  tokenStandardTagAt,
} from "./legacy-fixtures";
import {
  collectionKeyAt,
  collectorCryptTableEntries,
  custodyHolds,
  DEVNET_REVIEWED_REVISION,
  PNFT_METADATA,
  PNFT_MINT,
  PNFT_MINT_ACCOUNT,
  PNFT_RULE_SET,
  patched,
  quoteFor,
} from "./pnft-fixtures";
import {
  CARD,
  CC_PROGRAM,
  COLLECTION,
  collectionAccount,
  coreAsset,
  fakeCc,
  fakeChain,
  loanAddress,
  loanFor,
  lookupTableFor,
  NOW,
  OPEN_GATES,
  REAL_PRICE,
  REAL_QUOTE,
  REAL_WINDOW_END,
  USDC,
  USDC_MINT,
  world,
} from "./support";
import { svmChain } from "./svm-chain";

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../programs/kasor/tests/fixtures/${name}.json`, import.meta.url), "utf8"),
  );
const compressed = readCompressedCard(
  fixture("cnft/das_get_asset").result,
  fixture("cnft/das_get_asset_proof").result,
  {
    depth: 20,
    canopyDepth: 14,
  },
);
if (!compressed) throw new Error("Invalid DAS fixture");
const core = fixture("accounts/card");
const standards = {
  core: { card: address(core.pubkey), standard: STANDARD_CORE },
  pnft: { card: PNFT_MINT, standard: STANDARD_PNFT },
  legacy: { card: LEGACY_MINT, standard: STANDARD_LEGACY },
  compressed: { card: compressed.card, standard: STANDARD_COMPRESSED },
};

async function setup(kind: CardStandard) {
  const { state, attestor, player } = await world();
  state.accounts.delete(CARD);
  const { card, standard } = standards[kind];
  const [custody] = await findKasorPda("custody", card);
  const loan = loanFor(player.address, { card, standard });
  state.loans = new Map([[await loanAddress(card), loan]]);
  const tables = {
    collectorCryptEntries: collectorCryptTableEntries(),
    usdcMint: USDC_MINT,
    rentVault: address("HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk"),
  };
  const table = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");
  const deps: AttestDeps = {
    ...OPEN_GATES,
    attestor,
    chain: fakeChain(state),
    cc: fakeCc({ kind: "window", windowEnd: REAL_WINDOW_END, price: REAL_PRICE }),
    now: () => NOW,
    lookupTables: await lookupTableFor(),
    pnft: { reviewedRuleSetRevision: DEVNET_REVIEWED_REVISION },
    legacy: {},
    compressed: {},
  };
  if (kind === "core") {
    const data = new Uint8Array(Buffer.from(core.account.data[0], "base64"));
    data.set(getAddressEncoder().encode(custody), 1);
    state.accounts.set(card, { address: card, owner: CORE_PROGRAM, data });
  } else if (kind === "compressed") {
    if (!compressed) throw new Error("Invalid DAS fixture");
    state.compressed = new Map([[card, { ...compressed, owner: custody, delegate: custody }]]);
    deps.compressedLookupTables = {
      [table]: await getCompressedLookupTableAddresses({
        ...tables,
        destinations: [address(REAL_QUOTE.destinationOwner)],
      }),
    };
  } else {
    deps.pnftLookupTables = { [table]: await getPnftLookupTableAddresses(tables) };
    const accounts =
      kind === "pnft"
        ? [PNFT_MINT_ACCOUNT, PNFT_METADATA, PNFT_RULE_SET, ...Object.values(await custodyHolds(custody))]
        : [LEGACY_MINT_ACCOUNT, LEGACY_METADATA, await legacyToken(custody)];
    for (const account of accounts) state.accounts.set(account.address, account);
  }
  const quote = quoteFor({
    card,
    custody,
    base: REAL_QUOTE,
    ccProgram: CC_PROGRAM,
    usdcMint: USDC_MINT,
    standard: quoteStandardName(kind),
  });
  const request = { card, player: player.address, principal: 20n * USDC };
  async function check(expected: string) {
    const preflight = await preflightDraw({ ...request, price: REAL_PRICE }, deps);
    const signing = await attestDraw(
      { ...request, termsVersion: 3, maxFee: 200_000n, minDeadline: NOW + 900n, quote },
      deps,
    );
    expect(signing.ok ? "yes" : signing.reason).toBe(expected);
    const verdict = (result: typeof preflight | typeof signing) =>
      result.ok ? { ok: true } : { kind: result.kind, reason: result.reason, message: result.message };
    expect(preflight.ok).toBe(signing.ok);
    expect(preflight.ok ? "yes" : preflight.reason).toBe(expected);
    expect(verdict(preflight)).toEqual(verdict(signing));
  }
  return { deps, request, state, loan, check, custody, quote };
}

async function inSvm({ deps, request, state, loan }: Awaited<ReturnType<typeof setup>>) {
  const { newSvm } = await import(
    fileURLToPath(new URL("../../../packages/sdk/test/litesvm.ts", import.meta.url))
  );
  const svm: LiteSVM = await newSvm(deps.attestor.address);
  function put(address: Address, data: Uint8Array, programAddress = KASOR_PROGRAM_ADDRESS as Address) {
    svm.setAccount({
      address,
      data,
      programAddress,
      lamports: lamports(100_000_000n),
      executable: false,
      space: BigInt(data.length),
    });
  }
  put((await findConfigPda())[0], new Uint8Array(getConfigEncoder().encode(state.config)));
  put(await loanAddress(request.card), new Uint8Array(getLoanEncoder().encode(loan)));
  for (const account of state.accounts.values()) put(account.address, account.data, account.owner);
  // DAS is an indexer outside the VM. The Loan and collection are read through LiteSVM.
  deps.chain = { ...svmChain(svm, {}, [], request.card), compressedCard: deps.chain.compressedCard };
}

describe.each(Object.keys(standards) as CardStandard[])("%s resumed Deposit", (kind) => {
  it("agrees in LiteSVM", async () => {
    const t = await setup(kind);
    await inSvm(t);
    await t.check("yes");
  });
  it("agrees on a lendable Card", async () => {
    await (await setup(kind)).check("yes");
  });
  it("refuses a drawn Loan before checking the holder while the Card is still in Custody", async () => {
    const t = await setup(kind);
    t.loan.state = LoanState.Drawn;
    await t.check("loan-already-drawn");
  });
  it("refuses another Player's Loan before checking the holder", async () => {
    const t = await setup(kind);
    t.loan.player = CC_PROGRAM;
    await t.check("not-the-loans-player");
  });
  it("refuses an unknown Loan standard", async () => {
    const t = await setup(kind);
    t.loan.standard = 7;
    await t.check("unsupported-standard");
  });
  it.each(["Config", "Loan", "Card", "Pool"])("reports a failed %s read", async (read) => {
    const t = await setup(kind);
    if (read === "Config") t.deps.chain.getConfig = unreachable;
    else if (read === "Loan") t.deps.chain.getLoan = unreachable;
    else failRead(t.deps, read === "Card" ? t.request.card : await findPoolTokenAddress(USDC_MINT));
    await t.check("chain-unreachable");
  });
  if (kind !== "core") {
    it.each(["different hash", "program read fails", "program data read fails"])(
      "cc_buyback %s",
      async (problem) => {
        const t = await setup(kind);
        resetProgramHashCacheForTests();
        const gate = t.deps[kind];
        if (gate === "off") throw new Error("Expected enabled gate");
        gate.ccBuybackHash = "0".repeat(64);
        const data = new Uint8Array(36);
        data[0] = 2;
        data.set(getAddressEncoder().encode(t.custody), 4);
        t.state.accounts.set(CC_PROGRAM, { address: CC_PROGRAM, owner: UPGRADEABLE_LOADER, data });
        const program = new Uint8Array(46);
        program[0] = 3;
        program[45] = 1;
        t.state.accounts.set(t.custody, { address: t.custody, owner: UPGRADEABLE_LOADER, data: program });
        if (problem !== "different hash")
          failRead(t.deps, problem === "program read fails" ? CC_PROGRAM : t.custody);
        await t.check(`${kind}-not-enabled`);
      },
    );
    it("checks the disabled gate before a drawn Loan", async () => {
      const t = await setup(kind);
      t.loan.state = LoanState.Drawn;
      t.deps[kind] = "off";
      await t.check(`${kind}-not-enabled`);
    });
    it("refuses a disabled standard", async () => {
      const t = await setup(kind);
      t.deps[kind] = "off";
      await t.check(`${kind}-not-enabled`);
    });
  }
  if (kind === "compressed" || kind === "core") {
    it("reports a failed collection read", async () => {
      const t = await setup(kind);
      failRead(t.deps, COLLECTION);
      await t.check("chain-unreachable");
    });
    it("keeps sizing ahead of an undecodable collection but an RPC failure ahead of sizing", async () => {
      const t = await setup(kind);
      t.state.accounts.set(COLLECTION, { ...collectionAccount(), data: new Uint8Array() });
      await t.check("card-encumbered");
      const request = { ...t.request, principal: 1n };
      expect(await preflightDraw(request, t.deps)).toMatchObject({ reason: "below-smallest-draw" });
      failRead(t.deps, COLLECTION);
      expect(await preflightDraw(request, t.deps)).toMatchObject({ reason: "chain-unreachable" });
    });
    it.each(["frozen", "unreadable"])("refuses the collection when %s", async (problem) => {
      const t = await setup(kind);
      if (problem === "frozen") t.state.accounts.set(COLLECTION, collectionAccount(true));
      else t.state.accounts.delete(COLLECTION);
      await t.check("card-encumbered");
    });
  }
});

it("requires the Player to hold a Core Card before Deposit and Custody to hold it on resume", async () => {
  const { request, state, check, deps } = await setup("core");
  const { card, player } = request;
  state.accounts.set(card, { ...coreAsset(player), address: card });
  await check("card-not-in-custody");
  state.loans.clear();
  expect(await preflightDraw(request, deps)).toMatchObject({ ok: true });
  state.accounts.set(card, { ...coreAsset(CC_PROGRAM), address: card });
  expect(await preflightDraw(request, deps)).toMatchObject({ ok: false, reason: "card-not-held" });
});

it.each(["core", "compressed"] as const)(
  "checks the %s collection before Deposit and keeps amount refusals first",
  async (kind) => {
    const { state, request, deps } = await setup(kind);
    const { card, player } = request;
    state.loans.clear();
    if (kind === "core") state.accounts.set(card, { ...coreAsset(player), address: card });
    else {
      const leaf = state.compressed?.get(card);
      if (!leaf) throw new Error("Missing leaf");
      state.compressed?.set(card, { ...leaf, owner: player, delegate: player });
    }
    state.accounts.set(COLLECTION, collectionAccount(true));
    expect(await preflightDraw(request, deps)).toMatchObject({ reason: "card-encumbered" });
    expect(await preflightDraw({ ...request, principal: 1n }, deps)).toMatchObject({
      reason: "below-smallest-draw",
    });
    state.accounts.delete(COLLECTION);
    expect(await preflightDraw(request, deps)).toMatchObject({ reason: "card-encumbered" });
  },
);

it("uses the Loan standard even when the account looks like another standard", async () => {
  const t = await setup("pnft");
  t.loan.standard = STANDARD_CORE;
  await t.check("card-not-in-custody");
});

async function unreachable(): Promise<never> {
  throw new Error("RPC unavailable");
}

function failRead(deps: AttestDeps, address: Address) {
  const read = deps.chain.getAccount;
  deps.chain.getAccount = async (key) => (key === address ? unreachable() : read(key));
}

describe.each(["pnft", "legacy"] as const)("%s token and metadata", (kind) => {
  const metadata = kind === "pnft" ? PNFT_METADATA : LEGACY_METADATA;
  const at = collectionKeyAt(metadata.data, COLLECTOR_CRYPT_PNFT_COLLECTION);
  const wrongKind = kind === "pnft" ? "card-not-a-pnft" : "card-not-a-legacy-nft";
  it.each(["token", "metadata"])("reports failed %s read", async (read) => {
    const t = await setup(kind);
    failRead(
      t.deps,
      read === "token" ? await findPnftTokenAddress(t.custody, t.request.card) : metadata.address,
    );
    await t.check("chain-unreachable");
  });
  it.each(["wrong collection", "unverified collection", "wrong standard", "missing metadata"])(
    "refuses %s",
    async (problem) => {
      const t = await setup(kind);
      if (problem === "missing metadata") t.state.accounts.delete(metadata.address);
      else
        t.state.accounts.set(
          metadata.address,
          patched(metadata, (data) => {
            if (problem === "wrong collection") data.set(getAddressEncoder().encode(CC_PROGRAM), at);
            else if (problem === "unverified collection") data[at - 1] = 0;
            else if (kind === "pnft") data[at - 3] = 0;
            else data[tokenStandardTagAt(data) + 1] = 4;
          }),
        );
      await t.check(problem.includes("collection") ? "card-not-collector-crypts" : wrongKind);
    },
  );
  it.each(["wrong holder", "wrong mint", "empty", "missing", "delegate", "close authority"])(
    "refuses a token account with %s",
    async (problem) => {
      const t = await setup(kind);
      const key = await findPnftTokenAddress(t.custody, t.request.card);
      const account = t.state.accounts.get(key);
      if (!account) throw new Error("Missing token fixture");
      if (problem === "missing") t.state.accounts.delete(key);
      else
        t.state.accounts.set(
          key,
          patched(account, (data) => {
            if (problem === "wrong holder") data.set(getAddressEncoder().encode(CC_PROGRAM), 32);
            if (problem === "wrong mint") data.set(getAddressEncoder().encode(CC_PROGRAM), 0);
            if (problem === "empty") data[64] = 0;
            if (problem === "delegate") data[72] = 1;
            if (problem === "close authority") data[129] = 1;
          }),
        );
      await t.check(
        problem === "delegate" || problem === "close authority" ? "card-encumbered" : "card-not-in-custody",
      );
    },
  );
});

it.each([0, 2])("refuses Legacy token state %i", async (state) => {
  const t = await setup("legacy");
  const token = await legacyToken(t.custody);
  t.state.accounts.set(
    token.address,
    patched(token, (data) => (data[108] = state)),
  );
  await t.check(state === 2 ? "card-encumbered" : "card-not-in-custody");
});

describe("pNFT transfer rules", () => {
  it.each(["rule set", "TokenRecord"])("reports failed %s read", async (read) => {
    const t = await setup("pnft");
    failRead(
      t.deps,
      read === "rule set" ? PNFT_RULE_SET.address : (await custodyHolds(t.custody)).record.address,
    );
    await t.check("chain-unreachable");
  });
  it("refuses a different rule set", async () => {
    const t = await setup("pnft");
    const at = collectionKeyAt(PNFT_METADATA.data, PNFT_RULE_SET.address);
    t.state.accounts.set(
      PNFT_METADATA.address,
      patched(PNFT_METADATA, (data) => data.set(getAddressEncoder().encode(CC_PROGRAM), at)),
    );
    await t.check("rule-set-not-allowed");
  });
  it.each(["missing", "unreviewed"])("refuses a %s rule set revision", async (problem) => {
    const t = await setup("pnft");
    if (problem === "missing") t.state.accounts.delete(PNFT_RULE_SET.address);
    else t.deps.pnft = { reviewedRuleSetRevision: DEVNET_REVIEWED_REVISION + 1 };
    await t.check("rule-set-revision-unreviewed");
  });
  it.each(["locked", "listed", "delegate", "delegate role", "locked transfer", "missing"])(
    "refuses a %s TokenRecord",
    async (problem) => {
      const t = await setup("pnft");
      const { record } = await custodyHolds(t.custody);
      if (problem === "missing") t.state.accounts.delete(record.address);
      else
        t.state.accounts.set(
          record.address,
          patched(record, (data) => {
            if (problem === "locked") data[2] = 1;
            if (problem === "listed") data[2] = 2;
            if (problem === "delegate role") data[5] = 1;
            if (problem === "delegate" || problem === "locked transfer") {
              const at = problem === "delegate" ? 4 : 6;
              data[at] = 1;
              data.set(getAddressEncoder().encode(CC_PROGRAM), at + 1);
            }
          }),
        );
      await t.check("card-encumbered");
    },
  );
});

describe("compressed Loan", () => {
  it.each([
    ["wrong holder", "card-not-in-custody"],
    ["delegate", "card-encumbered"],
    ["locked", "card-encumbered"],
    ["wrong tree", "card-not-collector-crypts"],
    ["wrong collection", "card-not-collector-crypts"],
    ["wrong index", "unsupported-standard"],
    ["missing leaf", "card-not-in-custody"],
    ["missing reader", "compressed-not-enabled"],
    ["failed DAS read", "chain-unreachable"],
    ["disabled and missing leaf", "compressed-not-enabled"],
  ])("refuses %s", async (problem, expected) => {
    const t = await setup("compressed");
    const { card } = t.request;
    const leaf = t.state.compressed?.get(card);
    if (!leaf) throw new Error("Missing DAS fixture");
    if (problem === "wrong holder") leaf.owner = CC_PROGRAM;
    if (problem === "delegate") leaf.delegate = CC_PROGRAM;
    if (problem === "locked") leaf.locked = true;
    if (problem === "wrong tree") leaf.tree = CC_PROGRAM;
    if (problem === "wrong collection") leaf.collection = CC_PROGRAM;
    if (problem === "wrong index") leaf.leaf = { ...leaf.leaf, index: leaf.leaf.index + 1 };
    if (problem.endsWith("missing leaf")) t.state.compressed?.clear();
    if (problem === "disabled and missing leaf") t.deps.compressed = "off";
    if (problem === "missing reader") t.deps.chain.compressedCard = undefined;
    if (problem === "failed DAS read") t.deps.chain.compressedCard = unreachable;
    await t.check(expected);
  });
});

it.each(["missing", "malformed"])("refuses a %s Core asset", async (problem) => {
  const t = await setup("core");
  const { card } = t.request;
  if (problem === "missing") t.state.accounts.delete(card);
  else t.state.accounts.set(card, { address: card, owner: CORE_PROGRAM, data: new Uint8Array() });
  await t.check("card-not-in-custody");
});

it("discovery precedence before Deposit: no Loan and no compressed Card while the gate is off", async () => {
  const t = await setup("compressed");
  t.state.loans.clear();
  t.state.compressed?.clear();
  t.deps.compressed = "off";
  expect(await preflightDraw(t.request, t.deps)).toMatchObject({ reason: "unsupported-standard" });
  expect(
    await attestDraw(
      { ...t.request, termsVersion: 3, maxFee: 200_000n, minDeadline: NOW + 900n, quote: t.quote },
      t.deps,
    ),
  ).toMatchObject({ reason: "loan-not-found" });
});
