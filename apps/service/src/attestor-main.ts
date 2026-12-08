import { createAttestorAlerts } from "./alerts";
import { createCollectorCrypt } from "./cc";
import { createChain, loadLookupTable, loadOurCompressedTable, loadOurPnftTable } from "./chain";
import { checkStoreAgreement } from "./email";
import { ConfigError, loadAttestorConfig } from "./env";
import { describeGate, gateDepsFrom } from "./gate";
import { createAttestorServer } from "./http";
import { KeyFileError, loadSigner } from "./keys";
import { jsonLogger } from "./log";
import { TableError } from "./pnft-table";

const logger = jsonLogger();

try {
  const config = loadAttestorConfig(process.env);
  const { signer, looseMode } = await loadSigner(config.attestorKeyFile);
  if (looseMode) logger.warn("key-file-readable-by-others", { path: config.attestorKeyFile });
  if (config.emailStoreDir) {
    const agreement = checkStoreAgreement(config.emailStoreDir, "attestor");
    if (!agreement.peerSeen)
      logger.warn("email-store-peer-missing", {
        peer: "bot",
        effect: "no Settle Bot has started with this directory: nobody will use the addresses it keeps",
      });
    if (agreement.peerOtherUser)
      logger.error("email-store-other-user", {
        peer: "bot",
        effect: "records are mode 600: run both as one user",
      });
  }
  const gate = gateDepsFrom(config);
  const lookupTables = await loadLookupTable(config.rpcUrl, config.lookupTable);
  const pnftLookupTables = config.pnftLookupTable
    ? await loadOurPnftTable(
        config.rpcUrl,
        config.pnftLookupTable,
        (await createChain({ rpcUrl: config.rpcUrl }).getConfig()).usdcMint,
      )
    : undefined;
  const compressedLookupTables = config.compressedLookupTable
    ? await loadOurCompressedTable(
        config.rpcUrl,
        config.compressedLookupTable,
        (await createChain({ rpcUrl: config.rpcUrl }).getConfig()).usdcMint,
      )
    : undefined;
  const server = createAttestorServer(
    {
      attestor: signer,
      lookupTables,
      pnftLookupTables,
      compressedLookupTables,
      ...gate,
      alert: createAttestorAlerts({ logger, webhookUrl: config.alertWebhookUrl }),
      chain: createChain({ rpcUrl: config.rpcUrl }),
      cc: createCollectorCrypt({
        baseUrl: config.ccApiBase,
        minGapMs: config.ccMinGapMs,
        maxQueue: config.ccMaxQueue,
      }),
      quoteMinLifetimeSecs: config.quoteMinLifetimeSecs,
      ...(config.pm ? { pm: config.pm } : {}),
    },
    logger,
    { rateLimitPerMinute: config.rateLimitPerMinute },
  );
  server.listen(config.port, config.host, () => {
    logger.info("attestor-listening", {
      ...describeGate(gate),
      host: config.host,
      port: config.port,
      attestor: signer.address,
      rpcHost: new URL(config.rpcUrl).host,
    });
  });
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
} catch (error) {
  if (error instanceof ConfigError || error instanceof KeyFileError || error instanceof TableError) {
    logger.error("attestor-not-started", { problem: error.message });
    process.exit(2);
  }
  throw error;
}
