import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { tokenAccess } from "@/server/tokenPack/ownership";
import { type ControlCase, controlCases, type Recording } from "../scripts/record-control-fixtures";
import { bytes } from "./helpers/chainOwnership";
import { replay } from "./helpers/replayRecording";

// Ticket 298's cases, recorded on mainnet, replayed through the production rule: the stated controller may claim, a
// stranger may not, and a refusal says why in words.
const dir = join(import.meta.dirname, "fixtures/control");
const stranger = "2ukWGyTkmnE5M1ZBJky4NPc2BH2F4rQ51hy6wgHNbNtV";
const other = "BHmQL25aX2HhY2o6zrdJAVomzfkPGH9TAzpYSW1hoWVo";

const recordings = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.replace(/\.json$/, "") as keyof typeof controlCases);
it("replays every case of the design", () => {
  expect(recordings.sort()).toEqual(Object.keys(controlCases).sort());
});

for (const name of recordings) {
  const probe: ControlCase = controlCases[name];
  const record: Recording = JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8"));
  const access = (wallet: string) => tokenAccess("mainnet", replay(record, wallet), wallet, probe.mint);
  const { controller } = probe;

  if (controller?.proof === "wallet")
    it(`${name}: its ${controller.rule} may claim, and a stranger is told who may`, async () => {
      expect(await access(controller.address)).toEqual({ allowed: true, controller });
      const refused = await access(controller.address === stranger ? other : stranger);
      expect(refused).toMatchObject({ allowed: false, reason: "not-controller" });
      if (!refused.allowed) expect(refused.words).toContain(`${controller.address.slice(0, 4)}…`);
    });
  else if (controller)
    it(`${name}: its Squads vault cannot sign, so a wallet is shown how the multisig names one`, async () => {
      expect(await access(stranger)).toMatchObject({
        allowed: false,
        reason: "multisig",
        vault: controller.address,
      });
      expect(await access(controller.address)).toMatchObject({ allowed: false, reason: "not-a-wallet" });
    });
  else
    it(`${name}: nobody may claim, and the refusal says why`, async () => {
      const refused = await access(stranger);
      expect(refused).toMatchObject({ allowed: false });
      if (!refused.allowed) {
        expect(refused.reason).toBe(name === "neet" ? "holder-rewards" : "no-controller");
        expect(refused.words).toMatch(/^Nobody can set up this token's page/);
      }
    });
}

/** A recorded case with one account's bytes changed: the field the recordings alone cannot tell apart. */
function variant(
  name: keyof typeof controlCases,
  at: number,
  change: (data: Buffer) => void,
  owner?: string,
) {
  const record: Recording = JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8"));
  const account = record.accounts[at];
  if (!account) throw Error(`${name} has no account ${at}`);
  const data = Buffer.from(account.data[0], "base64");
  change(data);
  record.accounts[at] = {
    ...account,
    owner: owner ?? account.owner,
    data: [data.toString("base64"), "base64"],
  };
  const { mint } = controlCases[name];
  return (wallet: string) => tokenAccess("mainnet", replay(record, wallet), wallet, mint);
}
const [curve, sharing, pool] = [2, 3, 4];
const pumpcadeAdmin = "5RQXPWPaLZ7kE8X29BkWeYknV3CMoZ6e7dVRNGkmak8i";
it.each([
  [
    "a coin on its curve converted to holder rewards",
    "justmemecoin",
    curve,
    (d: Buffer) => {
      d[124] = 1;
    },
  ],
  [
    "a graduated coin whose pool pays holders",
    "pino",
    pool,
    (d: Buffer) => {
      d[270] = 1;
    },
  ],
] as const)("nobody may claim %s", async (_, name, at, change) => {
  const { controller } = controlCases[name];
  expect(await variant(name, at, change)(controller?.address ?? stranger)).toMatchObject({
    allowed: false,
    reason: "holder-rewards",
  });
});
it.each([
  [
    "paused",
    (d: Buffer) => {
      d[10] = 0;
    },
  ],
  [
    "version 1",
    (d: Buffer) => {
      d[9] = 1;
    },
  ],
  [
    "for another mint",
    (d: Buffer) => {
      d[11] ^= 1;
    },
  ],
  ["with no admin", (d: Buffer) => d.fill(0, 43, 75)],
] as const)("a fee-sharing config %s names no admin", async (_, change) => {
  expect(await variant("pumpcade", sharing, change)(pumpcadeAdmin)).toMatchObject({
    allowed: false,
    reason: "no-controller",
  });
});
it("a look-alike fee-sharing config owned by another program names no admin", async () => {
  const lookalike = variant("pumpcade", sharing, () => {}, "11111111111111111111111111111111");
  expect(await lookalike(pumpcadeAdmin)).toMatchObject({ allowed: false, reason: "no-controller" });
});
it("a pool for another mint is not the coin's: the curve's creator decides", async () => {
  const curveCreator = "AB5EUPJjBSAoGqWCAQ3EHPSTbBarsAMEf6TJi7tibo2D";
  const access = variant("troll", pool, (d) => {
    d[43] ^= 1;
  });
  expect(await access(curveCreator)).toMatchObject({ allowed: true });
  expect(await access(controlCases.troll.controller.address)).toMatchObject({
    allowed: false,
    reason: "not-controller",
  });
});
it("reads the pool at the quote mint the curve names, in a second read", async () => {
  const record: Recording = JSON.parse(readFileSync(join(dir, "brok.json"), "utf8"));
  const rpc = replay(record, stranger);
  await tokenAccess("mainnet", rpc, stranger, controlCases.brok.mint);
  expect(rpc.reads).toEqual([[stranger, ...record.addresses.slice(0, 4)], [record.addresses[4]]]);
});
it("pump.fun's mint authority, the update authority of its coins, controls none of them", async () => {
  const record: Recording = JSON.parse(readFileSync(join(dir, "justmemecoin.json"), "utf8"));
  const pumpMintAuthority = "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM";
  const rpc = replay(record, pumpMintAuthority);
  expect(await tokenAccess("mainnet", rpc, pumpMintAuthority, controlCases.justmemecoin.mint)).toMatchObject({
    allowed: false,
    reason: "not-a-wallet",
  });
  expect(rpc.reads).toEqual([]);
});

it("nobody may claim a coin whose pump.fun creator is a program address but not its fee-sharing config", async () => {
  const program = "7MGA7X5irivK4gTJVNbHwrSS31jYtRwC8ybW6Q2utTAd";
  const access = variant("justmemecoin", curve, (d) => d.set(bytes(program), 49));
  expect(await access(stranger)).toMatchObject({
    allowed: false,
    reason: "no-controller",
    words: expect.stringContaining("program address"),
  });
});
it("an update authority burned to the incinerator controls nothing", async () => {
  const access = variant("bonk", 1, (d) => d.set(bytes("1nc1nerator11111111111111111111111111111111"), 1));
  expect(await access(stranger)).toMatchObject({ allowed: false, reason: "no-controller" });
});
