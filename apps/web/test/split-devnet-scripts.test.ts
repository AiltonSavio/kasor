import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  getConfirmDeliveryInstructionDataEncoder,
  KASOR_PROGRAM_ADDRESS,
  PAY_PACK_DISCRIMINATOR,
} from "@kasor/sdk";
import { getBase58Decoder, getBase58Encoder } from "@solana/kit";
import { afterEach, expect, it, vi } from "vitest";
import { chainEvidence } from "../scripts/split-evidence";
import { localBase } from "../scripts/split-local";
import { MEMO_PROGRAM } from "../src/lib/composedPayment";
import { CORE_PROGRAM } from "../src/lib/config";
import { BEN, gradeSplit } from "./fixtures/pack-split";
import delivery from "./fixtures/pack-split-delivery.json";
import { fixture } from "./helpers/tokenCreator";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("requires an explicit local HTTP port", () => {
  for (const value of [
    "https://localhost:1234",
    "http://localhost",
    "http://localhost:1234/other",
    "http://localhost:65536",
  ]) {
    vi.stubEnv("BASE_URL", value);
    expect(localBase).toThrow("BASE_URL");
  }
});
it("signs, saves and republishes the same devnet page", async ({ onTestFinished }) => {
  const base = "http://localhost:3210";
  const { service } = fixture(false, undefined, [base]);
  const dir = mkdtempSync(join(tmpdir(), "split-publish-"));
  onTestFinished(() => {
    service.close();
    rmSync(dir, { recursive: true });
  });
  const file = join(dir, "owner.json");
  writeFileSync(file, JSON.stringify([...randomBytes(32)]), { mode: 0o600 });
  vi.stubEnv("BASE_URL", base);
  vi.stubEnv("OWNER_KEY_FILE", file);
  vi.stubEnv("MINT", BEN);
  vi.stubEnv("PACK_SPLIT_PAGES", BEN);
  vi.stubGlobal(Symbol.for("kasor.packSplitRunner"), { timers: [1] });
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => service.handle(new Request(url, init)));
  vi.stubEnv("PACKS", "pokemon_25");
  await import("../scripts/publish-split-page-devnet");
  const first = service.current(BEN);
  expect(first?.draft.actions?.split).toBe(true);
  vi.resetModules();
  vi.stubEnv("PACKS", "pokemon_25,eipokemon_50");
  await import("../scripts/publish-split-page-devnet");
  expect(service.current(BEN)).toMatchObject({
    id: first?.id,
    revision: 4,
    draft: { packs: ["pokemon_25", "eipokemon_50"] },
  });
});
it("matches a payment and confirmation to the captured delivery and refuses duplicate payments", async () => {
  const { split, card, memo, feePayer, signature } = delivery;
  const summary = gradeSplit({ address: split, outcome: { card, answer: 1, standard: "core" } });
  const encode = getBase58Decoder();
  const bytes = getBase58Encoder();
  const ix = { programId: KASOR_PROGRAM_ADDRESS, accounts: [feePayer, split] };
  const confirm = getConfirmDeliveryInstructionDataEncoder().encode({
    answer: 1,
    quote: null,
    ed25519IxIndex: 0,
    deliverySignature: bytes.encode(signature),
  });
  const history = ["confirm", "pay", "join", "open"];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body));
    if (method === "getSignaturesForAddress")
      return Response.json({ result: history.map((signature) => ({ signature, err: null })) });
    if (method === "getAccountInfo")
      return Response.json({
        result: {
          value: {
            owner: CORE_PROGRAM,
            data: [Buffer.from([1, ...bytes.encode(BEN)]).toString("base64"), "base64"],
          },
        },
      });
    if (params[0] === signature) return Response.json({ result: delivery.transaction });
    const instructions =
      params[0] === "pay"
        ? [
            { programId: MEMO_PROGRAM, parsed: `${memo}:open:v12345:c${"a".repeat(64)}` },
            { ...ix, data: encode.decode(PAY_PACK_DISCRIMINATOR) },
          ]
        : params[0] === "confirm"
          ? [{ ...ix, data: encode.decode(confirm) }]
          : [];
    return Response.json({ result: { meta: { err: null }, transaction: { message: { instructions } } } });
  });
  const check = () => chainEvidence("fixture", summary, feePayer, "open", "join");
  await expect(check()).resolves.toMatchObject({
    payCount: 1,
    delivery: signature,
    owner: BEN,
    winner: BEN,
    longForm: true,
  });
  history.unshift("pay");
  await expect(check()).rejects.toThrow("exactly one");
});
