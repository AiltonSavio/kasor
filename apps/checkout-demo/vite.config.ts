import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { defineConfig, type Plugin } from "vite";
import { createDemoServer } from "./src/server.ts";

const PORT = Number(process.env.PORT ?? 5174);

/** The demo's own API, served by Vite's dev server: the app's key stays on this side. */
function demoApi(): Plugin {
  return {
    name: "demo-api",
    configureServer(server) {
      const key = process.env.DEMO_APP_KEY;
      if (!key)
        throw new Error("DEMO_APP_KEY is not set: register the demo with apps/web/scripts/checkout-app.ts");
      const demo = createDemoServer({
        kasorUrl: process.env.KASOR_URL ?? "http://localhost:3111",
        app: process.env.DEMO_APP_ID ?? "demo-perps",
        key,
        returnUrl: process.env.DEMO_RETURN_URL ?? `http://localhost:${PORT}/`,
        logo: `data:image/png;base64,${readFileSync(new URL("./demo-logo.png", import.meta.url)).toString("base64")}`,
      });
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", async () => {
          const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
          const request = new Request(`http://localhost${req.url ?? "/"}`, { method: req.method, body });
          const answer = await demo
            .handle(request)
            .catch((error: unknown) =>
              Response.json(
                { error: error instanceof Error ? error.message : String(error) },
                { status: 502 },
              ),
            );
          if (!answer) return next();
          res.statusCode = answer.status;
          res.setHeader("content-type", "application/json");
          res.end(await answer.text());
        });
      });
    },
  };
}

export default defineConfig({ server: { port: PORT, strictPort: true }, plugins: [demoApi()] });
