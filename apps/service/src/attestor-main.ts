// The Attestor as a local HTTP service: `pnpm --filter @card-margin/service attestor`. See README.md.

import { createCollectorCrypt } from "./cc";
import { createChain, loadLookupTable } from "./chain";
import { fileEmailStore } from "./email";
import { ConfigError, loadAttestorConfig } from "./env";
import { createAttestorServer } from "./http";
import { KeyFileError, loadSigner } from "./keys";
import { jsonLogger } from "./log";

const logger = jsonLogger();

try {
  const config = loadAttestorConfig(process.env);
  const { signer, looseMode } = await loadSigner(config.attestorKeyFile);
  if (looseMode) logger.warn("key-file-readable-by-others", { path: config.attestorKeyFile });
  const lookupTables = await loadLookupTable(config.rpcUrl, config.lookupTable);
  const server = createAttestorServer(
    {
      attestor: signer,
      lookupTables,
      allowedPlayers: config.allowedPlayers,
      ...(config.emailStoreDir ? { emails: fileEmailStore(config.emailStoreDir) } : {}),
      ...(config.allowanceTreasury ? { allowance: { treasury: config.allowanceTreasury } } : {}),
      chain: createChain({ rpcUrl: config.rpcUrl }),
      cc: createCollectorCrypt({
        baseUrl: config.ccApiBase,
        minGapMs: config.ccMinGapMs,
        maxQueue: config.ccMaxQueue,
      }),
      quoteMinLifetimeSecs: config.quoteMinLifetimeSecs,
    },
    logger,
    { rateLimitPerMinute: config.rateLimitPerMinute },
  );
  server.listen(config.port, config.host, () => {
    logger.info("attestor-listening", {
      allowanceCheck: config.allowanceTreasury ?? "off",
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
  if (error instanceof ConfigError || error instanceof KeyFileError) {
    logger.error("attestor-not-started", { problem: error.message });
    process.exit(2);
  }
  throw error;
}
