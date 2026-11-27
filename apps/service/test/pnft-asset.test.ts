import { COLLECTOR_CRYPT_PNFT_COLLECTION } from "@card-margin/sdk";
import { type Address, address, getAddressEncoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { RawAccount } from "../src/chain";
import {
  checkRuleSetRevision,
  decodeTokenAccount,
  decodeTokenRecord,
  readCustodyHolding,
  readPnftMetadata,
} from "../src/pnft-asset";
import {
  AUTH_RULES_PROGRAM_ADDRESS,
  collectionKeyAt,
  custodyHolds,
  DEVNET_REVIEWED_REVISION,
  FOUNDATION_RULE_SET_ADDRESS,
  PNFT_METADATA,
  PNFT_MINT,
  PNFT_RULE_SET,
  patched,
} from "./pnft-fixtures";

const CUSTODY = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
const STRANGER = address("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z");
const key = (a: Address) => getAddressEncoder().encode(a);

describe("a pNFT's Metadata, read the way the program reads it", () => {
  it("accepts the real devnet pNFT: Collector Crypt's verified collection and the Foundation rule set", () => {
    expect(readPnftMetadata(PNFT_MINT, PNFT_METADATA)).toEqual({
      ok: true,
      ruleSet: FOUNDATION_RULE_SET_ADDRESS,
    });
  });

  it("refuses Metadata that is missing, owned by another program, or for another mint", () => {
    expect(readPnftMetadata(PNFT_MINT, null)).toMatchObject({ ok: false, problem: "metadata-unreadable" });
    expect(readPnftMetadata(PNFT_MINT, { ...PNFT_METADATA, owner: STRANGER })).toMatchObject({
      ok: false,
      problem: "metadata-unreadable",
    });
    expect(readPnftMetadata(STRANGER, PNFT_METADATA)).toMatchObject({
      ok: false,
      problem: "metadata-unreadable",
    });
    expect(
      readPnftMetadata(
        PNFT_MINT,
        patched(PNFT_METADATA, (d) => d.fill(255, 70)),
      ),
    ).toMatchObject({
      ok: false,
      problem: "metadata-unreadable",
    });
  });

  it("refuses a token standard that is not programmable, a collection that is not verified, and another collection", () => {
    const at = collectionKeyAt(PNFT_METADATA.data, COLLECTOR_CRYPT_PNFT_COLLECTION);
    expect(
      readPnftMetadata(
        PNFT_MINT,
        patched(PNFT_METADATA, (d) => (d[at - 3] = 0)),
      ),
    ).toMatchObject({
      ok: false,
      problem: "not-a-pnft",
    });
    expect(
      readPnftMetadata(
        PNFT_MINT,
        patched(PNFT_METADATA, (d) => (d[at - 1] = 0)),
      ),
    ).toMatchObject({
      ok: false,
      problem: "not-collector-crypts",
    });
    expect(
      readPnftMetadata(
        PNFT_MINT,
        patched(PNFT_METADATA, (d) => d.set(key(STRANGER), at)),
      ),
    ).toMatchObject({
      ok: false,
      problem: "not-collector-crypts",
    });
  });

  it("refuses a rule set that is not the Foundation one, and says which", () => {
    const at = Buffer.from(PNFT_METADATA.data).indexOf(Buffer.from(key(FOUNDATION_RULE_SET_ADDRESS)));
    const result = readPnftMetadata(
      PNFT_MINT,
      patched(PNFT_METADATA, (d) => d.set(key(STRANGER), at)),
    );
    expect(result).toMatchObject({ ok: false, problem: "rule-set-not-allowed" });
    expect(JSON.stringify(result)).toContain(STRANGER);
  });
});

describe("the rule set's latest revision against the one reviewed for the cluster", () => {
  it("accepts the revision that was reviewed (devnet 2), and a Card that names no rule set", () => {
    expect(
      checkRuleSetRevision(FOUNDATION_RULE_SET_ADDRESS, PNFT_RULE_SET, DEVNET_REVIEWED_REVISION),
    ).toMatchObject({ ok: true });
    expect(checkRuleSetRevision(null, null, DEVNET_REVIEWED_REVISION)).toMatchObject({ ok: true });
  });

  it("refuses a newer revision and an older one, with both numbers in the detail", () => {
    for (const reviewed of [1, 3]) {
      const result = checkRuleSetRevision(FOUNDATION_RULE_SET_ADDRESS, PNFT_RULE_SET, reviewed);
      expect(result).toMatchObject({ ok: false, problem: "rule-set-revision-unreviewed" });
      expect(JSON.stringify(result)).toContain(`latest revision is 2, the one reviewed is ${reviewed}`);
    }
  });

  it("refuses a rule set account that is missing, at another address, owned by another program, or not a rule set", () => {
    const bad = [
      null,
      { ...PNFT_RULE_SET, address: STRANGER },
      { ...PNFT_RULE_SET, owner: STRANGER },
      patched(PNFT_RULE_SET, (d) => (d[0] = 0)),
      { ...PNFT_RULE_SET, data: PNFT_RULE_SET.data.slice(0, 40) },
    ] as (RawAccount | null)[];
    for (const account of bad) {
      expect(
        checkRuleSetRevision(FOUNDATION_RULE_SET_ADDRESS, account, DEVNET_REVIEWED_REVISION),
      ).toMatchObject({
        ok: false,
        problem: "rule-set-revision-unreviewed",
      });
    }
    expect(PNFT_RULE_SET.owner).toBe(AUTH_RULES_PROGRAM_ADDRESS);
  });
});

describe("the Custody's holding of the pNFT", () => {
  const read = async (change?: (held: Awaited<ReturnType<typeof custodyHolds>>) => void) => {
    const held = await custodyHolds(CUSTODY);
    change?.(held);
    return readCustodyHolding({ card: PNFT_MINT, custody: CUSTODY, token: held.token, record: held.record });
  };

  it("accepts a clean holding: one token, no delegate, an unlocked record without delegate", async () => {
    expect(await read()).toMatchObject({ ok: true });
  });

  it("refuses a token account that is not the Custody's, holds none, or sits at another address", async () => {
    expect(await read((h) => (h.token = patched(h.token, (d) => d.set(key(STRANGER), 32))))).toMatchObject({
      ok: false,
      problem: "not-in-custody",
    });
    expect(await read((h) => (h.token = patched(h.token, (d) => (d[64] = 0))))).toMatchObject({
      ok: false,
      problem: "not-in-custody",
    });
    expect(await read((h) => (h.token = { ...h.token, address: STRANGER }))).toMatchObject({
      ok: false,
      problem: "not-in-custody",
    });
    expect(await read((h) => (h.token = { ...h.token, owner: STRANGER }))).toMatchObject({
      ok: false,
      problem: "not-in-custody",
    });
    expect(
      await readCustodyHolding({ card: PNFT_MINT, custody: CUSTODY, token: null, record: null }),
    ).toMatchObject({ ok: false, problem: "not-in-custody" });
  });

  it("refuses an SPL delegate or a close authority on the token account", async () => {
    expect(await read((h) => (h.token = patched(h.token, (d) => (d[72] = 1))))).toMatchObject({
      ok: false,
      problem: "encumbered",
    });
    expect(await read((h) => (h.token = patched(h.token, (d) => (d[129] = 1))))).toMatchObject({
      ok: false,
      problem: "encumbered",
    });
  });

  it("refuses a locked or listed record, a record delegate, and a locked transfer", async () => {
    for (const patch of [
      (d: Uint8Array) => (d[2] = 1),
      (d: Uint8Array) => (d[2] = 2),
      // a delegate: the option tag, then the key (after a revision flag of 0)
      (d: Uint8Array) => {
        d[4] = 1;
        d.set(key(STRANGER), 5);
      },
      // a locked transfer, which comes after the delegate role (80-byte form): 3 flags (no revision, delegate, role) then it
      (d: Uint8Array) => {
        d[6] = 1;
        d.set(key(STRANGER), 7);
      },
    ]) {
      expect(await read((h) => (h.record = patched(h.record, patch)))).toMatchObject({
        ok: false,
        problem: "encumbered",
      });
    }
  });

  it("refuses a record that is missing, at another address, owned by another program, or unreadable", async () => {
    for (const change of [
      (h: Awaited<ReturnType<typeof custodyHolds>>) => (h.record = null as never),
      (h: Awaited<ReturnType<typeof custodyHolds>>) => (h.record = { ...h.record, address: STRANGER }),
      (h: Awaited<ReturnType<typeof custodyHolds>>) => (h.record = { ...h.record, owner: STRANGER }),
      (h: Awaited<ReturnType<typeof custodyHolds>>) => (h.record = patched(h.record, (d) => (d[0] = 0))),
    ]) {
      expect(await read(change)).toMatchObject({ ok: false, problem: "encumbered" });
    }
  });
});

describe("the two decoders", () => {
  it("read the 47-byte TokenRecord the older Token Metadata wrote, and refuse a length that is neither", async () => {
    const { record } = await custodyHolds(CUSTODY);
    expect(decodeTokenRecord(record.data.slice(0, 47))).toEqual({
      state: 0,
      delegate: null,
      lockedTransfer: null,
      delegateRole: null,
    });
    expect(decodeTokenRecord(record.data.slice(0, 60))).toBeNull();
  });

  it("read a record whose optional revision comes before its delegate", async () => {
    const { record } = await custodyHolds(CUSTODY);
    const data = new Uint8Array(80);
    data.set([11, 255, 0, 1], 0); // key, bump, unlocked, a revision present
    new DataView(data.buffer).setBigUint64(4, 7n, true);
    data[12] = 1; // a delegate present
    data.set(key(STRANGER), 13);
    expect(decodeTokenRecord(data)).toEqual({
      state: 0,
      delegate: STRANGER,
      lockedTransfer: null,
      delegateRole: null,
    });
    expect(record.data.length).toBe(80);
  });

  it("read a token account's delegate and close authority, and refuse a tag that is neither 0 nor 1", async () => {
    const { token } = await custodyHolds(CUSTODY);
    expect(decodeTokenAccount(token.data)).toMatchObject({
      mint: PNFT_MINT,
      owner: CUSTODY,
      amount: 1n,
      hasDelegate: false,
      hasCloseAuthority: false,
    });
    expect(decodeTokenAccount(patched(token, (d) => (d[72] = 2)).data)).toBeNull();
    expect(decodeTokenAccount(token.data.slice(0, 164))).toBeNull();
  });
});
