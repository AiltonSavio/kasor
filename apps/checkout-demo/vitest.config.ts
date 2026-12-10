import { defineConfig } from "vitest/config";

/** The tests run without the demo's dev server, which needs the app's key. */
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } });
