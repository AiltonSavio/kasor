import { setTimeout as delay } from "node:timers/promises";
import { createAttestorAlerts } from "./alerts";
import { SettleBot } from "./bot";
import { botChainOptions } from "./bot-chain";
import { createCollectorCrypt } from "./cc";
import { createChain, loadLookupTable, loadOurCompressedTable, loadOurPnftTable } from "./chain";
import { checkStoreAgreement, fileEmailStore, loggingMailer } from "./email";
import { ConfigError, loadBotConfig } from "./env";
import { KeyFileError, loadSigner } from "./keys";
import { jsonLogger } from "./log";
import { TableError } from "./pnft-table";
import { fileSettleState } from "./settle-state";
import { postAlert } from "./webhook";

const logger = jsonLogger();

try {
  const config = loadBotConfig(process.env);
  const { signer, looseMode } = await loadSigner(config.botKeyFile);
  if (looseMode) logger.warn("key-file-readable-by-others", { path: config.botKeyFile });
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
  if (config.emailStoreDir) {
    const agreement = checkStoreAgreement(config.emailStoreDir, "bot");
    if (!agreement.peerSeen)
      logger.warn("email-store-peer-missing", {
        peer: "attestor",
        effect: "no Attestor has started with this directory: addresses it keeps will not be seen",
      });
    if (agreement.peerOtherUser)
      logger.error("email-store-other-user", {
        peer: "attestor",
        effect: "records are mode 600: run both as one user",
      });
  }
  const bot = new SettleBot({
    chain: createChain(
      botChainOptions(config, {
        lookupTables,
        pnftLookupTables,
        compressedLookupTables,
        onRpcRetry: (retry) => logger.warn("rpc-rate-limited", retry),
      }),
    ),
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
    settleState: fileSettleState(config.stateDir),
    pnftLookupTable: config.pnftLookupTable !== undefined,
    compressedLookupTable: config.compressedLookupTable !== undefined,
    ...(config.ccBuybackHash === undefined
      ? {}
      : {
          ccBuybackWatch: {
            expectedHash: config.ccBuybackHash,
            notify: createAttestorAlerts({ logger, webhookUrl: config.alertWebhookUrl }),
          },
        }),
    ...(config.pnftRuleSetRevision === undefined
      ? {}
      : {
          ruleSetWatch: {
            reviewedRevision: config.pnftRuleSetRevision,
            notify: createAttestorAlerts({ logger, webhookUrl: config.alertWebhookUrl }),
          },
        }),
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
    pnftLookupTable: config.pnftLookupTable ?? "off",
    compressedLookupTable: config.compressedLookupTable ?? "off",
    pnftReviewedRuleSetRevision: config.pnftRuleSetRevision ?? "not watched",
    dryRun: config.dryRun,
    stateDir: config.stateDir,
    graceRetrySecs: config.graceRetrySecs,
    forfeitWhenUnknownAfterSecs: config.forfeitWhenUnknownAfterSecs ?? "off",
    email: "off",
    alerts: config.alertWebhookUrl ? "webhook" : "log only",
  });
  if (config.pnftLookupTable && config.pnftRuleSetRevision === undefined)
    logger.warn("rule-set-not-watched", {
      detail:
        "PNFT_LOOKUP_TABLE is set without PNFT_REVIEWED_RULE_SET_REVISION: nobody is told if the Foundation rule set changes under a pNFT in Custody. Set it wherever pNFT Loans can exist.",
    });
  await bot.run(controller.signal, (seconds) =>
    delay(seconds * 1_000, undefined, { signal: controller.signal }).catch(() => undefined),
  );
} catch (error) {
  if (error instanceof ConfigError || error instanceof KeyFileError || error instanceof TableError) {
    logger.error("bot-not-started", { problem: error.message });
    process.exit(2);
  }
  throw error;
}
