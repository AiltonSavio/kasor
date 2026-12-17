import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "worker-target-"));
  mkdirSync(join(dir, "scripts"));
  for (const file of [
    "scripts/cloudflare.sh",
    "scripts/cloudflare-settings.mjs",
    "scripts/check-client-secrets.mjs",
    "scripts/check-mainnet-bundle.mjs",
    "wrangler.jsonc",
  ])
    cpSync(file, join(dir, file));
  writeFileSync(join(dir, "pnpm"), '#!/bin/sh\necho "$NEXT_PUBLIC_NETWORK $*"\n');
  chmodSync(join(dir, "pnpm"), 0o755);
  return {
    dir,
    run: (...args: string[]) =>
      spawnSync("bash", ["scripts/cloudflare.sh", ...args], {
        cwd: dir,
        encoding: "utf8",
        env: { NODE_ENV: "test", PATH: `${dir}:${process.env.PATH}`, SETTINGS: "/dev/null" },
      }),
  };
}

it("keeps beta on devnet with its own Worker, secrets and storage", () => {
  const { dir, run } = fixture();
  mkdirSync(join(dir, ".open-next/assets/_next/static"), { recursive: true });
  const marker = join(dir, ".open-next/kasor-target");
  writeFileSync(marker, "devnet\n");
  expect(run("beta", "scan").status).toBe(1);
  expect(run("beta", "deploy").status).toBe(1);
  expect(run("devnet", "deploy").stdout).toContain("opennextjs-cloudflare deploy --env=devnet");
  writeFileSync(marker, "beta\n");
  expect(run("beta", "deploy").stdout).toContain(
    "devnet exec wrangler deploy .open-next/bundle/index.js --no-bundle --config wrangler.jsonc --env beta",
  );
  expect(run("beta", "settings").stdout).toContain("secret bulk --env beta");
  expect(run("mainnet", "deploy").status).toBe(1);
  expect(run("mainnet", "create").status).toBe(1);
  writeFileSync(marker, "mainnet\n");
  expect(run("mainnet", "deploy").stdout).toContain(
    "mainnet exec wrangler deploy .open-next/bundle/index.js --no-bundle --config wrangler.jsonc --env mainnet",
  );
  writeFileSync(marker, "beta\n");
  const config = readFileSync(join(dir, "wrangler.jsonc"), "utf8");
  const { beta, devnet, mainnet } = JSON.parse(config.replace(/^\s*\/\/.*$/gm, "")).env;
  expect(beta.durable_objects).toEqual(devnet.durable_objects);
  expect(beta.migrations).toEqual(devnet.migrations);
  expect(beta.kv_namespaces).toEqual(devnet.kv_namespaces);
  expect(beta.vars).toEqual(devnet.vars);
  expect(beta.assets).toEqual(devnet.assets);
  expect(beta.version_metadata.binding).toBe("WORKER_VERSION");
  expect(beta.vpc_services[0].service_id).toBe("01a28133-f728-7b63-8b7b-006ef6ff7642");
  // A deploy would replace the Worker's custom domains: beta.kasor.app stays attached, scripts/deploy/apex.sh moves the rest.
  expect([beta.routes, mainnet.routes]).toEqual([undefined, undefined]);
  expect(mainnet.vpc_services[0].service_id).toBe("01a2814b-2513-7740-bf0d-4964ebc401ba");
  writeFileSync(join(dir, "wrangler.jsonc"), config.replaceAll("kasor-beta", "kasor-devnet"));
  expect(run("beta", "deploy").status).not.toBe(0);
});
it("rejects unknown targets, extra arguments and unknown operations", () => {
  const { run } = fixture();
  for (const args of [["main", "deploy"], ["beta", "deploy", "devnet"], ["beta", "push"], []])
    expect(run(...args).status).toBe(2);
});

it("admits only health URLs and one-byte Pack requests before acceptance", async () => {
  const { isHealthRequest } = await import("../scripts/origin-ready.mjs");
  const request = (method: string, url: string, length?: string) =>
    isHealthRequest({ method, url, headers: { "content-length": length } });
  expect(request("GET", "/")).toBe(true);
  expect(request("GET", "/api/packs")).toBe(true);
  expect(request("GET", "/api/purchases")).toBe(false);
  expect(request("POST", "/api/cc/generatePack", "1")).toBe(true);
  expect(request("POST", "/api/cc/generatePack", "2")).toBe(false);
  expect(request("POST", "/api/cc/generatePack")).toBe(false);
  expect(request("POST", "/api/checkout", "1")).toBe(false);
});

it("holds writes at the actual Node handler and serves probes without a socket listener", async () => {
  const { originHandler } = await import("../scripts/origin-ready.mjs");
  const sent: string[] = [];
  const request = (enabled: boolean, url: string, body: string) => {
    const req = new IncomingMessage(new Socket());
    req.url = url;
    req.method = body ? "POST" : "GET";
    req.headers["content-length"] = String(body.length);
    req.push(body);
    req.push(null);
    const res = new ServerResponse(req);
    originHandler("sha", enabled, (incoming, outgoing) => {
      sent.push(incoming.url ?? "");
      outgoing.writeHead(incoming.read()?.toString() === "x" ? 400 : 200);
      outgoing.end();
    })(req, res);
    expect(res.getHeader("x-kasor-origin")).toBe("sha");
    expect(res.writableEnded).toBe(true);
    req.socket.destroy();
    return res.statusCode;
  };
  expect(request(false, "/", "")).toBe(200);
  expect(request(false, "/api/packs", "")).toBe(200);
  expect(request(false, "/api/cc/generatePack", "x")).toBe(400);
  expect(request(false, "/api/cc/generatePack", "{}")).toBe(503);
  expect(request(false, "/api/checkout", "{}")).toBe(503);
  expect(sent).toHaveLength(3);
  expect(request(true, "/api/checkout", "{}")).toBe(200);
});

it("authenticates the Worker for forwarded and internal traffic and strips the shared header", async () => {
  const { authenticated } = await import("../scripts/origin-ready.mjs");
  const { originServer } = await import("../src/server/host");
  const secret = "a".repeat(64);
  let forwarded = "";
  const origin = originServer(() => ({
    ORIGIN_SHARED_SECRET: secret,
    ORIGIN: {
      fetch: async (req) => {
        forwarded = req.headers.get("x-kasor-origin-auth") ?? "";
        return new Response();
      },
    },
  }));
  await origin?.fetch(
    new Request("http://origin/api/purchases", { headers: { "x-kasor-origin-auth": "spoof" } }),
  );
  expect(forwarded).toBe(secret);
  for (const value of [undefined, "b".repeat(64), forwarded]) {
    const req = new IncomingMessage(new Socket());
    req.headers["x-kasor-origin-auth"] = value;
    req.rawHeaders = ["Host", "origin", "X-Kasor-Origin-Auth", value ?? ""];
    const res = new ServerResponse(req);
    authenticated(secret, (request, response) => {
      expect(request.headers["x-kasor-origin-auth"]).toBeUndefined();
      expect(request.rawHeaders).toEqual(["Host", "origin"]);
      response.end();
    })(req, res);
    expect(res.statusCode).toBe(value === secret ? 200 : 403);
    req.socket.destroy();
  }
});

it("stages the sealed bundle for both deployment sites without changing traffic", () => {
  const { dir, run } = fixture();
  mkdirSync(join(dir, ".open-next/assets/_next/static"), { recursive: true });
  const id = "1".repeat(36);
  writeFileSync(
    join(dir, "pnpm"),
    `#!/bin/sh
echo "$*" >&2
echo "Worker Version ID: ${id}"
`,
  );
  for (const site of ["beta", "mainnet"]) {
    writeFileSync(join(dir, ".open-next/kasor-target"), site);
    const result = run(site, "upload");
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(id);
    expect(result.stderr).toContain(
      `versions upload .open-next/bundle/index.js --no-bundle --config wrangler.jsonc --env ${site}`,
    );
  }
  expect(run("devnet", "upload").status).toBe(2);
});

it("allows both sides of a rotation and rejects the retired secret", async () => {
  const { authenticated, originHandler } = await import("../scripts/origin-ready.mjs");
  const old = "a".repeat(64);
  const next = "b".repeat(64);
  const handler = originHandler("commit", false, () => {
    throw Error("unexpected app request");
  });
  for (const bad of ["", "bad", `${old},`, [old, next, old].join(",")]) {
    expect(() => authenticated(bad, handler)).toThrow();
  }
  for (const keys of [old, [next, old].join(","), next]) {
    for (const offered of [old, next, "c".repeat(64)]) {
      const req = new IncomingMessage(new Socket());
      req.method = "HEAD";
      req.url = "/_kasor-ready";
      req.headers["x-kasor-origin-auth"] = offered;
      const res = new ServerResponse(req);
      authenticated(keys, handler)(req, res);
      expect(res.statusCode).toBe(keys.includes(offered) ? 204 : 403);
      req.socket.destroy();
    }
  }
});
