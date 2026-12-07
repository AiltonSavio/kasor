// Usage: node scripts/pm-market.cjs devnet|mainnet create|fund ... (resolving is scripts/pm-operator.ts)
const networks = require("../src/lib/pm/networks.json");
const lengths = require("../src/lib/pm/lengths.json");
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

function tableCommand(network, market, keyFile, rpc) {
  const path = require("node:path");
  return {
    args: ["-s", "pm-lookup-table", network, "add", market, "--send"],
    cwd: path.join(__dirname, "../../service"),
    env: { ...process.env, PM_CREATOR_KEY: path.resolve(keyFile), RPC_URL: rpc },
  };
}

function addToTable(network, market, keyFile, rpc) {
  const { spawnSync } = require("node:child_process");
  const command = tableCommand(network, market, keyFile, rpc);
  const added = spawnSync("pnpm", command.args, { cwd: command.cwd, env: command.env, stdio: "inherit" });
  if (added.status !== 0)
    throw new Error(
      `The market was created but not added to the table, so it takes no bets yet. From apps/service run: PM_CREATOR_KEY=<key> PM_LOOKUP_TABLE=${process.env.PM_LOOKUP_TABLE} pnpm pm-lookup-table ${network} add ${market} --send`,
    );
}

function requireTable() {
  if (!process.env.PM_LOOKUP_TABLE)
    throw new Error(
      "Set PM_LOOKUP_TABLE to our market table: a market not in it takes no bets (see apps/service: pnpm pm-lookup-table).",
    );
}

async function connectOperator(network) {
  if (!["devnet", "mainnet"].includes(network)) throw new Error("The network is devnet or mainnet.");
  if (network === "mainnet" && process.env.PM_AUTHORIZE_MAINNET !== "yes")
    throw new Error("Set PM_AUTHORIZE_MAINNET=yes for an authorized mainnet operation.");
  const rpc =
    process.env.PM_RPC_URL ??
    (network === "mainnet" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com");
  const conn = new Connection(rpc, "confirmed");
  const genesis = networks[network].genesis;
  if ((await conn.getGenesisHash()) !== genesis) throw new Error("Wrong RPC cluster.");
  const file = process.env.PM_CREATOR_KEY_FILE;
  if (!file) throw new Error("Set PM_CREATOR_KEY_FILE to the market operator's signer file.");
  const key = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8"))));
  const provider = new OperatorProvider(conn, new Wallet(key), {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  const mint = new PublicKey(
    network === "devnet" && process.env.PM_SPONSOR_MUSDC === "yes"
      ? networks.devnet.sponsorMint
      : networks[network].loanMint,
  );
  const client = PmAmmClient.fromProvider(provider, new PublicKey(networks.program), mint);
  return { network, conn, key, mint, client, keyFile: file, rpc };
}

async function createMarket(op, { title, durationSecs, seed, minSecs = lengths.minSecs, maxSecs = lengths.maxSecs }) {
  requireTable();
  if (!title.trim() || Buffer.byteLength(title) > 64 || !Number.isSafeInteger(durationSecs) || ![25, 50].includes(seed))
    throw new Error("Use 25 or 50 USDC and a question up to 64 bytes.");
  if (durationSecs < minSecs || durationSecs > maxSecs)
    throw new Error(`This market must last ${minSecs} to ${maxSecs} seconds; it would last ${durationSecs}.`);
  const result = await op.client.send.createMarket({ name: title, durationSecs, depositUsdc: seed, initialPriceBps: 5000 });
  addToTable(op.network, result.marketPda.toString(), op.keyFile, op.rpc);
  return result;
}

async function main() {
  const [network, action, ...args] = process.argv.slice(2);
  if (!["create", "fund"].includes(action))
    throw new Error(
      "Usage: pm-market.cjs devnet|mainnet create HOURS SEED QUESTION | fund MARKET USDC. Resolve with pm-operator.ts.",
    );
  if (action === "create") requireTable();
  const op = await connectOperator(network);
  const { key, mint, client } = op;
  let result;
  if (action === "create") {
    const [hours, seed, title] = args;
    if (args.length !== 3 || !(Number(hours) >= 12 && Number(hours) <= 48))
      throw new Error("Use 12–48 hours, 25 or 50 USDC and a question up to 64 bytes.");
    const durationSecs = Math.max(lengths.minSecs, Math.min(lengths.maxSecs, Math.round(Number(hours) * 3600)));
    result = await createMarket(op, { title, durationSecs, seed: Number(seed) });
  } else {
    const [address, value] = args;
    if (args.length !== 2) throw new Error("Supply the market address and amount.");
    const market = new PublicKey(address);
    const info = await client.fetchMarket(market);
    if (!info || !info.authority.equals(key.publicKey) || !mint.equals(info.collateralMint))
      throw new Error("Wrong market creator or currency.");
    const n = Number(value);
    if (!/^\d+(\.\d{1,6})?$/.test(value) || n <= 0 || !Number.isSafeInteger(Math.round(n * 1e6)))
      throw new Error("Invalid funding amount.");
    result = { signature: await client.send.depositLiquidity(market, n) };
  }
  console.log(
    JSON.stringify({ network, action, creator: key.publicKey.toBase58(), mint: mint.toBase58(), ...result }),
  );
}
module.exports = { connectOperator, createMarket, OperatorProvider, tableCommand };
if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
