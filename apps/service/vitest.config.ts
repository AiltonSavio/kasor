import { defineConfig } from "vitest/config";

export default defineConfig({
  // 20 s, not vitest's 5: on a loaded machine (several dev servers and browsers at once) tests that take under a second
  // alone ran past 5 s and blocked merges.
  test: { testTimeout: 20_000 },
});
