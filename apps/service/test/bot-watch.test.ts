import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { Harness } from "./bot-harness";
import { CC_PROGRAM } from "./support";

const tested = Uint8Array.of(1);
const changed = Uint8Array.of(2);
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const settings = { discoveryIntervalSecs: 10 };

it("reports an unreadable program once until it can read it", async () => {
  const h = await Harness.createPnft({}, settings);
  h.installCcBuyback(tested, tested, settings);
  h.accounts.delete(CC_PROGRAM);
  await h.bot.tick();
  h.now += 11;
  await h.bot.tick();
  expect(h.notices).toEqual([
    {
      event: "cc-buyback-changed",
      text: "Kasor: the deployed cc_buyback program could not be read, so the Bot cannot tell whether it is the one the pNFT, legacy NFT and compressed Card Settles were tested against. No pNFT, legacy NFT or compressed Card Loan is settled or forfeited until it can; a compressed Loan whose Card is confirmed lost is still closed.",
    },
  ]);
});

it("reports a changed program once and alerts again after recovery on the same Bot", async () => {
  const h = await Harness.createPnft({}, settings);
  h.installCcBuyback(changed, tested, settings);
  const notice = {
    event: "cc-buyback-changed",
    text: `Kasor: the deployed cc_buyback program (SHA-256 ${hash(changed)}) is not the one the pNFT, legacy NFT and compressed Card Settles were tested against (${hash(tested)}). Its policy layout may have changed. No pNFT, legacy NFT or compressed Card Loan is settled or forfeited (a compressed Loan whose Card is confirmed lost is still closed) until an operator re-checks the layout, re-runs the three Settles against it and updates CC_BUYBACK_PROGRAM_HASH.`,
  };
  const bot = h.bot;
  await bot.tick();
  h.now += 11;
  await bot.tick();
  expect(h.notices).toEqual([notice]);
  h.installCcBuyback(tested, tested, settings);
  h.now += 11;
  await bot.tick();
  h.installCcBuyback(changed, tested, settings);
  h.now += 11;
  await bot.tick();
  expect(h.notices).toEqual([notice, notice]);
});
