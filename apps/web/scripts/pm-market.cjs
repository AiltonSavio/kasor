// Usage: node scripts/pm-market.cjs devnet|mainnet create|fund|resolve ...
const { readFileSync } = require("node:fs");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { getBase58Decoder } = require("@solana/kit");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");

// SDK send helpers use the provider for submission. Record the signature before the RPC call
// and poll over HTTP so a missing WebSocket cannot hide a confirmed market or cause a duplicate.
class OperatorProvider extends AnchorProvider {
  async sendAndConfirm(tx, signers = []) {
    const lifetime = await this.connection.getLatestBlockhash("confirmed");
    tx.recentBlockhash = lifetime.blockhash;
    tx.feePayer = this.wallet.publicKey;
    if (signers.length) tx.partialSign(...signers);
    const signed = await this.wallet.signTransaction(tx);
    const signature = getBase58Decoder().decode(signed.signature);
    console.error(`Transaction ${signature}. Check this signature before repeating the command.`);
    await this.connection.sendRawTransaction(signed.serialize(), { preflightCommitment: "confirmed" });
    for (;;) {
      const {
        value: [status],
      } = await this.connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
      if (status?.err) throw new Error(`Transaction failed: ${JSON.stringify(status.err)}`);
      if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized")
        return signature;
      if ((await this.connection.getBlockHeight("confirmed")) > lifetime.lastValidBlockHeight)
        throw new Error(`Confirmation unknown for ${signature}. Check the receipt before retrying.`);
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
  }
}

async function main() {
  const [network, action, ...args] = process.argv.slice(2);
  if (!["devnet", "mainnet"].includes(network) || !["create", "fund", "resolve"].includes(action))
    throw new Error(
      "Usage: pm-market.cjs devnet|mainnet create HOURS SEED QUESTION | fund MARKET USDC | resolve MARKET yes|no",
    );
  if (network === "mainnet" && process.env.PM_AUTHORIZE_MAINNET !== "yes")
    throw new Error("Set PM_AUTHORIZE_MAINNET=yes for an authorized mainnet operation.");
  const rpc =
    process.env.PM_RPC_URL ??
    (network === "mainnet" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com");
  const conn = new Connection(rpc, "confirmed");
  const genesis =
    network === "devnet"
      ? "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"
      : "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
  if ((await conn.getGenesisHash()) !== genesis) throw new Error("Wrong RPC cluster.");
  const file = process.env.PM_CREATOR_KEY_FILE;
  if (!file) throw new Error("Set PM_CREATOR_KEY_FILE to the market operator's signer file.");
  const key = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8"))));
  const provider = new OperatorProvider(conn, new Wallet(key), {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  const mint = new PublicKey(
    network === "mainnet"
      ? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
      : process.env.PM_SPONSOR_MUSDC === "yes"
        ? "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"
        : "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr",
  );
  const client = PmAmmClient.fromProvider(
    provider,
    new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"),
    mint,
  );
  let result;
  if (action === "create") {
    const [hours, seed, title] = args;
    if (
      args.length !== 3 ||
      !title.trim() ||
      Buffer.byteLength(title) > 64 ||
      !(Number(hours) >= 12 && Number(hours) <= 48) ||
      ![25, 50].includes(Number(seed))
    )
      throw new Error("Use 12–48 hours, 25 or 50 USDC and a question up to 64 bytes.");
    // Leave landing time inside the duration bounds at either edge.
    const durationSecs = Math.max(43260, Math.min(172740, Math.round(Number(hours) * 3600)));
    result = await client.send.createMarket({
      name: title,
      durationSecs,
      depositUsdc: Number(seed),
      initialPriceBps: 5000,
    });
  } else {
    const [address, value] = args;
    if (args.length !== 2) throw new Error("Supply the market address and amount or result.");
    const market = new PublicKey(address);
    const info = await client.fetchMarket(market);
    if (!info || !info.authority.equals(key.publicKey) || !mint.equals(info.collateralMint))
      throw new Error("Wrong market creator or currency.");
    if (action === "fund") {
      const n = Number(value);
      if (!/^\d+(\.\d{1,6})?$/.test(value) || n <= 0 || !Number.isSafeInteger(Math.round(n * 1e6)))
        throw new Error("Invalid funding amount.");
      result = { signature: await client.send.depositLiquidity(market, n) };
    } else {
      if (!["yes", "no"].includes(value)) throw new Error("Resolve to yes or no.");
      result = { signature: await client.send.resolveMarket(market, value) };
    }
  }
  console.log(
    JSON.stringify({ network, action, creator: key.publicKey.toBase58(), mint: mint.toBase58(), ...result }),
  );
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
