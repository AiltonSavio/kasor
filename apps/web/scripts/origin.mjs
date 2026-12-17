// @ts-check
import { once } from "node:events";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import next from "next";
import { authenticated, originHandler, registered } from "./origin-ready.mjs";

const commit = readFileSync("../../COMMIT", "utf8").trim();
const { KASOR_MODE: mode, KASOR_RUN_FILE: marker, INVOCATION_ID: id } = process.env;
if ((mode !== "held" && mode !== "enabled") || process.env.KASOR_COMMIT !== commit || !marker || !id)
  throw Error("Missing origin release");
const app = next({ dev: false });
await app.prepare();
const shutdown = await registered(Symbol.for("kasor.shutdown"));
if (!shutdown) {
  // Next keeps the process alive after an uncaught error, so leave explicitly and let systemd restart it.
  console.error("Background startup incomplete");
  process.exit(1);
}
const handle = originHandler(commit, mode === "enabled", app.getRequestHandler());
const server = createServer(authenticated(process.env.ORIGIN_SHARED_SECRET ?? "", handle));
// The account-private probe socket keeps authentication material out of the receiver.
const socket = `${marker}.sock`;
rmSync(socket, { force: true });
const probes = createServer(originHandler(commit, false, app.getRequestHandler()));
await Promise.all([
  once(server.listen(Number(process.env.PORT), "127.0.0.1"), "listening"),
  once(probes.listen(socket), "listening"),
]);
writeFileSync(`${marker}.new`, JSON.stringify({ id, commit, mode, at: Date.now() / 1000 }), { mode: 0o600 });
renameSync(`${marker}.new`, marker);
process.once("SIGTERM", async () => {
  setTimeout(() => {
    console.error("Origin drain timed out");
    process.exit(1);
  }, 45000).unref();
  const requests = Promise.all(
    [server, probes].map((listener) => new Promise((resolve) => listener.close(() => resolve(undefined)))),
  );
  try {
    await shutdown(requests);
    await app.close();
    process.exit(0);
  } catch {
    console.error("Origin drain failed");
    process.exit(1);
  }
});
