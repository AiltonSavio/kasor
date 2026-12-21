import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSignedTransaction, KASOR_ROOMS_PROGRAM_ADDRESS } from "@kasor/sdk";
import { address, blockhash, generateKeyPairSigner, getAddressEncoder } from "@solana/kit";
import { expect, it, vi } from "vitest";
import { NETWORKS } from "@/lib/config";
import { fundingInstructions, main, parsePacks, progress } from "../scripts/room-devnet";

it("computes exact entries across price pairs", () => {
  expect(parsePacks("a:250,b:500").entry).toBe(375000000n);
  expect(parsePacks("a:1.125,b:2.5").entry).toBe(1812500n);
  for (const pair of ["a:0,b:5", "a:1,a:2", "a:1,b:1.000001", "a:25,b:50,c:75"])
    expect(() => parsePacks(pair)).toThrow();
});
it("stops only for the deliberate wait or a settled result", () => {
  expect(progress("compensate-one", ["Delivered", "Paid"], false)).toBe("wait");
  expect(progress("compensate-one", ["Held", "Paid"], false)).toBe("continue");
  expect(progress("deliver", ["Delivered", "Paid"], false)).toBe("continue");
  expect(progress("compensate-one", ["Delivered", "Compensated"], true)).toBe("continue");
  expect(progress("compensate-one", ["Delivered", "Compensated"], false)).toBe("done");
  expect(progress("deliver", ["Delivered", "Delivered"], false)).toBe("done");
  expect(progress("deliver", ["Delivered", "Compensated"], false)).toBe("unexpected");
});
it("rejects any other genesis before creating a room", async () => {
  const call = vi.fn(async () => "other");
  await expect(main({ CONFIRM: "send" }, call)).rejects.toThrow("devnet");
  expect(call).toHaveBeenCalledTimes(1);
});
it("only reads devnet and prints without confirmation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pilot-"));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const mint = Buffer.from(getAddressEncoder().encode(address(NETWORKS.devnet.usdcMint)));
    const pool = Buffer.concat([
      createHash("sha256").update("account:MysteryPool").digest().subarray(0, 8),
      Buffer.alloc(65),
      mint,
      Buffer.alloc(128 + 17),
    ]);
    const rpc = vi
      .fn()
      .mockResolvedValueOnce("EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG")
      .mockResolvedValueOnce({
        value: [{ owner: KASOR_ROOMS_PROGRAM_ADDRESS, data: [pool.toString("base64"), "base64"] }],
      })
      .mockResolvedValueOnce({ value: [null] });
    await main({ WORK_DIR: dir }, rpc);
    expect(rpc.mock.calls.map((c) => c[0])).toEqual([
      "getGenesisHash",
      "getMultipleAccounts",
      "getMultipleAccounts",
    ]);
    expect(readdirSync(dir)).toEqual([]);
    expect(log).toHaveBeenCalled();
  } finally {
    log.mockRestore();
    rmSync(dir, { recursive: true });
  }
});
it("signs the SOL transfer and exact whole-USDC faucet top-up together", async () => {
  const funder = await generateKeyPairSigner(),
    to = (await generateKeyPairSigner()).address;
  const instructions = await fundingInstructions(funder, to, 375000000n, 0n, 0n);
  expect(instructions.length).toBe(2);
  expect(Buffer.from(instructions[1].data ?? []).readBigUInt64LE(9)).toBe(375000000n);
  const signed = await buildSignedTransaction({
    feePayer: funder,
    blockhash: { blockhash: blockhash("11111111111111111111111111111111"), lastValidBlockHeight: 100n },
    instructions,
  });
  expect(Object.keys(signed.signatures)).toEqual([funder.address]);
  expect(await fundingInstructions(funder, to, 375000000n, 375000000n, 10000000n)).toEqual([]);
});
it("locks a sending run before reading or changing the run record", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pilot-"));
  try {
    writeFileSync(join(dir, ".room.lock"), String(process.ppid));
    writeFileSync(join(dir, "run.json"), "not readable");
    const rpc = vi.fn().mockResolvedValueOnce("EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
    await expect(main({ CONFIRM: "send", WORK_DIR: dir }, rpc)).rejects.toMatchObject({
      name: "RoomStoreLocked",
    });
  } finally {
    rmSync(dir, { recursive: true });
  }
});
