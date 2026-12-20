import { defineConfig } from "@playwright/test";

const run = process.env.UI_BASELINE_RUN;
if (!run) throw new Error("UI_BASELINE_RUN is not set; this runner is started by the ui-baseline command");

export default defineConfig({
  testDir: ".",
  testMatch: "screens.spec.mjs",
  snapshotPathTemplate: `${run}/baselines/{arg}{ext}`,
  outputDir: `${run}/results`,
  reporter: [["json", { outputFile: `${run}/report.json` }]],
  fullyParallel: true,
  // A dev server compiles a page the first time it is asked for, and a screenshot taken mid-compile is wrong once.
  retries: 1,
  workers: 2,
  timeout: 180_000,
  use: { browserName: "chromium" },
});
