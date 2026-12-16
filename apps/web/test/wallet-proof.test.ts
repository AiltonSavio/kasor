import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { address, getBase58Decoder } from "@solana/kit";
import { expect, it } from "vitest";
import { walletProof } from "@/server/walletProof";

const ana = generateKeyPairSync("ed25519");
const ben = generateKeyPairSync("ed25519");
const wallet = address(
  getBase58Decoder().decode(ana.publicKey.export({ format: "der", type: "spki" }).subarray(-32)),
);
const origin = "https://kasor.test";
const payload = '{"action":"list"}';
const request = { wallet, payload, action: "list" };

function fixture() {
  let now = Date.UTC(2026, 11, 12);
  const proof = walletProof({ origins: [origin], network: "devnet", now: () => now });
  const message = proof.challenge(request);
  const verify = (who = ana) =>
    proof.verify(request, message, sign(null, Buffer.from(message), who.privateKey).toString("base64"));
  return {
    message,
    verify,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

it("signs the exact ten lines and accepts the signature only once", async () => {
  const { message, verify } = fixture();
  const digest = createHash("sha256").update(payload).digest("hex");
  const nonce = message.split("\n").at(-1);
  expect(nonce).toMatch(/^[a-f0-9]{32}$/);
  expect(message).toBe(
    `Kasor Token Pack v2\n${origin}\ndevnet\n${wallet}\nlist\nnew\n${digest}\n-\n2026-12-12T00:02:00.000Z\n${nonce}`,
  );
  expect(await verify()).toBeDefined();
  expect(await verify()).toBeUndefined();
});

it("refuses another wallet without consuming the challenge", async () => {
  const { verify } = fixture();
  expect(await verify(ben)).toBeUndefined();
  expect(await verify()).toBeDefined();
});

it("expires at exactly two minutes, including during a creator ownership check", async () => {
  const first = fixture();
  first.advance(120_000);
  expect(await first.verify()).toBeUndefined();
  const second = fixture();
  second.advance(119_999);
  const proof = await second.verify();
  expect(proof?.expired()).toBe(false);
  second.advance(1);
  expect(proof?.expired()).toBe(true);
});

const id = "a".repeat(32);
const mint = "So11111111111111111111111111111111111111112";
it.each([
  { action: "save", input: { id, draft: { mint } }, expectedId: id, expectedMint: mint },
  { action: "verify", input: { mint }, expectedId: "new", expectedMint: mint },
  { action: "recover", input: { id }, expectedId: id, expectedMint: "-" },
])(
  "signs the exact $action message after preparing the payload",
  ({ action, input, expectedId, expectedMint }) => {
    let now = Date.UTC(2026, 11, 12);
    const proof = walletProof({ origins: [origin], network: "devnet", now: () => now });
    const body = JSON.stringify({ action, ...input });
    const digest = createHash("sha256").update(body).digest("hex");
    const message = proof.challenge({
      wallet,
      action,
      id: "id" in input ? input.id : undefined,
      mint: "draft" in input ? input.draft?.mint : "mint" in input ? input.mint : undefined,
      get payload() {
        now += 5;
        return body;
      },
    });
    const nonce = message.split("\n").at(-1);
    expect(nonce).toMatch(/^[a-f0-9]{32}$/);
    expect(message).toBe(
      `Kasor Token Pack v2\n${origin}\ndevnet\n${wallet}\n${action}\n${expectedId}\n${digest}\n${expectedMint}\n2026-12-12T00:02:00.005Z\n${nonce}`,
    );
  },
);
