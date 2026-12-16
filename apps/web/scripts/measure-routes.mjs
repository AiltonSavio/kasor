// @ts-check
// Sample each shared GET on the same ten-minute schedule. Keep errors in the sample.
import { setTimeout as sleep } from "node:timers/promises";

/**
 * @param {string} origin
 * @param {string} card
 * @param {number} maxMs
 */
export async function measureRoutes(origin, card, maxMs) {
  const machine = "pokemon_25";
  const paths = [
    "/api/packs",
    ...["cards", "pulls"].map((view) => `/api/packs/${machine}?view=${view}`),
    `/api/split/prices?machine=${machine}`,
    `/api/cards/${card}/data`,
    `/api/cards/${card}/picture`,
  ];
  await Promise.all(
    paths.map(async (path) => {
      const start = performance.now();
      const times = [];
      let failures = 0;
      for (let i = 0; i < 200; i++) {
        await sleep(Math.max(0, start + i * 3000 - performance.now()));
        const at = performance.now();
        let status = 0,
          headers = {};
        try {
          const answer = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(10000) });
          status = answer.status;
          headers = Object.fromEntries(
            ["cache-control", "cf-cache-status", "server-timing"].map((key) => [
              key,
              answer.headers.get(key),
            ]),
          );
          await answer.arrayBuffer();
        } catch {}
        const ms = Math.round(performance.now() - at);
        times.push(ms);
        if (status !== 200 || ms > maxMs) failures++;
        console.log(JSON.stringify({ path, sample: i + 1, status, ms, ...headers }));
      }
      times.sort((a, b) => a - b);
      console.log(JSON.stringify({ path, p95: times[189], max: times[199], failures }));
      if (failures) process.exitCode = 1;
    }),
  );
}
