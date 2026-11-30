import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["test/**/*.test.{ts,tsx}"],
    // 20 s, not vitest's 5: on a loaded machine (several dev servers and browsers at once) tests that take under a second
    // alone ran past 5 s and blocked merges.
    testTimeout: 20_000,
  },
});
