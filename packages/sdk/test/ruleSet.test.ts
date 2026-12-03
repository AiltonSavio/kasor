// Which rule set a pNFT exit passes: the one the Metadata names, or, when its shape is one the reader cannot place, the
// Foundation's and then none, each simulated. Built here through an in-memory port: the Metadata as bytes, a simulation
// that says which program failed.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Address, address, getAddressEncoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  AUTH_RULES_PROGRAM_ADDRESS,
  chooseRuleSet,
  decodeNamedRuleSet,
  FOUNDATION_RULE_SET_ADDRESS,
  failedProgramFromLogs,
  KASOR_PROGRAM_ADDRESS,
  type RuleSetSimulation,
  TOKEN_METADATA_PROGRAM_ADDRESS,
} from "../src";

const fixture = fileURLToPath(
  new URL("../../../programs/kasor/tests/fixtures/pnft/pnft_metadata.devnet.json", import.meta.url),
);
/** A real devnet Card's Metadata: it names the Foundation's rule set. */
const REAL = new Uint8Array(Buffer.from(JSON.parse(readFileSync(fixture, "utf8")).data, "base64"));
const CARD = address("HWHWmyw9qKAisv7W4cjo5wpakoWVA8Nj42WWyjHS3Jyv");
const OTHER_RULE_SET = address("2MLihw14FcQM6araywX75XwmRsnPLwQvqHuEjWhU8zD5");
const CC_POLICY_PROGRAM = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");

const foundationAt = () =>
  Buffer.from(REAL).indexOf(Buffer.from(getAddressEncoder().encode(FOUNDATION_RULE_SET_ADDRESS)));

/** The real Metadata naming another rule set. */
function naming(key: Address): Uint8Array {
  const d = new Uint8Array(REAL);
  d.set(getAddressEncoder().encode(key), foundationAt());
  return d;
}

/** The real Metadata with its rule set's option set to none. */
function namingNone(): Uint8Array {
  const d = new Uint8Array(REAL);
  d[foundationAt() - 1] = 0;
  return d;
}

/** The real Metadata with token standard 9, which Metaplex does not define: the reader cannot place it. */
function unknownShape(): Uint8Array {
  const data = new Uint8Array(REAL);
  const view = new DataView(data.buffer);
  let at = 1 + 32 + 32; // key, update authority, mint
  for (let i = 0; i < 3; i++) at += 4 + view.getUint32(at, true); // name, symbol, uri
  at += 2; // seller fee
  at += data[at] === 1 ? 1 + 4 + view.getUint32(at + 1, true) * 34 : 1; // creators
  at += 2; // primary sale happened, is mutable
  at += data[at] === 1 ? 2 : 1; // edition nonce
  data[at + 1] = 9; // token standard, after its option flag
  return data;
}

const refusedBy = (failedProgram?: Address): RuleSetSimulation => ({
  ok: false,
  error: "simulation failed",
  programError: "Refused",
  ...(failedProgram ? { failedProgram } : {}),
});

/** Builds a stand-in transaction naming its rule set, and records what was built and simulated. */
function world(metadata: Uint8Array | null, simulate: (ruleSet: Address | null) => RuleSetSimulation) {
  const built: (Address | null)[] = [];
  const simulatedTxs: { ruleSet: Address | null }[] = [];
  const port = {
    readMetadata: async (card: Address) => (card === CARD ? metadata : null),
    simulate: async (tx: { ruleSet: Address | null }) => {
      simulatedTxs.push(tx);
      return simulate(tx.ruleSet);
    },
  };
  const build = async (ruleSet: Address | null) => {
    built.push(ruleSet);
    return { ruleSet };
  };
  return {
    port,
    build,
    built,
    get simulated() {
      return simulatedTxs.map((tx) => tx.ruleSet);
    },
    simulatedTxs,
    choose: () => chooseRuleSet(CARD, build, port),
  };
}

describe("the fixtures", () => {
  it("read as the case each stands for", () => {
    expect(decodeNamedRuleSet(REAL)).toEqual({ kind: "some", key: FOUNDATION_RULE_SET_ADDRESS });
    expect(decodeNamedRuleSet(naming(OTHER_RULE_SET))).toEqual({ kind: "some", key: OTHER_RULE_SET });
    expect(decodeNamedRuleSet(namingNone())).toEqual({ kind: "none" });
    expect(decodeNamedRuleSet(unknownShape())).toEqual({ kind: "unknown" });
  });
});

describe("a Metadata that names its rule set", () => {
  it("builds once with the rule set it names, without simulating", async () => {
    const w = world(naming(OTHER_RULE_SET), () => refusedBy(TOKEN_METADATA_PROGRAM_ADDRESS));
    expect(await w.choose()).toEqual({
      kind: "named",
      ruleSet: OTHER_RULE_SET,
      built: { ruleSet: OTHER_RULE_SET },
    });
    expect(w.built).toEqual([OTHER_RULE_SET]);
    expect(w.simulated).toEqual([]);
  });

  it("builds once with none when the Metadata names none", async () => {
    const w = world(namingNone(), () => refusedBy(TOKEN_METADATA_PROGRAM_ADDRESS));
    expect(await w.choose()).toEqual({ kind: "named", ruleSet: null, built: { ruleSet: null } });
    expect(w.simulated).toEqual([]);
  });
});

describe("a Metadata whose shape the reader cannot place", () => {
  it("uses the Foundation's rule set when the network accepts it, after one simulation", async () => {
    const w = world(unknownShape(), () => ({ ok: true }));
    expect(await w.choose()).toEqual({
      kind: "guessed",
      ruleSet: FOUNDATION_RULE_SET_ADDRESS,
      built: { ruleSet: FOUNDATION_RULE_SET_ADDRESS },
    });
    expect(w.simulated).toEqual([FOUNDATION_RULE_SET_ADDRESS]);
  });

  it("tries none when Token Metadata refuses the Foundation's, and returns what the network accepted", async () => {
    const w = world(unknownShape(), (ruleSet) =>
      ruleSet === FOUNDATION_RULE_SET_ADDRESS ? refusedBy(TOKEN_METADATA_PROGRAM_ADDRESS) : { ok: true },
    );
    expect(await w.choose()).toEqual({ kind: "guessed", ruleSet: null, built: { ruleSet: null } });
    expect(w.simulated).toEqual([FOUNDATION_RULE_SET_ADDRESS, null]);
  });

  it("returns the very attempt the network accepted, not a second build of it", async () => {
    const w = world(unknownShape(), (ruleSet) =>
      ruleSet === FOUNDATION_RULE_SET_ADDRESS ? refusedBy(AUTH_RULES_PROGRAM_ADDRESS) : { ok: true },
    );
    const choice = await w.choose();
    expect(choice.kind === "guessed" && choice.built).toBe(w.simulatedTxs[1]);
    expect(w.built).toEqual([FOUNDATION_RULE_SET_ADDRESS, null]);
  });

  it("says the Card cannot be moved, with each candidate's failure, when Token Metadata or Auth Rules refuse both", async () => {
    for (const judge of [TOKEN_METADATA_PROGRAM_ADDRESS, AUTH_RULES_PROGRAM_ADDRESS]) {
      const w = world(unknownShape(), () => refusedBy(judge));
      expect(await w.choose()).toEqual({
        kind: "cannot-be-moved",
        failures: [
          { ruleSet: FOUNDATION_RULE_SET_ADDRESS, failure: refusedBy(judge) },
          { ruleSet: null, failure: refusedBy(judge) },
        ],
      });
      expect(w.simulated).toEqual([FOUNDATION_RULE_SET_ADDRESS, null]);
    }
  });

  it("keeps the Foundation's build after one simulation when any other program, or none named, fails it", async () => {
    for (const failedProgram of [CC_POLICY_PROGRAM, KASOR_PROGRAM_ADDRESS, undefined]) {
      const w = world(unknownShape(), () => refusedBy(failedProgram));
      expect(await w.choose(), String(failedProgram)).toEqual({
        kind: "failed-elsewhere",
        ruleSet: FOUNDATION_RULE_SET_ADDRESS,
        built: { ruleSet: FOUNDATION_RULE_SET_ADDRESS },
        failure: refusedBy(failedProgram),
      });
      expect(w.simulated).toEqual([FOUNDATION_RULE_SET_ADDRESS]);
      expect(w.built).toEqual([FOUNDATION_RULE_SET_ADDRESS]);
    }
  });

  it("keeps the Foundation's build when Token Metadata refuses it and none fails elsewhere", async () => {
    const w = world(unknownShape(), (ruleSet) =>
      refusedBy(ruleSet === FOUNDATION_RULE_SET_ADDRESS ? TOKEN_METADATA_PROGRAM_ADDRESS : CC_POLICY_PROGRAM),
    );
    expect(await w.choose()).toMatchObject({
      kind: "failed-elsewhere",
      ruleSet: FOUNDATION_RULE_SET_ADDRESS,
      built: { ruleSet: FOUNDATION_RULE_SET_ADDRESS },
      failure: refusedBy(CC_POLICY_PROGRAM),
    });
    expect(w.built).toEqual([FOUNDATION_RULE_SET_ADDRESS, null]);
  });

  it("says the network could not be asked when a simulation throws, and goes no further", async () => {
    const w = world(unknownShape(), () => {
      throw new Error("429 Too Many Requests");
    });
    const choice = await w.choose();
    expect(choice.kind).toBe("could-not-check");
    expect(choice.kind === "could-not-check" && String(choice.error)).toMatch(/429/);
    expect(w.simulated).toEqual([FOUNDATION_RULE_SET_ADDRESS]);
  });
});

describe("a Card with no Metadata", () => {
  it("builds nothing", async () => {
    const w = world(null, () => ({ ok: true }));
    expect(await w.choose()).toEqual({ kind: "no-metadata" });
    expect(w.built).toEqual([]);
  });
});

describe("which program a simulation failed in", () => {
  it("names the innermost failing program, the one whose line comes first", () => {
    const logs = [
      "Program DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh invoke [1]",
      "Program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s invoke [2]",
      "Program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s failed: custom program error: 0x1",
      "Program DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh failed: custom program error: 0x1",
    ];
    expect(failedProgramFromLogs(logs)).toBe("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
    expect(failedProgramFromLogs(["Program x invoke [1]", "Program x success"])).toBeUndefined();
  });
});
