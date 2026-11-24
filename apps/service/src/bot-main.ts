// The Settle Bot: `pnpm --filter @card-margin/service bot`. See README.md.
import { setTimeout as delay } from "node:timers/promises";
import { SettleBot } from "./bot";
import { createCollectorCrypt } from "./cc";
import { createChain, loadLookupTable } from "./chain";
import { fileEmailStore, loggingMailer } from "./email";
import { ConfigError, loadBotConfig } from "./env";
import { KeyFileError, loadSigner } from "./keys";
import { jsonLogger } from "./log";
import { postAlert } from "./webhook";

const logger = jsonLogger();

try {
  const config = loadBotConfig(process.env);
  const { signer, looseMode } = await loadSigner(config.botKeyFile);
  if (looseMode) logger.warn("key-file-readable-by-others", { path: config.botKeyFile });
  const lookupTables = await loadLookupTable(config.rpcUrl, config.lookupTable);
  const bot = new SettleBot({
    chain: createChain({
      rpcUrl: config.rpcUrl,
      lookupTables,
      confirmTimeoutMs: config.confirmTimeoutSecs * 1_000,
    }),
    cc: createCollectorCrypt({ baseUrl: config.ccApiBase, minGapMs: config.ccMinGapMs }),
    bot: signer,
    logger,
    settings: {
      discoveryIntervalSecs: config.discoveryIntervalSecs,
      retryBaseSecs: config.retryBaseSecs,
      retryMaxSecs: config.retryMaxSecs,
      graceRetrySecs: config.graceRetrySecs,
      forfeitSlackSecs: 45,
      forfeitWhenUnknownAfterSecs: config.forfeitWhenUnknownAfterSecs,
      minBotLamports: config.minBotLamports,
      deadlineSlackSecs: 2,
    },
    now: () => Date.now() / 1_000,
    random: Math.random,
    ...(config.emailStoreDir
      ? { emails: fileEmailStore(config.emailStoreDir), mailer: loggingMailer(logger) }
      : {}),
    postAlert: async (alert) => {
      if (config.alertWebhookUrl) await postAlert(config.alertWebhookUrl, alert);
      else logger.warn("alert-not-sent", { reason: "ALERT_WEBHOOK_URL is not set", loan: alert.loan });
    },
  });
  const controller = new AbortController();
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => controller.abort());
  logger.info("bot-configured", {
    bot: signer.address,
    rpcHost: new URL(config.rpcUrl).host,
    lookupTable: config.lookupTable,
    dryRun: config.dryRun,
    alerts: config.alertWebhookUrl ? "webhook" : "log only",
  });
  await bot.run(controller.signal, (seconds) =>
    delay(seconds * 1_000, undefined, { signal: controller.signal }).catch(() => undefined),
  );
} catch (error) {
  if (error instanceof ConfigError || error instanceof KeyFileError) {
    logger.error("bot-not-started", { problem: error.message });
    process.exit(2);
  }
  throw error;
}
