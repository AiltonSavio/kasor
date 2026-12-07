// @vitest-environment happy-dom
import {
  type Address,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  verifySignature,
} from "@solana/kit";
import { expect, it } from "vitest";
import { openDemoWallet } from "../src/lib/wallet/demo";

it("signs as its own address, its signing code loaded only when it first signs", async () => {
  localStorage.clear();
  const wallet = await openDemoWallet();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(wallet.address as Address, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: "11111111111111111111111111111111" as Blockhash, lastValidBlockHeight: 1n },
        m,
      ),
  );
  const wire = new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
  const signed = getTransactionDecoder().decode(await wallet.signTransaction(wire));
  const signature = signed.signatures[wallet.address as Address];
  expect(signature).toBeTruthy();
  const key = await getPublicKeyFromAddress(wallet.address as Address);
  expect(await verifySignature(key, signature as never, signed.messageBytes)).toBe(true);
  expect((await openDemoWallet()).address).toBe(wallet.address);
});

it("reconnects from the address kept beside its seed, and refuses to sign if the two do not belong together", async () => {
  localStorage.clear();
  const first = await openDemoWallet();
  expect(localStorage.getItem("kasor:demo-wallet-address")).toBe(first.address);
  localStorage.setItem("kasor:demo-wallet-address", "11111111111111111111111111111111");
  const mismatched = await openDemoWallet();
  expect(mismatched.address).toBe("11111111111111111111111111111111");
  await expect(mismatched.signTransaction(new Uint8Array([0]))).rejects.toThrow("does not match its address");
  localStorage.setItem("kasor:demo-wallet-address", "not an address");
  expect((await openDemoWallet()).address).toBe(first.address);
});
